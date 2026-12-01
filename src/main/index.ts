import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, clipboard, Notification, shell } from 'electron'
import { ingestWorkItem } from './application/ingest'
import { readOverview } from './application/overview'
import { openAsanaStore } from './database/asana'
import { openWorkItems } from './database/work-items'
import { asanaTokenVault, promptForAsanaToken } from './integrations/asana/credentials'
import { asanaService, unavailableAsana } from './integrations/asana/service'
import { codexDirectSend } from './integrations/codex/send'
import { codexDesktop } from './integrations/codex/desktop'
import { trackCodex, type RecordedUpdate } from './integrations/codex/tracking'
import { codexOutcomeLabels, type CodexTrackingRequest } from '../shared/codex-tracking'
import { disconnectedIntegrations } from './integrations/disconnected'
import { registerWorkspace } from './ipc/register'

declare const __WORKBENCH_DEVELOPMENT__: boolean
declare const __WORKBENCH_DEMO__: boolean

app.setName('Workbench')

const devUrl = __WORKBENCH_DEVELOPMENT__ && !app.isPackaged && process.env.ELECTRON_RENDERER_URL
const rendererUrl = devUrl
  ? new URL(devUrl).href
  : pathToFileURL(join(import.meta.dirname, '../renderer/index.html')).href
let window: BrowserWindow | null = null

async function openWindow() {
  window = new BrowserWindow({
    title: 'Workbench',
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
  const mode = __WORKBENCH_DEMO__ && !app.isPackaged ? 'demo' : 'local'
  const databasePath = join(app.getPath('userData'), 'workbench.sqlite')
  const db = openWorkItems(mode === 'demo' ? ':memory:' : databasePath)

  let integrations = disconnectedIntegrations
  if (mode === 'demo') {
    const { demoIntegrations, demoWorkItems } = await import('./integrations/demo')
    for (const item of demoWorkItems) db.save(item)
    integrations = demoIntegrations
  }
  let liveAsana: ReturnType<typeof asanaService> | undefined
  if (mode === 'local') {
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
  const directCodex = codexDirectSend(mode === 'local' ? process.env.WORKBENCH_CODEX_APP_SERVER : undefined)
  const desktop = codexDesktop(
    process.env.CODEX_HOME || join(homedir(), '.codex'),
    () => mode === 'local' && Boolean(app.getApplicationNameForProtocol('codex://threads/new')),
    (url) => shell.openExternal(url)
  )
  const notifications = new Set<Notification>()
  const isArchivedCodex = (id: string) => db.isArchived({ kind: 'codex', scope: 'local', id })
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
      void desktop.handoff({ kind: 'existing', id: single.id }).then((status) => {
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
    activity: desktop.activity,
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
    db.close()
  })
  registerWorkspace(() => window, rendererUrl, db, () => {
    const preferences = db.readPreferences()
    const adapters = mode === 'demo' ? integrations : {
      ...integrations,
      asana: liveAsana?.adapter() ?? {
        ...integrations.asana, status: { state: 'degraded' as const, detail: 'The local Asana cache is unavailable.' }
      },
      codex: desktop.adapter(preferences.codexReadLocal, directCodex.configured)
    }
    return readOverview(mode, db, adapters, preferences)
  }, ({ kind, scope, id }) => mode === 'demo' ? null :
    ['node', join(app.getAppPath(), 'tools/checklist.ts'), '--db', databasePath, 'list', kind, scope, id]
      .map((part) => "'" + part.replaceAll("'", "'\\''") + "'").join(' '), {
    async codexHistory(id) {
      if (mode === 'demo' || !db.readPreferences().codexReadLocal) return null
      return await desktop.adapter(true).history?.(id) ?? null
    },
    codexIngest: ingestWorkItem(db, directCodex),
    codexSend: ({ id, text }) => {
      const localId = id.toLowerCase()
      if (isArchivedCodex(localId)) return Promise.resolve({ status: 'unavailable' })
      return directCodex.send({ id: localId, text })
    },
    codexHandoff: (target) => desktop.handoff(target),
    codexTracking: codexAction,
    async copyCodexText(text) {
      clipboard.writeText(text)
      return true
    },
    asana: asana.command
  })
  app.on('activate', () => {
    if (!window) void openWindow().catch(startupFailed)
  })
  await openWindow()
}).catch(startupFailed)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
