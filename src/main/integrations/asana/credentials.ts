import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { safeStorage } from 'electron'
import { z } from 'zod'
import { asanaGid } from '../../../shared/asana'
import { AsanaError } from './http'

const credential = z.strictObject({ accountId: asanaGid, token: z.string().min(1) })
type Credential = z.infer<typeof credential>
export interface TokenVault {
  available(): boolean
  read(): Promise<Credential | null>
  save(value: Credential): Promise<void>
  remove(): Promise<void>
}

export function asanaTokenVault(path: string): TokenVault {
  function available() {
    return safeStorage.isEncryptionAvailable() && (
      process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())
    )
  }

  function requireEncryption() {
    if (!available()) throw new AsanaError('OS-backed storage is unavailable. Unlock your keychain and try again.')
  }

  return {
    available,
    async read() {
      try {
        const bytes = await readFile(path)
        requireEncryption()
        const { result } = await safeStorage.decryptStringAsync(bytes)
        return credential.parse(JSON.parse(result))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        if (error instanceof AsanaError) throw error
        throw new AsanaError('Workbench could not read the stored Asana token. Reconnect to Asana.')
      }
    },
    async save(value) {
      requireEncryption()
      const file = path + '.' + randomUUID() + '.tmp'
      try {
        const bytes = await safeStorage.encryptStringAsync(JSON.stringify(credential.parse(value)))
        await writeFile(file, bytes, { mode: 0o600, flag: 'wx' })
        await rename(file, path)
      } finally {
        await rm(file, { force: true })
      }
    },
    remove: () => rm(path, { force: true })
  }
}

export function promptForAsanaToken(): Promise<string | null> {
  if (process.platform !== 'darwin') return Promise.reject(new AsanaError('Native Asana token entry is available on macOS.'))
  const script = `set promptResult to display dialog "Paste your Asana personal access token." default answer "" buttons {"Cancel", "Connect"} default button 2 cancel button 1 with title "Connect Asana to Workbench" with hidden answer
return text returned of promptResult`
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-e', script], { encoding: 'utf8', timeout: 180_000, maxBuffer: 24_000 }, (error, stdout, stderr) => {
      if (!error) resolve(stdout.trim())
      else if (stderr.includes('(-128)')) resolve(null)
      else reject(new AsanaError('The macOS token prompt could not be opened or timed out.'))
    })
  })
}
