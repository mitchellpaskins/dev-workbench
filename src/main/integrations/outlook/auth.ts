import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { z } from 'zod'
import type { OutlookRegistration } from '../../../shared/outlook'

export const callbackPath = '/workbench/outlook'
const scopes = {
  calendar: 'https://graph.microsoft.com/Calendars.Read offline_access',
  invitations: 'https://graph.microsoft.com/Calendars.ReadWrite https://graph.microsoft.com/User.Read offline_access',
  inbox: 'https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/User.Read offline_access'
}
const tokenReply = z.object({
  token_type: z.string().toLowerCase().pipe(z.literal('bearer')),
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().positive()
})

export class OutlookError extends Error {
  constructor(message: string, readonly reconnect = false) { super(message) }
}

export class OutlookTokenRejected extends OutlookError {
  constructor() { super('Microsoft requires a new sign-in. Reconnect Outlook and try again.', true) }
}

async function acquireToken(request: typeof fetch, registration: OutlookRegistration,
  form: Record<string, string>, scope: string, cancel?: AbortSignal) {
  const timeout = AbortSignal.timeout(12_000)
  const response = await request(identityUrl(registration, 'token'), {
    method: 'POST', redirect: 'error', signal: cancel ? AbortSignal.any([cancel, timeout]) : timeout,
    body: new URLSearchParams({ client_id: registration.clientId, scope, ...form })
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (body?.error === 'invalid_grant' || body?.error === 'interaction_required') {
      throw new OutlookError('Microsoft requires a new sign-in. Reconnect Outlook and try again.', true)
    }
    throw new OutlookError('Microsoft could not complete sign-in. Check the app registration and its permissions.')
  }
  const parsed = tokenReply.safeParse(await response.json())
  if (!parsed.success) throw new OutlookError('Microsoft returned an incomplete sign-in response.')
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresAt: Date.now() + parsed.data.expires_in * 1000
  }
}

function identityUrl({ tenantId }: OutlookRegistration, action: 'authorize' | 'token') {
  return new URL('https://login.microsoftonline.com/' + (tenantId ?? 'organizations') + '/oauth2/v2.0/' + action)
}

export function refreshOutlookToken(request: typeof fetch, registration: OutlookRegistration, refreshToken: string, area: keyof typeof scopes = 'calendar') {
  return acquireToken(request, registration, { grant_type: 'refresh_token', refresh_token: refreshToken }, scopes[area])
}

export async function signInOutlook(request: typeof fetch, registration: OutlookRegistration,
  openBrowser: (url: string) => Promise<void>, signal: AbortSignal, area: keyof typeof scopes = 'calendar') {
  const scope = scopes[area]
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 })
  const cancel = AbortSignal.any([signal, AbortSignal.timeout(180_000)])
  try {
    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', () => reject(new OutlookError('Workbench could not start the local Microsoft sign-in callback.')))
      server.listen({ host: '127.0.0.1', port: 0, signal: cancel }, () => {
        const address = server.address()
        if (address && typeof address === 'object') resolve(address.port)
        else reject(new OutlookError('Workbench could not start the local sign-in callback.'))
      })
      server.once('close', () => reject(new OutlookError('The Microsoft sign-in window expired or was cancelled.')))
    })
    const redirect = new URL('http://localhost:' + port + callbackPath)
    const authorize = identityUrl(registration, 'authorize')
    authorize.search = new URLSearchParams({
      client_id: registration.clientId, response_type: 'code', response_mode: 'query',
      redirect_uri: redirect.href, scope, state, code_challenge: challenge,
      code_challenge_method: 'S256', prompt: 'select_account'
    }).toString()

    const code = await new Promise<string>((resolve, reject) => {
      const abort = () => reject(new OutlookError('The Microsoft sign-in window expired or was cancelled.'))
      cancel.throwIfAborted()
      cancel.addEventListener('abort', abort, { once: true })
      server.once('close', () => cancel.removeEventListener('abort', abort))
      server.on('request', (req, res) => {
        const url = new URL('http://localhost:' + port)
        const path = req.url ?? ''
        if (path.startsWith(callbackPath + '?')) url.search = path.slice(callbackPath.length)
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Connection', 'close')
        if (req.method !== 'GET' || req.headers.host !== redirect.host || url.searchParams.get('state') !== state) {
          res.writeHead(404).end('This callback does not match the current Workbench sign-in.')
          return
        }
        const authorizationCode = url.searchParams.get('code')
        if (!authorizationCode) {
          res.end('Microsoft did not authorise the connection. Return to Workbench.', () =>
            reject(new OutlookError('Microsoft did not authorise the connection. Check consent with your organisation.')))
          return
        }
        res.end('Sign-in response received. Return to Workbench to check the connection.', () => resolve(authorizationCode))
      })
      void openBrowser(authorize.href).catch(() => reject(new OutlookError('Workbench could not open the Microsoft sign-in page.')))
    })
    server.close()
    return await acquireToken(request, registration, {
      grant_type: 'authorization_code', code, redirect_uri: redirect.href, code_verifier: verifier
    }, scope, cancel)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
