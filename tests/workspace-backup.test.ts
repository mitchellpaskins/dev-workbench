import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { exportWorkspace, restoreWorkspace } from '../src/main/application/backup/archive'
import { workspaceBackupActions } from '../src/main/application/backup/actions'
import { workspaceLocation } from '../src/main/application/backup/location'
import { openWorkItems } from '../src/main/database/work-items'
import { demoWorkItems } from '../src/main/integrations/demo'
import { githubSettingsFile } from '../src/main/integrations/github/service'
import { defaultProjectLayout } from '../src/shared/projects'

it('backs up the live workspace and restores a portable generation with a switch back', async () => {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'wb-backup-'))
  try {
    const source = await workspaceLocation(join(home, 'source'))
    const target = await workspaceLocation(join(home, 'target'))
    const db = openWorkItems(join(source.root, 'workbench.sqlite'))
    const old = openWorkItems(join(target.root, 'workbench.sqlite'))
    old.save(demoWorkItems[0])
    old.close()
    const file = join(home, 'workspace.workbench-backup')
    const item = demoWorkItems[1]
    const owner = { kind: 'work-item', scope: 'local', id: item.id } as const
    const attachmentId = randomUUID()
    let projectId = ''
    try {
      db.save(item)
      db.checklist({ action: 'add', owner, text: 'Verify portable checklist' })
      db.updatePreferences({ theme: 'dark', missionOpen: true })
      db.prompts.save({
        name: 'Backup fixture prompt', description: '', body: 'Verify the restored workspace.', category: 'Fixtures',
        favorite: false, roles: [], preview: true, submission: 'draft'
      })
      const result = db.projects.save({ name: 'Backup fixture project', description: '', tags: [], pinned: true, layout: defaultProjectLayout })
      if (result.status !== 'saved') throw new Error('Project fixture failed')
      projectId = result.project.id
      db.projects.workItem(projectId, item.id, true)
      db.projects.saveNote(projectId, { kind: 'note', title: 'Portable note', body: 'Fixture note body' })
      db.projects.addResource(projectId, { id: attachmentId, kind: 'attachment', label: 'Proof.txt' })
      const parent = join(source.root, 'project-files', projectId)
      await mkdir(parent, { recursive: true })
      await writeFile(join(parent, attachmentId + '.txt'), 'portable attachment')
      await writeFile(join(parent, 'unlinked.txt'), 'orphan file marker')
      await writeFile(join(source.root, 'google-inbox-token.bin'), 'credential-file-fixture')
      await githubSettingsFile(join(source.root, 'github-activity.json')).save({ enabled: true, repos: ['example/workbench'] })
      await exportWorkspace(source.root, file, db.backupTo)
    } finally { db.close() }

    const bytes = await readFile(file)
    expect(bytes.includes(Buffer.from('credential-file-fixture'))).toBe(false)
    expect(bytes.includes(Buffer.from('orphan file marker'))).toBe(false)
    const stage = await target.create()
    expect(await restoreWorkspace(file, stage.root)).toMatchObject({ items: 1, projects: 1, attachments: 1 })
    expect((await workspaceLocation(target.profile)).root).toBe(target.root)
    await stage.activate()
    const reopenedLocation = await workspaceLocation(target.profile)
    const reopened = openWorkItems(join(reopenedLocation.root, 'workbench.sqlite'))
    try {
      expect(reopened.find(item.id)).toEqual(item)
      expect(reopened.checklist({ action: 'list', owner }).items).toMatchObject([{ text: 'Verify portable checklist' }])
      expect(reopened.readPreferences()).toMatchObject({ theme: 'dark', missionOpen: true })
      expect(reopened.prompts.list()).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Backup fixture prompt' })]))
      expect(reopened.projects.list()).toMatchObject([{ id: projectId, workItemIds: [item.id] }])
      expect(reopened.projects.details(projectId)).toMatchObject({ contents: { notes: [{ title: 'Portable note' }],
        resources: [{ id: attachmentId }] } })
      expect(await readFile(join(reopenedLocation.root, 'project-files', projectId, attachmentId + '.txt'), 'utf8')).toBe('portable attachment')
      expect(await githubSettingsFile(join(reopenedLocation.root, 'github-activity.json')).read()).toEqual({
        enabled: false, repos: ['example/workbench']
      })
    } finally { reopened.close() }

    expect(await reopenedLocation.switchPrevious()).toBe(true)
    const previous = openWorkItems(join((await workspaceLocation(target.profile)).root, 'workbench.sqlite'))
    try { expect(previous.list()).toEqual([demoWorkItems[0]]) } finally { previous.close() }
  } finally {
    await rm(home, { force: true, recursive: true })
  }
})

it('rejects a corrupted archive, cleans the rejected staging folder and keeps the current workspace', async () => {
  const home = await mkdtemp(join(await realpath(tmpdir()), 'wb-backup-corrupt-'))
  try {
    const location = await workspaceLocation(home)
    const db = openWorkItems(join(home, 'workbench.sqlite'))
    let restarted = false
    let confirmed = false
    const file = join(home, 'corrupt.workbench-backup')
    try { await exportWorkspace(home, file, db.backupTo) } finally { db.close() }
    const bytes = await readFile(file)
    bytes[32] ^= 1
    await writeFile(file, bytes)
    const command = workspaceBackupActions({
      location, snapshot: async () => {}, pickFile: async () => file, saveFile: async () => null,
      confirm: async () => { confirmed = true; return true }, restart: () => { restarted = true }
    })
    expect(await command('restore')).toMatchObject({ status: 'error', message: expect.stringContaining('integrity'), canSwitch: false })
    expect(confirmed).toBe(false)
    expect(restarted).toBe(false)
    expect((await workspaceLocation(home)).root).toBe(home)
    expect(await readdir(join(home, 'workspace-generations'))).toEqual([])
  } finally {
    await rm(home, { force: true, recursive: true })
  }
})
