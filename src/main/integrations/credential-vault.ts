import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { safeStorage } from 'electron'
import type { z } from 'zod'

export function credentialVault<T>(path: string, schema: z.ZodType<T>, unavailable: () => Error, unreadable: () => Error) {
  function available() {
    return safeStorage.isEncryptionAvailable() && (
      process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())
    )
  }

  return {
    available,
    async read(): Promise<T | null> {
      let bytes: Buffer
      try {
        bytes = await readFile(path)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw unreadable()
      }
      if (!available()) throw unavailable()
      try {
        const { result } = await safeStorage.decryptStringAsync(bytes)
        return schema.parse(JSON.parse(result))
      } catch {
        throw unreadable()
      }
    },
    async save(value: T) {
      if (!available()) throw unavailable()
      const file = path + '.' + randomUUID() + '.tmp'
      try {
        const bytes = await safeStorage.encryptStringAsync(JSON.stringify(schema.parse(value)))
        await writeFile(file, bytes, { mode: 0o600, flag: 'wx' })
        await rename(file, path)
      } finally {
        await rm(file, { force: true })
      }
    },
    remove: () => rm(path, { force: true })
  }
}
