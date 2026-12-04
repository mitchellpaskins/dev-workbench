import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { promisify } from 'node:util'
import { z } from 'zod'
import { macEvent, macMessage, macSource } from '../../../shared/mac-office'
import mailScript from '../../../../native/macos/mail.applescript?raw'

const exec = promisify(execFile)
const choices = z.object({ choices: z.array(macSource).max(200) })
const mailFeed = z.object({ source: macSource, recent: z.array(macMessage).max(15), unread: z.array(macMessage).max(15) })
const calendarFeed = z.object({
  source: macSource,
  events: z.array(macEvent.omit({ canJoin: true }).extend({ joinUrl: z.string().max(4096).nullish() })).max(300)
})
const failure = z.object({ error: z.string() })

export class MacOfficeError extends Error {}

const errors: Record<string, { mail: string; calendar: string }> = {
  permission: {
    mail: 'Allow Workbench to control Mail in System Settings → Privacy & Security → Automation, then try again.',
    calendar: 'Allow Workbench calendar access in System Settings → Privacy & Security → Calendars, then try again.'
  },
  source: { mail: 'Apple Mail could not find that inbox or message. Select the account again or refresh.',
    calendar: 'Apple Calendar could not find that calendar. Select it again.' },
  changed: { mail: 'This message changed or moved. Refresh the inbox.', calendar: 'This event changed. Refresh the calendar.' },
  'not-running': { mail: 'Open Apple Mail to refresh this inbox.', calendar: 'Open Apple Calendar and try again.' },
  unsupported: { mail: 'Apple Mail integration is unavailable.', calendar: 'Apple Calendar integration requires macOS 14 or later.' }
}

async function jsonCommand(binary: string, args: string[], service: 'mail' | 'calendar', timeout: number) {
  try {
    const { stdout } = await exec(binary, args, { encoding: 'utf8', timeout, maxBuffer: 512 * 1024 })
    const value: unknown = JSON.parse(stdout)
    const problem = failure.safeParse(value)
    if (problem.success) throw new MacOfficeError(errors[problem.data.error]?.[service] ??
      (service === 'mail' ? 'Apple Mail could not complete the request.' : 'Apple Calendar could not complete the request.'))
    return value
  } catch (error) {
    if (error instanceof MacOfficeError) throw error
    throw new MacOfficeError(service === 'mail' ? 'Could not read Apple Mail. Open Mail and try again.'
      : 'Could not read Apple Calendar. Check Calendar access and try again.')
  }
}

export function appleMail() {
  const run = (args: string[], timeout = 20_000) =>
    jsonCommand('/usr/bin/osascript', ['-e', mailScript, ...args], 'mail', timeout)
  return {
    discover: async () => choices.parse(await run(['discover'], 150_000)).choices,
    read: async (accountId: string) => mailFeed.parse(await run(['read', accountId])),
    async open(accountId: string, id: string, version: string) {
      return z.object({ opened: z.literal(true) }).parse(await run(['open', accountId, id, version])).opened
    },
    async setRead(accountId: string, id: string, version: string, isRead: boolean) {
      return z.object({ isRead: z.boolean() }).parse(await run(['set-read', accountId, id, version, String(isRead)])).isRead
    }
  }
}

export function appleCalendar(executable: string) {
  async function run(args: string[], timeout: number) {
    if (!await access(executable).then(() => true, () => false)) {
      throw new MacOfficeError('This build needs the Workbench Calendar helper. Reinstall or rebuild Workbench.')
    }
    return jsonCommand(executable, args, 'calendar', timeout)
  }
  return {
    discover: async () => choices.parse(await run(['discover'], 150_000)).choices,
    read: async (calendarId: string, from: string, through: string) =>
      calendarFeed.parse(await run(['read', calendarId, from, through], 15_000))
  }
}

export async function openMacOfficeApp(service: 'mail' | 'calendar') {
  await exec('/usr/bin/open', ['-b', service === 'mail' ? 'com.apple.mail' : 'com.apple.iCal'], { timeout: 10_000 })
}

export function macMeetingLink(value: string | null | undefined) {
  const url = value && URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return null
  const supported = ['meet.google.com', 'teams.microsoft.com', 'zoom.us'].includes(url.hostname)
    || url.hostname.endsWith('.zoom.us')
  return supported ? url.href : null
}
