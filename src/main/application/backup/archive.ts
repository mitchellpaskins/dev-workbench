import { createHash, randomUUID } from 'node:crypto'
import { type FileHandle, lstat, mkdir, mkdtemp, open, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { githubRepos } from '../../../shared/github'
import { projectResource } from '../../../shared/projects'
import { openWorkItems, verifyWorkspaceBackup } from '../../database/work-items'
import { githubSettingsFile } from '../../integrations/github/service'
import { managedAttachmentName, maxAttachment } from '../project-actions'

const magic = Buffer.from('WORKBENCH-BACKUP\n')
const databaseName = 'workbench.sqlite'
const maxDatabase = 128 * 1024 * 1024
const maxArchive = 2 * 1024 * 1024 * 1024
const maxManifest = 1024 * 1024
const maxEntries = 4096
const uuidPart = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const attachmentKey = new RegExp('^project-files/' + uuidPart + '/' + uuidPart + '(?:\\.[a-z0-9]{1,15})?$', 'i')
const name = z.string().refine((value) => value === databaseName || attachmentKey.test(value))
const manifest = z.strictObject({
  product: z.literal('workbench'), version: z.literal(1), createdAt: z.iso.datetime(), repos: githubRepos,
  entries: z.array(z.strictObject({
    name, size: z.number().int().min(0).max(maxDatabase), sha256: z.string().regex(/^[0-9a-f]{64}$/)
  })).min(1).max(maxEntries)
})
type Manifest = z.infer<typeof manifest>

export class BackupError extends Error {}

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const limitFor = (name: string) => name === databaseName ? maxDatabase : maxAttachment

async function exact(file: FileHandle, size: number, offset: number) {
  const content = Buffer.allocUnsafe(size)
  let read = 0
  while (read < size) {
    const { bytesRead } = await file.read(content, read, size - read, offset + read)
    if (!bytesRead) throw new BackupError('The backup or a project file ended unexpectedly.')
    read += bytesRead
  }
  return content
}

async function scopedFile(root: string, key: string) {
  const path = join(root, ...key.split('/'))
  const info = await lstat(path)
  if (!info.isFile() || info.size > limitFor(key) || await realpath(path) !== path) {
    throw new BackupError('A workspace file is unavailable or exceeds the backup size limit.')
  }
  const handle = await open(path, 'r')
  try {
    const current = await handle.stat()
    if (current.size !== info.size || current.dev !== info.dev || current.ino !== info.ino) {
      throw new BackupError('A workspace file changed during backup. Try again.')
    }
    return await exact(handle, current.size, 0)
  } finally {
    await handle.close()
  }
}

function attachmentFiles(path: string) {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const query = db.prepare('SELECT id, project_id, document FROM project_resources ORDER BY id')
    const files: string[] = []
    for (const row of query.iterate()) {
      const resource = projectResource.parse(JSON.parse(String(row.document)))
      const projectId = z.uuid().parse(row.project_id)
      if (row.id !== resource.id) throw new BackupError('A project resource has an invalid identity.')
      if (resource.kind === 'attachment') {
        files.push(name.parse('project-files/' + projectId + '/' + managedAttachmentName(resource)))
      }
      if (files.length >= maxEntries) throw new BackupError('There are too many project attachments for one backup.')
    }
    return files
  } finally {
    db.close()
  }
}

export async function exportWorkspace(root: string, output: string, snapshot: (path: string) => Promise<unknown>) {
  if (!output.toLowerCase().endsWith('.workbench-backup')) {
    throw new BackupError('Save the workspace with the .workbench-backup extension.')
  }
  const temp = await mkdtemp(join(root, '.backup-snapshot-'))
  const pending = output + '.' + randomUUID() + '.tmp'
  try {
    const dbPath = join(temp, databaseName)
    await snapshot(dbPath)
    const files = [databaseName, ...attachmentFiles(dbPath)]
    const { repos } = await githubSettingsFile(join(root, 'github-activity.json')).read()
    const saved: Manifest = { product: 'workbench', version: 1, createdAt: new Date().toISOString(), repos, entries: [] }
    const file = await open(pending, 'wx', 0o600)
    try {
      await file.writeFile(magic)
      let length = magic.length
      for (const key of files) {
        const content = await scopedFile(key === databaseName ? temp : root, key)
        length += content.length
        if (length > maxArchive - maxManifest - 4) throw new BackupError('The workspace exceeds the backup size limit.')
        await file.writeFile(content)
        saved.entries.push({ name: key, size: content.length, sha256: hash(content) })
      }
      const metadata = Buffer.from(JSON.stringify(saved))
      if (metadata.length > maxManifest) throw new BackupError('The workspace exceeds the backup size limit.')
      const footer = Buffer.alloc(4)
      footer.writeUInt32BE(metadata.length)
      await file.writeFile(metadata)
      await file.writeFile(footer)
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(pending, output)
  } finally {
    await Promise.allSettled([rm(temp, { force: true, recursive: true }), rm(pending, { force: true })])
  }
}

export async function restoreWorkspace(input: string, root: string) {
  const file = await open(input, 'r')
  try {
    const { size } = await file.stat()
    if (size < magic.length + 5 || size > maxArchive || !(await exact(file, magic.length, 0)).equals(magic)) {
      throw new BackupError('Choose a valid Workbench backup file within the 2 GB size limit.')
    }
    const length = (await exact(file, 4, size - 4)).readUInt32BE()
    const footerOffset = size - 4 - length
    if (!length || length > maxManifest || footerOffset < magic.length) throw new BackupError('The backup index is damaged.')
    const decoded = manifest.safeParse(JSON.parse((await exact(file, length, footerOffset)).toString('utf8')))
    if (!decoded.success) throw new BackupError('This backup format is damaged or unsupported by this version of Workbench.')

    const { entries, createdAt, repos } = decoded.data
    if (entries[0].name !== databaseName || new Set(entries.map(({ name }) => name.toLowerCase())).size !== entries.length) {
      throw new BackupError('The backup contains duplicate or missing workspace files.')
    }
    let offset = magic.length
    for (const entry of entries) {
      if (entry.size > limitFor(entry.name) || offset + entry.size > footerOffset) throw new BackupError('The backup index is damaged.')
      offset += entry.size
    }
    if (offset !== footerOffset) throw new BackupError('The backup contains unexpected data.')

    const database = join(root, databaseName)
    const expected = new Set<string>()
    offset = magic.length
    for (const entry of entries) {
      if (entry.name !== databaseName && !expected.delete(entry.name)) throw new BackupError('The backup contains an unexpected project file.')
      const content = await exact(file, entry.size, offset)
      if (hash(content) !== entry.sha256) throw new BackupError('The backup failed its file integrity check.')
      offset += entry.size
      const destination = join(root, ...entry.name.split('/'))
      await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
      await writeFile(destination, content, { flag: 'wx', mode: 0o600, flush: true })
      if (entry.name === databaseName) {
        verifyWorkspaceBackup(database)
        for (const key of attachmentFiles(database)) expected.add(key)
      }
    }
    if (expected.size) throw new BackupError('The backup is missing one or more project files.')

    const store = openWorkItems(database)
    try {
      const items = store.list().length
      const projects = store.projects.list()
      for (const project of projects) store.projects.details(project.id)
      store.prompts.list()
      store.readPreferences()
      await githubSettingsFile(join(root, 'github-activity.json')).save({ enabled: false, repos })
      return { createdAt, items, projects: projects.length, attachments: entries.length - 1 }
    } finally {
      store.close()
    }
  } finally {
    await file.close()
  }
}
