import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, clipboard, dialog, Notification, shell } from 'electron'
import { generalChatSessions, unavailableAiChat } from './integrations/ai/session'
import { ollama } from './integrations/ai/ollama'
import { unavailableWorkspaceBackup, workspaceBackupActions } from './application/backup/actions'
import { workspaceLocation } from './application/backup/location'
import { ingestWorkItem } from './application/ingest'
import { desktopTransfer } from './application/desktop-transfer'
import { projectActions } from './application/project-actions'
import { readOverview } from './application/overview'
import { openAsanaStore } from './database/asana'
import { openWorkItems } from './database/work-items'
import { asanaTokenVault, promptForAsanaToken } from './integrations/asana/credentials'
import { asanaService, unavailableAsana } from './integrations/asana/service'
import { appleCalendar, appleMail, openMacOfficeApp } from './integrations/macos/adapters'
import { macOffice, macOfficeSettings, unavailableMacOffice } from './integrations/macos/office'
import { githubService, githubSettingsFile, unavailableGitHub } from './integrations/github/service'
import { credentialVault } from './integrations/credential-vault'
import { GoogleError, readGoogleRegistration } from './integrations/google/auth'
import { googleInboxCredential, googleInboxService, unavailableGoogleInbox } from './integrations/google/inbox'
import { googleCalendarCredential, googleCalendarService, unavailableGoogleCalendar } from './integrations/google/service'
import { codexDirectSend } from './integrations/codex/send'
import { codexLive } from './integrations/codex/live'
import { managedCodex } from './integrations/codex/managed'
import { imageExtensions } from './integrations/codex/composer'
import { readWorkspacePreview } from './integrations/codex/workspace-preview'
import { formatReviewFeedback, listReviewFiles, readReviewPatch } from './integrations/codex/git-review'
import { createChatWorktree, inspectCheckout, removeChatWorktree } from './integrations/codex/worktrees'
import type { CheckoutSource } from '../shared/codex-worktree'
import { webLink } from '../shared/transcript-links'
import { asanaRef } from '../shared/asana'
import { codexDesktop } from './integrations/codex/desktop'
import { trackCodex, type RecordedUpdate } from './integrations/codex/tracking'
import { codexOutcomeLabels, type CodexTrackingRequest } from '../shared/codex-tracking'
import { disconnectedIntegrations } from './integrations/disconnected'
import { registerWorkspace } from './ipc/register'
import { configureProduct } from './product'

declare const __WORKBENCH_DEVELOPMENT__: boolean
declare const __WORKBENCH_DEMO__: boolean

const product = configureProduct()
const ownsProfile = app.requestSingleInstanceLock()
if (!ownsProfile) app.quit()

const devUrl = __WORKBENCH_DEVELOPMENT__ && !app.isPackaged && process.env.ELECTRON_RENDERER_URL
const rendererUrl = devUrl
  ? new URL(devUrl).href
  : pathToFileURL(join(import.meta.dirname, '../renderer/index.html')).href
let window: BrowserWindow | null = null

async function openWindow() {
  window = new BrowserWindow({
    title: product.name,
    icon: join(app.getAppPath(), 'assets', product.id + '.png'),
    width: 1100,
    height: 720,
    minWidth: 640,
    minHeight: 440,
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', (event) => event.preventDefault())
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  contents.session.setPermissionCheckHandler(() => false)
  window.once('ready-to-show', () => window?.show())
  window.on('closed', () => { window = null })
  await window.loadURL(rendererUrl)
}

function startupFailed() {
  console.error(JSON.stringify({ event: 'startup_failed' }))
  app.exit(1)
}

function showWorkbench() {
  if (!window) {
    void openWindow().catch(startupFailed)
    return
  }
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

app.whenReady().then(async () => {
  if (!ownsProfile) return
  if (!app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'assets', product.id + '.png'))
  app.on('second-instance', () => { if (window) showWorkbench() })
  const mode = __WORKBENCH_DEMO__ && !app.isPackaged ? 'demo' : 'local'
  const generalChats = mode === 'local' && product.id === 'workbench' ? generalChatSessions({ ollama: ollama() }) : undefined
  if (generalChats) app.once('will-quit', generalChats.close)
  const profilePath = app.getPath('userData')
  const location = mode === 'local' && product.workspaceBackup ? await workspaceLocation(profilePath) : undefined
  const workspaceRoot = location?.root ?? profilePath
  const databasePath = join(workspaceRoot, 'workbench.sqlite')
  const db = openWorkItems(mode === 'demo' ? ':memory:' : databasePath)
  const backupFilter = [{ name: 'Workbench backup', extensions: ['workbench-backup'] }]
  const workspaceBackup = location ? workspaceBackupActions({
    location, snapshot: db.backupTo,
    async saveFile() {
      if (!window) return null
      const result = await dialog.showSaveDialog(window, {
        title: 'Export Workbench backup',
        defaultPath: 'workbench-' + new Date().toISOString().slice(0, 10) + '.workbench-backup',
        filters: backupFilter
      })
      return result.canceled ? null : result.filePath ?? null
    },
    async pickFile() {
      if (!window) return null
      const result = await dialog.showOpenDialog(window, {
        title: 'Choose a Workbench backup', filters: backupFilter, properties: ['openFile']
      })
      return result.canceled ? null : result.filePaths[0] ?? null
    },
    async confirm(details) {
      if (!window) return false
      const summary = details.kind === 'restore' ? details.summary : null
      const counts = summary ? [
        summary.items + ' work items', summary.projects + ' projects', summary.attachments + ' attachments'
      ].join(', ') + '. ' : ''
      const answer = await dialog.showMessageBox(window, {
        type: 'question', buttons: ['Cancel', 'Switch and restart'], defaultId: 0, cancelId: 0, noLink: true,
        message: summary ? 'Restore this Workbench backup?' : 'Switch to the previous workspace?',
        detail: (summary ? 'Backup from ' + new Date(summary.createdAt).toLocaleString() + '. ' : '') + counts + 'Workbench will restart and keep the current workspace so you can switch back.'
      })
      return answer.response === 1
    },
    restart() {
      setTimeout(() => {
        app.relaunch()
        app.quit()
      }, 200)
    }
  }) : unavailableWorkspaceBackup

  let integrations = disconnectedIntegrations
  if (mode === 'demo') {
    const { demoIntegrations, demoWorkItems } = await import('./integrations/demo')
    for (const item of demoWorkItems) db.save(item)
    integrations = demoIntegrations
  }
  const github = mode === 'local' && product.github ? githubService({
    store: githubSettingsFile(join(workspaceRoot, 'github-activity.json')),
    openExternal: (url) => shell.openExternal(url)
  }) : async () => unavailableGitHub()
  const hasMacOffice = mode === 'local' && product.google && process.platform === 'darwin'
  const calendarDirectory = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'out', 'macos-calendar')
  const macOfficeCommand = hasMacOffice ? macOffice({
    store: macOfficeSettings(join(profilePath, 'mac-office.json')),
    calendar: appleCalendar(join(calendarDirectory, 'Workbench Calendar.app', 'Contents', 'MacOS', 'WorkbenchCalendar')),
    mail: appleMail(),
    openApp: openMacOfficeApp,
    openWeb: (url) => shell.openExternal(url)
  }) : unavailableMacOffice
  async function pickGoogleRegistration() {
    if (!window) return null
    const result = await dialog.showOpenDialog(window, {
      title: 'Choose your Google Desktop OAuth client', filters: [{ name: 'OAuth client JSON', extensions: ['json'] }],
      properties: ['openFile']
    })
    return result.canceled || !result.filePaths[0] ? null : readGoogleRegistration(result.filePaths[0])
  }

  const googleCalendar = mode === 'local' && product.google ? googleCalendarService({
    vault: credentialVault(join(profilePath, 'google-calendar-token.bin'), googleCalendarCredential,
      () => new GoogleError('OS-backed credential storage is unavailable. Unlock it, then retry.'),
      () => new GoogleError('Workbench could not read the saved Google Calendar connection. Reconnect Google Calendar.', true)),
    pickRegistration: pickGoogleRegistration,
    openExternal: (url) => shell.openExternal(url)
  }) : { command: async () => unavailableGoogleCalendar(), close: () => {} }
  const googleInbox = mode === 'local' && product.google ? googleInboxService({
    vault: credentialVault(join(profilePath, 'google-inbox-token.bin'), googleInboxCredential,
      () => new GoogleError('OS-backed credential storage is unavailable. Unlock it, then retry.'),
      () => new GoogleError('Workbench could not read the saved Gmail connection. Reconnect Gmail.', true)),
    pickRegistration: pickGoogleRegistration,
    openExternal: (url) => shell.openExternal(url)
  }) : { command: async () => unavailableGoogleInbox(), close: () => {} }
  app.once('will-quit', googleCalendar.close)
  app.once('will-quit', googleInbox.close)

  let liveAsana: ReturnType<typeof asanaService> | undefined
  if (mode === 'local' && product.asana) {
    const profile = app.getPath('userData')
    try {
      liveAsana = asanaService({
        store: openAsanaStore(join(profile, 'asana.sqlite')),
        vault: asanaTokenVault(join(profile, 'asana-token.bin')),
        promptToken: process.platform === 'darwin' ? promptForAsanaToken : undefined,
        openExternal: (url) => shell.openExternal(url)
      })
    } catch {
      console.error(JSON.stringify({ event: 'asana_cache_unavailable' }))
    }
  }
  const asana = liveAsana ?? unavailableAsana(mode, 'Asana is unavailable in this workspace.')
  const asanaTimer = liveAsana && setInterval(() => void asana.refreshIfDue().catch(() => {}), 5_000)
  asanaTimer?.unref()
  app.once('will-quit', () => {
    clearInterval(asanaTimer)
    asana.close()
  })
  void asana.refreshIfDue().catch(() => {})
  const codexEndpoint = mode === 'local' && product.sharedCodex ? process.env.WORKBENCH_CODEX_APP_SERVER : undefined
  const directCodex = codexDirectSend(codexEndpoint)
  const ownedHome = join(app.getPath('userData'), 'codex')
  const worktreeHome = join(app.getPath('userData'), 'worktrees')
  const desktopFor = (home: string) => codexDesktop(
    home,
    () => mode === 'local' && product.sharedCodex && Boolean(app.getApplicationNameForProtocol('codex://threads/new')),
    (url) => shell.openExternal(url)
  )
  const notifications = new Set<Notification>()
  const isArchivedCodex = (id: string) => db.isArchived({ kind: 'codex', scope: 'local', id })
  const externalLive = codexLive(codexEndpoint, isArchivedCodex)
  const managed = managedCodex({
    home: ownedHome, workspace: join(app.getPath('userData'), 'codex-workspace'),
    available: mode === 'local', external: directCodex.configured,
    binary: product.id === 'study' ? process.env.STUDY_CODEX_BIN : process.env.WORKBENCH_CODEX_BIN,
    isArchived: isArchivedCodex, remember: db.rememberManagedCodex,
    openBrowser: (url) => shell.openExternal(url)
  })
  const activeCodex = () => managed.live ?? externalLive
  const desktopHome = join(homedir(), '.codex')
  const ownedDesktop = desktopFor(ownedHome)
  const installedDesktop = product.sharedCodex ? desktopFor(desktopHome) : undefined
  const defaultDesktop = product.sharedCodex && process.env.CODEX_HOME && process.env.CODEX_HOME !== desktopHome
    ? desktopFor(process.env.CODEX_HOME) : installedDesktop
  const desktop = () => !defaultDesktop || (!directCodex.configured && db.managedCodexEnabled()) ? ownedDesktop : defaultDesktop
  const creatingChat = new Set<string>()
  let selectingChatFiles = false
  let pickedCheckout: { token: string; path: string } | undefined
  function checkoutPath(source: CheckoutSource) {
    if (source.kind === 'picked') return pickedCheckout?.token === source.token ? pickedCheckout.path : undefined
    const item = db.find(source.itemId)
    return item && !db.isArchived({ kind: 'work-item', scope: 'local', id: item.id }) ? item.repository?.path : undefined
  }
  async function hasChatWorkspace(id: string) {
    const worktree = db.chatWorktree(id.toLowerCase())
    if (!worktree) return true
    if (worktree.removed) return false
    const cwd = activeCodex().workspaceFor(id)
    if (cwd !== undefined && cwd !== worktree.cwd) return false
    return await realpath(worktree.cwd).catch(() => null) === worktree.cwd &&
      Boolean((await stat(worktree.cwd).catch(() => null))?.isDirectory())
  }
  function showCodexAlert(recorded: RecordedUpdate[]) {
    const updates = recorded.filter(({ id }) => !isArchivedCodex(id))
    if (!updates.length || !Notification.isSupported()) return
    const single = updates.length === 1 ? updates[0] : null
    const alert = new Notification({
      title: 'Codex saved activity',
      body: single ? 'A watched turn ' + (single.result.outcome === 'interrupted'
        ? 'was interrupted' : codexOutcomeLabels[single.result.outcome].toLowerCase()) + '.'
        : updates.length + ' watched conversations have new results.'
    })
    const release = () => { notifications.delete(alert) }
    alert.once('close', release)
    alert.once('failed', release)
    alert.once('click', () => {
      release()
      if (!single) {
        showWorkbench()
        return
      }
      void desktop().handoff({ kind: 'existing', id: single.id }).then((status) => {
        if (status === 'opened') return codexAction({ action: 'seen', id: single.id, turnId: single.result.turnId })
        showWorkbench()
      }).catch(showWorkbench)
    })
    if (notifications.size >= 20) notifications.values().next().value?.close()
    notifications.add(alert)
    alert.show()
  }
  const tracking = trackCodex({
    store: db.codexWatches,
    enabled: () => mode === 'local' && db.readPreferences().codexReadLocal,
    activity: (id) => desktop().activity(id),
    linked: db.linkedCodexIds,
    notify: showCodexAlert
  })
  let lastBadge = ''
  async function codexAction(request: CodexTrackingRequest) {
    const reply = await tracking.command(request)
    if (mode === 'local' && app.dock && reply.kind === 'watches') {
      const unread = reply.value.filter(({ id, unread }) => unread && !isArchivedCodex(id)).length
      const badge = unread ? String(unread) : ''
      if (badge !== lastBadge) {
        app.dock.setBadge(badge)
        lastBadge = badge
      }
    }
    return reply
  }
  const pollCodex = () => void tracking.poll().then(() => codexAction({ action: 'watches' })).catch(() => {})
  const codexTimer = mode === 'local' ? setInterval(pollCodex, 5_000) : undefined
  codexTimer?.unref()
  if (mode === 'local') pollCodex()
  app.once('will-quit', () => {
    clearInterval(codexTimer)
    tracking.close()
    externalLive.close()
    void managed.close()
    db.close()
  })
  registerWorkspace(() => window, rendererUrl, db, () => {
    const preferences = db.readPreferences()
    const adapters = mode === 'demo' ? integrations : {
      ...integrations,
      asana: liveAsana?.adapter() ?? (product.asana ? {
        ...integrations.asana, status: { state: 'degraded' as const, detail: 'The local Asana cache is unavailable.' }
      } : integrations.asana),
      codex: desktop().adapter(preferences.codexReadLocal, activeCodex().configured)
    }
    return readOverview(mode, db, adapters, preferences, product.id)
      .then((snapshot) => ({ ...snapshot, macOffice: hasMacOffice }))
  }, ({ kind, scope, id }) => {
    if (mode === 'demo') return null
    const windows = process.platform === 'win32'
    const script = app.isPackaged ? join(process.resourcesPath, 'checklist.cjs') : join(app.getAppPath(), 'tools/checklist.ts')
    const command = ['node', script, '--db', databasePath, 'list', kind, scope, id]
      .map((part) => "'" + part.replaceAll("'", windows ? "''" : "'\\''") + "'").join(' ')
    return windows ? '& ' + command : command
  }, {
    projects: projectActions(db.projects, {
      root: mode === 'local' ? join(workspaceRoot, 'project-files') : undefined,
      async pick(kind) {
        if (!window) return null
        const result = await dialog.showOpenDialog(window, {
          title: kind === 'attachment' ? 'Copy a file into the project' : 'Choose a project resource',
          properties: [kind === 'folder' || kind === 'repository' ? 'openDirectory' : 'openFile']
        })
        return result.canceled ? null : result.filePaths[0] ?? null
      },
      isRepository: async (path) => Boolean(await inspectCheckout(path)),
      reveal: (path) => shell.showItemInFolder(path),
      openWeb: (url) => shell.openExternal(url)
    }),
    async codexHistory(id) {
      if (mode === 'demo' || !db.readPreferences().codexReadLocal) return null
      return await desktop().adapter(true).history?.(id) ?? null
    },
    codexIngest: ingestWorkItem(db, {
      get configured() { return product.asana && activeCodex().configured },
      startLinked: (...args) => activeCodex().startLinked(...args)
    }),
    codexServer: managed.command,
    codexTransfer: installedDesktop ? desktopTransfer({
      store: db, desktop: installedDesktop, sourceDesktop: desktop, live: activeCodex,
      async readTicket(item) {
        const ref = asanaRef.safeParse(item.asana)
        if (!ref.success || mode !== 'local') return null
        const result = await asana.command({ action: 'task', ref: ref.data })
        return result.kind === 'task' ? result.value : null
      },
      async choosePath(defaultPath) {
        if (!window || mode !== 'local') return null
        const result = await dialog.showSaveDialog(window, {
          title: 'Save Codex handoff transcript', defaultPath,
          filters: [{ name: 'Markdown', extensions: ['md'] }]
        })
        return result.canceled ? null : result.filePath ?? null
      }
    }) : async () => ({ status: 'unavailable' }),
    async codexLive(request) {
      const liveCodex = activeCodex()
      if (request.action === 'checkout-options' || request.action === 'pick-checkout') {
        if (!liveCodex.configured) return { status: 'unavailable' }
        if (request.action === 'checkout-options') {
          const cwd = checkoutPath(request.source)
          const options = cwd && await inspectCheckout(cwd)
          return options ? { status: 'checkout-options', options } : { status: 'worktree-unavailable' }
        }
        const owner = window
        if (!owner || selectingChatFiles) return { status: 'busy' }
        selectingChatFiles = true
        try {
          const chosen = await dialog.showOpenDialog(owner, {
            title: 'Choose a Git checkout for this chat', properties: ['openDirectory']
          })
          if (chosen.canceled || !chosen.filePaths[0]) return { status: 'cancelled' }
          const options = await inspectCheckout(chosen.filePaths[0])
          if (!options) return { status: 'worktree-unavailable' }
          const token = randomUUID()
          pickedCheckout = { token, path: options.cwd }
          return { status: 'checkout-options', options: { ...options, token } }
        } finally {
          selectingChatFiles = false
        }
      }
      if (request.action === 'worktree-info') {
        return { status: 'worktree-info', worktree: db.chatWorktree(request.id.toLowerCase()) }
      }
      if (request.action === 'remove-worktree') {
        const id = request.id.toLowerCase()
        const worktree = db.chatWorktree(id)
        if (!worktree || worktree.removed || liveCodex.workspaceFor(id) !== worktree.cwd) return { status: 'worktree-unavailable' }
        const release = liveCodex.reserveIdleWorkspace(id)
        if (!release) return { status: 'busy' }
        try {
          const status = await removeChatWorktree(worktreeHome, worktree)
          if (status === 'ok') db.rememberChatWorktree(id, { ...worktree, removed: true })
          return { status }
        } finally {
          release()
        }
      }
      if (request.action === 'send' || request.action === 'steer' || request.action === 'queue' || request.action === 'send-queued') {
        if (!await hasChatWorkspace(request.id)) return { status: 'worktree-missing' }
      }
      if (request.action === 'review-files' || request.action === 'review-patch' || request.action === 'review-feedback') {
        const cwd = liveCodex.workspaceFor(request.id)
        if (!cwd) return { status: 'review-unavailable' }
        const sameWorkspace = () => liveCodex === activeCodex() && liveCodex.workspaceFor(request.id) === cwd
        if (request.action === 'review-files') {
          const files = await listReviewFiles(cwd)
          return sameWorkspace() ? files : { status: 'review-unavailable' }
        }
        const file = request.action === 'review-patch' ? request.file : request.feedback.file
        const result = await readReviewPatch(cwd, file)
        if (!sameWorkspace()) return { status: 'review-unavailable' }
        if (request.action === 'review-patch' || result.status !== 'review-patch') return result
        const feedback = request.feedback
        if (result.patch.fingerprint !== feedback.fingerprint) return { status: 'review-stale' }
        const text = formatReviewFeedback(result.patch, feedback)
        if (!text) return { status: 'review-invalid-lines' }
        if (feedback.delivery === 'draft') return { status: 'review-draft', text }
        if (!await hasChatWorkspace(request.id)) return { status: 'worktree-missing' }
        return await liveCodex.action({ action: 'send', id: request.id, text })
      }
      if (request.action === 'preview-file') {
        const cwd = liveCodex.workspaceFor(request.id)
        if (!cwd) return { status: 'preview-unavailable' }
        const result = await readWorkspacePreview(cwd, request.ref)
        return liveCodex === activeCodex() && liveCodex.workspaceFor(request.id) === cwd
          ? result : { status: 'preview-unavailable' }
      }
      if (request.action === 'open-web-link') {
        const target = webLink(request.url)
        if (!target || mode !== 'local') return { status: 'unavailable' }
        try {
          await shell.openExternal(target)
          return { status: 'ok' }
        } catch {
          return { status: 'unavailable' }
        }
      }
      if (request.action === 'pick-images' || request.action === 'pick-files') {
        const owner = window
        const cwd = liveCodex.workspaceFor(request.id)
        if (!owner || cwd === undefined || (request.action === 'pick-files' && !cwd)) return { status: 'unavailable' }
        if (selectingChatFiles) return { status: 'busy' }
        selectingChatFiles = true
        try {
          const images = request.action === 'pick-images'
          const selection = await dialog.showOpenDialog(owner, {
            title: images ? 'Attach images to Codex chat' : 'Reference files in the chat workspace',
            defaultPath: cwd || undefined,
            properties: ['openFile', 'multiSelections'],
            filters: images ? [{ name: 'Images', extensions: imageExtensions }] : undefined
          })
          if (selection.canceled || !selection.filePaths.length) return { status: 'cancelled' }
          if (liveCodex !== activeCodex()) return { status: 'unavailable' }
          return request.action === 'pick-images'
            ? await liveCodex.pickImages(request.id, selection.filePaths, request.existing)
            : await liveCodex.pickFiles(request.id, selection.filePaths)
        } finally {
          selectingChatFiles = false
        }
      }
      if (request.action !== 'create') return liveCodex.action(request)
      const version = request.work
      const ref = version && { kind: 'work-item', scope: 'local', id: version.id } as const
      const item = version && db.find(version.id)
      if (version && (!item || item.updatedAt !== version.updatedAt || (ref && db.isArchived(ref)))) return { status: 'conflict' }
      if (item && creatingChat.has(item.id)) return { status: 'busy' }
      if (item) creatingChat.add(item.id)
      try {
        const link = item && version && ref ? (id: string) => {
          if (db.isArchived(ref)) return null
          return db.update(version, { ...item, conversations: [...item.conversations, { scope: 'local', id }] })
        } : undefined
        if (request.worktree) {
          if (!liveCodex.configured) return { status: 'unavailable' }
          const { source, base } = request.worktree
          if (source.kind === 'work-item' && source.itemId !== item?.id) return { status: 'conflict' }
          const selected = checkoutPath(source)
          if (!selected) return { status: 'worktree-unavailable' }
          const prepared = await createChatWorktree(selected, worktreeHome, base)
          if (prepared.status !== 'worktree-created') return prepared
          const worktree = prepared.worktree
          if (liveCodex !== activeCodex()) return { status: 'worktree-retained', path: worktree.path }
          const created = await liveCodex.create(worktree.cwd)
          if (created.status !== 'created') return { status: 'worktree-retained', path: worktree.path }
          db.rememberChatWorktree(created.id, worktree)
          if (liveCodex.workspaceFor(created.id) !== worktree.cwd) {
            return { status: 'worktree-retained', path: worktree.path }
          }
          const linked = link?.(created.id)
          return { ...created, item: linked ?? undefined, linkConflict: Boolean(link && !linked) }
        }
        const cwd = item?.repository?.path
        if (cwd && (!isAbsolute(cwd) || !(await stat(cwd).catch(() => null))?.isDirectory())) return { status: 'invalid-path' }
        return await liveCodex.create(cwd, link)
      } finally {
        if (item) creatingChat.delete(item.id)
      }
    },
    async codexSend({ id, text }) {
      const localId = id.toLowerCase()
      if (isArchivedCodex(localId) || !await hasChatWorkspace(localId)) return { status: 'unavailable' }
      const request = { id: localId, text }
      const server = db.chatWorktree(localId) ? activeCodex() : managed.live
      if (server) {
        const opened = await server.action({ action: 'open', id: localId })
        if (opened.status !== 'chat') return { status: opened.status === 'not-found' ? 'not-loaded' : 'unavailable' }
        if (!await hasChatWorkspace(localId)) return { status: 'unavailable' }
        return server.sendIfOpen(request) ?? { status: 'unavailable' }
      }
      return externalLive.sendIfOpen(request) ?? directCodex.send(request)
    },
    codexHandoff: (target) => desktop().handoff(target),
    codexTracking: codexAction,
    async copyCodexText(text) {
      clipboard.writeText(text)
      return true
    },
    workspaceBackup,
    aiChat: generalChats?.command ?? unavailableAiChat,
    github,
    macOffice: macOfficeCommand,
    googleCalendar: googleCalendar.command,
    googleInbox: googleInbox.command,
    asana: asana.command
  })
  app.on('activate', () => {
    if (!window) void openWindow().catch(startupFailed)
  })
  if (mode === 'local' && db.managedCodexEnabled()) void managed.command('start')
  await openWindow()
}).catch(startupFailed)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
