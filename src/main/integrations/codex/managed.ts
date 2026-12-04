import { constants } from 'node:fs'
import { access, mkdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import type { CodexServerAction, CodexServerStatus } from '../../../shared/codex-server.ts'
import { AppServerStartupError, connectOwnedAppServer } from './app-server.ts'
import { codexLive } from './live.ts'

const accountResponse = z.object({
  account: z.object({ type: z.string() }).nullable(),
  requiresOpenaiAuth: z.boolean()
})
const loginResponse = z.object({ type: z.literal('chatgpt'), loginId: z.uuid(), authUrl: z.url() })
const loginCompleted = z.object({ loginId: z.uuid(), success: z.boolean() })

function browserSignInUrl(candidate: string) {
  const url = new URL(candidate)
  return url.protocol === 'https:' && ['auth.openai.com', 'chatgpt.com'].includes(url.host) &&
    !url.username && !url.password ? url.href : null
}

async function findCodexBinaries(explicit?: string) {
  const bundled = 'ChatGPT.app/Contents/Resources/codex-cli'
  const searchPath = (process.env.PATH ?? '').split(delimiter).filter(isAbsolute)
  const candidates = explicit ? [explicit] : [
    ...searchPath.map((path) => join(path, process.platform === 'win32' ? 'codex.exe' : 'codex')),
    ...(process.platform === 'darwin' ? [
      '/opt/homebrew/bin/codex', '/usr/local/bin/codex',
      ...['/Applications', join(homedir(), 'Applications')].flatMap((directory) => [
        join(directory, bundled, 'bin', 'codex'), join(directory, bundled, 'CodexCLI.app', 'Contents', 'MacOS', 'codex')
      ])
    ] : [])
  ]
  const available: string[] = []
  for (const candidate of new Set(candidates)) {
    if (!isAbsolute(candidate)) continue
    const info = await stat(candidate).catch(() => null)
    if (info?.isFile() && await access(candidate, constants.X_OK).then(() => true, () => false)) available.push(candidate)
  }
  return available
}

export function managedCodex(options: {
  home: string
  workspace: string
  available: boolean
  binary?: string
  external: boolean
  isArchived: (id: string) => boolean
  remember: (enabled: boolean) => void
  openBrowser: (url: string) => Promise<void>
}) {
  let live: ReturnType<typeof codexLive> | undefined
  let state: CodexServerStatus['state'] = options.external ? 'external' : options.available ? 'stopped' : 'unavailable'
  let account: CodexServerStatus['account'] = 'unknown'
  let message: string | null = null
  let loginId: string | undefined
  let changingAuth = false
  let disposed = false

  const status = (): CodexServerStatus => ({ state, account, signingIn: Boolean(loginId) || changingAuth, message })

  async function readAccount() {
    const session = live
    if (!session || state !== 'running') return
    try {
      const connection = await session.connect()
      const value = accountResponse.parse(await connection.request('account/read', { refreshToken: false }))
      if (live !== session || state !== 'running') return
      account = value.account ? 'signed-in' : value.requiresOpenaiAuth ? 'signed-out' : 'provider-configured'
    } catch {
      if (live === session) account = 'unknown'
    }
  }

  async function start() {
    if (!options.available || options.external || disposed || ['running', 'starting', 'stopping'].includes(state)) return
    state = 'starting'
    message = null
    account = 'unknown'
    try {
      const candidates = await findCodexBinaries(options.binary)
      if (disposed) return
      if (!candidates.length) {
        state = 'missing-cli'
        message = options.binary
          ? 'The configured Codex executable is missing or cannot be run. Check the executable path.'
          : 'Install the Codex CLI or ChatGPT Desktop, then try again.'
        return
      }
      await Promise.all([options.home, options.workspace].map((path) => mkdir(path, { recursive: true, mode: 0o700 })))
      if (disposed) return
      let failure: unknown
      for (const binary of candidates) {
        const session: ReturnType<typeof codexLive> = codexLive(async (receive, disconnected) =>
          connectOwnedAppServer(binary, options.home, options.workspace, (event) => {
            receive(event)
            if (event.method === 'account/login/completed') {
              const completed = loginCompleted.safeParse(event.params)
              if (completed.success && completed.data.loginId === loginId) {
                loginId = undefined
                message = completed.data.success ? null : 'Sign-in did not complete. You can try again.'
                void readAccount()
              }
            } else if (event.method === 'account/updated') {
              void readAccount()
            }
          }, () => {
            disconnected()
            if (live === session && state === 'running') {
              state = 'failed'
              account = 'unknown'
              loginId = undefined
              message = 'The Codex App Server stopped unexpectedly. Start it again to reconnect.'
              live = undefined
              void session.close()
            }
          }), options.isArchived)
        live = session
        try {
          await session.connect()
        } catch (error) {
          failure = error
          if (live === session) live = undefined
          await session.close()
          if (disposed) return
          continue
        }
        if (disposed || live !== session) return
        state = 'running'
        options.remember(true)
        await readAccount()
        return
      }
      throw failure
    } catch (error) {
      const failed = live
      live = undefined
      await failed?.close()
      if (disposed) return
      state = 'failed'
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      message = error instanceof AppServerStartupError ? error.message
        : code && ['EACCES', 'EPERM', 'ENOTDIR', 'EEXIST', 'EROFS'].includes(code)
          ? 'Workbench could not create or write to its private Codex profile. Check your Workbench profile permissions.'
          : 'Workbench could not start the private Codex App Server. Try starting it again.'
    }
  }

  async function stop() {
    if (disposed || !options.available || options.external || state === 'starting' || state === 'stopping') return
    if (live?.hasActiveTurns()) {
      message = 'Wait for your running chats to finish or stop their turns first.'
      return
    }
    state = 'stopping'
    const session = live
    live = undefined
    loginId = undefined
    account = 'unknown'
    message = null
    options.remember(false)
    await session?.close()
    if (!disposed) state = 'stopped'
  }

  async function signIn() {
    const session = live
    if (!session || state !== 'running' || loginId || changingAuth || account === 'signed-in' || account === 'provider-configured') return
    changingAuth = true
    message = null
    let requestedId: string | undefined
    try {
      const connection = await session.connect()
      const result = loginResponse.parse(await connection.request('account/login/start', { type: 'chatgpt' }))
      requestedId = result.loginId
      if (live !== session || state !== 'running') return
      const url = browserSignInUrl(result.authUrl)
      if (!url) throw new Error('Unrecognised sign-in URL')
      loginId = requestedId
      await options.openBrowser(url)
    } catch {
      if (live === session) {
        if (requestedId) {
          await session.connect().then((connection) =>
            connection.request('account/login/cancel', { loginId: requestedId })).catch(() => {})
        }
        loginId = undefined
        message = 'Could not open Codex sign-in. Try again.'
      }
    } finally {
      changingAuth = false
    }
  }

  async function cancelSignIn() {
    const session = live
    const pending = loginId
    if (!session || !pending || changingAuth) return
    changingAuth = true
    try {
      const connection = await session.connect()
      await connection.request('account/login/cancel', { loginId: pending })
      if (live === session) {
        loginId = undefined
        message = null
      }
    } catch {
      if (live === session) message = 'Could not cancel Codex sign-in. Try again.'
    } finally {
      changingAuth = false
    }
  }

  return {
    get live() {
      return state === 'running' && (account === 'signed-in' || account === 'provider-configured') ? live : undefined
    },
    async command(action: CodexServerAction): Promise<CodexServerStatus> {
      if (action === 'start') await start()
      if (action === 'stop') await stop()
      if (action === 'sign-in') await signIn()
      if (action === 'cancel-sign-in') await cancelSignIn()
      return status()
    },
    close() {
      disposed = true
      const session = live
      live = undefined
      return session?.close()
    }
  }
}
