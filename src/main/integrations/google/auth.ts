import { createHash, randomBytes } from 'node:crypto'
import { open } from 'node:fs/promises'
import { createServer } from 'node:http'
import { z } from 'zod'
import { googleAccount } from '../../../shared/google-calendar'

export const googleRegistration = z.strictObject({
  clientId: z.string().max(300).regex(/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/),
  clientSecret: z.string().min(1).max(512)
})
export type GoogleRegistration = z.infer<typeof googleRegistration>

export async function readGoogleRegistration(path: string) {
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > 64_000) throw new Error('Invalid OAuth file')
    const buffer = Buffer.alloc(info.size)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    const { installed } = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'))
    return googleRegistration.parse({ clientId: installed.client_id, clientSecret: installed.client_secret })
  } catch {
    throw new GoogleError('Choose the OAuth client JSON downloaded for a Google Cloud Desktop app.')
  } finally {
    await file.close()
  }
}

const scopes = {
  calendar: 'https://www.googleapis.com/auth/calendar.events.readonly',
  invitations: 'https://www.googleapis.com/auth/calendar.events',
  inbox: 'https://www.googleapis.com/auth/gmail.modify'
} as const

export class GoogleError extends Error {
  constructor(message: string, readonly reconnect = false) { super(message) }
}

export class GoogleTokenRejected extends GoogleError {
  constructor() { super('Google requires a new sign-in. Reconnect your Google account.', true) }
}

const tokenReply = z.object({
  token_type: z.string().toLowerCase().pipe(z.literal('bearer')),
  access_token: z.string().min(1), refresh_token: z.string().min(1).optional(),
  expires_in: z.number().positive(), scope: z.string().optional()
})

async function acquire(request: typeof fetch, registration: GoogleRegistration,
  form: Record<string, string>, area: keyof typeof scopes, cancel?: AbortSignal) {
  const timeout = AbortSignal.timeout(12_000)
  const response = await request('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: cancel ? AbortSignal.any([cancel, timeout]) : timeout,
    body: new URLSearchParams({ client_id: registration.clientId, client_secret: registration.clientSecret, ...form })
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (body?.error === 'invalid_grant' || body?.error === 'interaction_required') throw new GoogleTokenRejected()
    throw new GoogleError('Google could not complete sign-in. Check the OAuth client and its permissions.')
  }
  const parsed = tokenReply.safeParse(await response.json())
  if (!parsed.success) throw new GoogleError('Google returned an incomplete sign-in response.')
  if (parsed.data.scope && !parsed.data.scope.split(/\s+/).includes(scopes[area])) {
    throw new GoogleError('Google did not grant the requested access. Reconnect and grant Workbench permission.')
  }
  return { accessToken: parsed.data.access_token, refreshToken: parsed.data.refresh_token,
    expiresAt: Date.now() + parsed.data.expires_in * 1000 }
}

export function refreshGoogleToken(request: typeof fetch, registration: GoogleRegistration, refreshToken: string,
  area: keyof typeof scopes) {
  return acquire(request, registration, { grant_type: 'refresh_token', refresh_token: refreshToken }, area)
}

export async function signInGoogle(request: typeof fetch, registration: GoogleRegistration, openBrowser: (url: string) => Promise<void>,
  signal: AbortSignal, area: keyof typeof scopes, email?: string) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const cancel = AbortSignal.any([signal, AbortSignal.timeout(180_000)])
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 })
  try {
    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', () => reject(new GoogleError('Workbench could not open the local Google sign-in listener.')))
      server.once('close', () => reject(new GoogleError('Google sign-in expired or was cancelled.')))
      server.listen({ host: '127.0.0.1', port: 0, signal: cancel }, () => {
        const address = server.address()
        if (address && typeof address === 'object') resolve(address.port)
        else reject(new GoogleError('Workbench could not open the local Google sign-in listener.'))
      })
    })
    const redirect = new URL('http://127.0.0.1:' + port)
    const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    authorize.search = new URLSearchParams({
      client_id: registration.clientId, response_type: 'code', redirect_uri: redirect.href,
      scope: 'openid email ' + scopes[area], state, code_challenge: challenge, code_challenge_method: 'S256',
      access_type: 'offline', prompt: 'consent select_account', ...(email ? { login_hint: email } : {})
    }).toString()
    const code = await new Promise<string>((resolve, reject) => {
      const abort = () => reject(new GoogleError('Google sign-in expired or was cancelled.'))
      cancel.throwIfAborted()
      cancel.addEventListener('abort', abort, { once: true })
      server.once('close', () => cancel.removeEventListener('abort', abort))
      server.on('request', (req, res) => {
        const raw = req.url ?? ''
        const params = new URLSearchParams(raw.startsWith('/?') ? raw.slice(2) : '')
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Connection', 'close')
        if (req.method !== 'GET' || req.headers.host !== redirect.host || params.get('state') !== state) {
          res.writeHead(404).end('This callback does not match the current Workbench sign-in.')
          return
        }
        const code = params.get('code')
        if (!code) {
          res.end('Google did not authorise the connection. Return to Workbench.', () =>
            reject(new GoogleError('Google did not authorise the connection. Check your consent and API access.')))
          return
        }
        res.end('Sign-in response received. Return to Workbench.', () => resolve(code))
      })
      void openBrowser(authorize.href).catch(() => reject(new GoogleError('Workbench could not open Google sign-in.')))
    })
    server.close()
    return await acquire(request, registration, {
      grant_type: 'authorization_code', code, redirect_uri: redirect.href, code_verifier: verifier
    }, area, cancel)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

export async function readGoogleAccount(request: typeof fetch, token: string, cancel: AbortSignal) {
  const response = await request('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error',
    signal: AbortSignal.any([cancel, AbortSignal.timeout(12_000)])
  })
  if (response.status === 401) throw new GoogleTokenRejected()
  if (!response.ok) throw new GoogleError('Google could not verify the signed-in account.')
  const profile = z.object({ sub: z.string(), email: z.email(), email_verified: z.literal(true) }).parse(await response.json())
  return googleAccount.parse({ id: profile.sub, address: profile.email })
}
