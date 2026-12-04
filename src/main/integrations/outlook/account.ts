import { z } from 'zod'
import { outlookAccount } from '../../../shared/outlook'
import { OutlookError, OutlookTokenRejected } from './auth'

const user = z.object({ id: z.string(), mail: z.string().nullish(), userPrincipalName: z.string().nullish() })

export async function readOutlookAccount(request: typeof fetch, token: string, cancel: AbortSignal) {
  const url = new URL('https://graph.microsoft.com/v1.0/me')
  url.searchParams.set('$select', 'id,mail,userPrincipalName')
  const response = await request(url, {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error',
    signal: AbortSignal.any([cancel, AbortSignal.timeout(12_000)])
  })
  if (response.status === 401) throw new OutlookTokenRejected()
  if (!response.ok) throw new OutlookError('Microsoft could not verify the Outlook account. Check User.Read consent.')
  const profile = user.parse(await response.json())
  return outlookAccount.parse({ id: profile.id, address: profile.mail || profile.userPrincipalName })
}
