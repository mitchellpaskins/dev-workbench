import { asanaTaskIdFromUrl, type AsanaAccount, type AsanaConnection, type AsanaRef, type AsanaReply, type AsanaRequest } from '../../../shared/asana'
import type { AsanaTask } from '../../../shared/domain'
import type { AsanaStore } from '../../database/asana'
import type { AsanaAdapter } from '../ports'
import type { TokenVault } from './credentials'
import { asanaClient, taskPermalink } from './client'
import { AsanaError, asanaHttp } from './http'

const interval = 60_000
const failureInterval = 60_000
const developerSettings = 'https://app.asana.com/0/my-apps'
const done = { kind: 'done', value: null } as const

function publicMessage(error: unknown) {
  return error instanceof AsanaError ? error.message : 'Workbench could not complete the Asana action.'
}

function cachedSummary({ ref, title, project, status, projectNames, statusNames, dueOn, completed, parent, url }: AsanaTask): AsanaTask {
  return { ref, title, project, status, projectNames, statusNames, dueOn, completed, parent, url }
}

export function asanaService({
  store, vault, promptToken, openExternal, fetchRequest
}: {
  store: AsanaStore
  vault: TokenVault
  promptToken?: () => Promise<string | null>
  openExternal: (url: string) => Promise<void>
  fetchRequest?: typeof fetch
}) {
  const http = asanaHttp(fetchRequest)
  let refreshJob: { revision: string; controller: AbortController; done: Promise<void> } | undefined
  let inProgress = false
  let nextAutomatic = 0
  let activity = new AbortController()
  let closed = false

  function connection(): AsanaConnection {
    return {
      mode: 'local', account: store.get().account, canConnect: Boolean(promptToken && vault.available()),
      syncing: Boolean(refreshJob && !refreshJob.controller.signal.aborted),
      cachedCount: store.count()
    }
  }

  function cancelRefresh() {
    refreshJob?.controller.abort()
    refreshJob = undefined
  }

  function configurationChanged() {
    cancelRefresh()
    activity.abort()
    activity = new AbortController()
  }

  async function exclusive<T>(operation: () => Promise<T>) {
    if (inProgress) throw new AsanaError('Another Asana action is in progress.')
    inProgress = true
    try {
      return await operation()
    } finally {
      inProgress = false
    }
  }

  async function getClient(account: AsanaAccount, signal = activity.signal) {
    const stored = await vault.read()
    if (!stored || stored.accountId !== account.user.gid) throw new AsanaError('Reconnect to Asana to refresh this account.')
    signal.throwIfAborted()
    const current = store.get().account
    if (current?.user.gid !== account.user.gid ||
      current.selected.length !== account.selected.length || !account.selected.every((id) => current.selected.includes(id))) {
      throw new AsanaError('Your Asana connection changed. Try again.')
    }
    return asanaClient(http.using(stored.token, signal))
  }

  async function onTask(ref: AsanaRef) {
    const { revision, account } = store.get()
    if (!account?.selected.includes(ref.scope)) throw new AsanaError('Select the task’s workspace in Asana settings.')
    return { revision, account, client: await getClient(account) }
  }

  function configure(revision: string, next: AsanaAccount | null, retain = false) {
    if (!store.configure(revision, next, retain)) throw new AsanaError('Your Asana connection changed. Try again.')
    configurationChanged()
  }

  async function connect() {
    return exclusive(async () => {
      if (!promptToken || !vault.available()) throw new AsanaError('Secure Asana token entry is unavailable on this computer.')
      cancelRefresh()
      const { revision, account } = store.get()
      const token = await promptToken()
      if (token === null) return
      if (!token || token.length > 8192 || /\s/.test(token)) throw new AsanaError('Paste a valid Asana token in the macOS prompt.')
      const identify = await asanaClient(http.using(token, activity.signal)).identify()
      const sameAccount = identify.user.gid === account?.user.gid
      const selected = sameAccount
        ? account.selected.filter((id) => identify.workspaces.some(({ gid }) => id === gid))
        : []
      if (closed || store.get().revision !== revision) throw new AsanaError('Your Asana connection changed. Try again.')
      await vault.save({ accountId: identify.user.gid, token })
      configure(revision, { ...identify, selected, lastSync: sameAccount ? account.lastSync : null, syncError: null }, sameAccount)
      nextAutomatic = 0
    })
  }

  async function refresh() {
    const { revision, account } = store.get()
    if (!account) throw new AsanaError('Connect an Asana account first.')
    if (inProgress) throw new AsanaError('Wait for the current Asana action to finish.')
    if (refreshJob?.revision === revision) return refreshJob.done

    const controller = new AbortController()
    const run = async () => {
      try {
        const client = await getClient(account, controller.signal)
        const workspaces = await client.workspaces()
        const selected = account.selected.filter((id) => workspaces.some(({ gid }) => id === gid))
        const entries: AsanaTask[] = []
        for (const workspace of selected) entries.push(...await client.assigned(workspace))
        if (closed || controller.signal.aborted) return
        store.refresh(revision, { ...account, workspaces, selected, syncError: null, lastSync: new Date().toISOString() }, entries)
        nextAutomatic = Date.now() + interval
      } catch (error) {
        if (closed || controller.signal.aborted) return
        nextAutomatic = error instanceof AsanaError && (error.status === 401 || error.status === 403)
          ? Number.POSITIVE_INFINITY : Date.now() + failureInterval
        store.failed(revision, publicMessage(error))
        throw error
      } finally {
        if (refreshJob?.controller === controller) refreshJob = undefined
      }
    }

    cancelRefresh()
    const done = run()
    refreshJob = { revision, controller, done }
    return done
  }

  async function refreshIfDue() {
    if (closed || inProgress || refreshJob || Date.now() < nextAutomatic || http.paused()) return
    const account = store.get().account
    if (!account?.selected.length || (account.lastSync && Date.now() - Date.parse(account.lastSync) < interval)) return
    await refresh().catch(() => {})
  }

  async function command(request: AsanaRequest): Promise<AsanaReply> {
    try {
      switch (request.action) {
        case 'connection': break
        case 'connect':
          await connect()
          void refreshIfDue().catch(() => {})
          break
        case 'openDeveloperSettings':
          await openExternal(developerSettings)
          return done
        case 'disconnect':
          await exclusive(async () => {
            const { revision } = store.get()
            configurationChanged()
            await vault.remove()
            configure(revision, null)
          })
          break
        case 'clear':
          await exclusive(async () => {
            const { revision, account } = store.get()
            configure(revision, account ? { ...account, lastSync: null, syncError: null } : null)
            nextAutomatic = Date.now() + interval
          })
          break
        case 'select':
          await exclusive(async () => {
            const { revision, account } = store.get()
            if (!account) throw new AsanaError('Connect an Asana account first.')
            const selected = [...new Set(request.scopes)]
            if (!selected.every((id) => account.workspaces.some(({ gid }) => id === gid))) {
              throw new AsanaError('Select workspaces available to this account.')
            }
            configure(revision, { ...account, selected, lastSync: null, syncError: null }, true)
            nextAutomatic = 0
          })
          void refreshIfDue().catch(() => {})
          break
        case 'refresh':
          await refresh()
          break
        case 'openTask': {
          const link = store.tasks().find(({ ref }) => ref.scope === request.ref.scope && ref.id === request.ref.id)
          await openExternal(taskPermalink(request.ref.id, link?.url))
          return done
        }
        case 'resolveTaskLink': {
          const id = asanaTaskIdFromUrl(request.url)
          if (!id) throw new AsanaError('Paste a link directly to an Asana task or subtask.')
          const { account } = store.get()
          if (!account) throw new AsanaError('Connect Asana in My Asana tasks to look up this link.')
          const client = await getClient(account)
          const ref = await client.resolveTask(id)
          if (!ref) throw new AsanaError('Asana could not identify the workspace for this task.')
          if (!store.get().account?.selected.includes(ref.scope)) throw new AsanaError('Select the task’s workspace in Asana settings.')
          return { kind: 'taskRef', value: ref }
        }
        case 'task': {
          const { client } = await onTask(request.ref)
          return { kind: 'task', value: await client.get(request.ref) }
        }
        case 'subtasks': {
          const { client } = await onTask(request.ref)
          return { kind: 'subtasks', value: await client.subtasks(request.ref) }
        }
        case 'comments': {
          const { client } = await onTask(request.ref)
          return { kind: 'comments', value: await client.comments(request.ref) }
        }
        case 'comment':
          return await exclusive(async () => {
            const { client } = await onTask(request.ref)
            await client.comment(request.ref, request.text)
            return done
          })
        case 'workflow': {
          const { client } = await onTask(request.ref)
          return { kind: 'workflow', value: await client.workflow(await client.get(request.ref), request.project) }
        }
        case 'assignees': {
          const { client } = await onTask(request.ref)
          return { kind: 'assignees', value: await client.assignees(request.ref.scope) }
        }
        case 'update':
          return await exclusive(async () => {
            cancelRefresh()
            const { revision, account, client } = await onTask(request.ref)
            const value = await client.update(request.ref, request.update)
            if (!closed) store.reconcile(revision, cachedSummary(value), value.assignee?.gid === account.user.gid)
            return { kind: 'task', value }
          })
      }
      return { kind: 'connection', value: connection() }
    } catch (error) {
      return { kind: 'error', value: publicMessage(error) }
    }
  }

  return {
    command, refreshIfDue,
    adapter(): AsanaAdapter {
      let account: AsanaAccount | null
      try {
        account = store.get().account
      } catch {
        return {
          provider: 'asana', status: { state: 'degraded', detail: 'The local Asana connection cache could not be read.' },
          list: async () => ({ items: [], nextCursor: null })
        }
      }
      return {
        provider: 'asana',
        status: !account
          ? { state: 'disconnected', detail: 'Connect Asana to read your assigned tasks.' }
          : account.syncError
            ? { state: 'degraded', detail: account.syncError }
            : { state: 'connected', detail: account.selected.length ? 'Assigned tasks synchronise locally.' : 'Choose workspaces to synchronise.' },
        list: async () => ({ items: store.tasks(), nextCursor: null })
      }
    },
    close() {
      closed = true
      configurationChanged()
      store.close()
    }
  }
}

export function unavailableAsana(mode: 'local' | 'demo', detail: string) {
  return {
    refreshIfDue: async () => {},
    close: () => {},
    async command(request: AsanaRequest): Promise<AsanaReply> {
      return request.action === 'connection'
        ? { kind: 'connection', value: { mode, canConnect: false, account: null, syncing: false, cachedCount: 0 } }
        : { kind: 'error', value: detail }
    }
  }
}
