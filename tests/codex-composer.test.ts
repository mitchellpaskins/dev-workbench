import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { resolveImages, stageImages, workspaceFiles } from '../src/main/integrations/codex/composer'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64')

it('resolves only staged image tokens and rejects an image changed after selection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-composer-'))
  try {
    const path = join(root, 'original.png')
    await writeFile(path, png)
    const staged = await stageImages([path, path], [])
    expect(staged).toHaveLength(1)
    const image = staged![0]
    const images = new Map([[image.id, image]])
    expect(await resolveImages([image.id], new Map())).toBeNull()
    expect(await resolveImages([image.id, image.id], images)).toEqual([image])
    await writeFile(path, Buffer.concat([png, Buffer.from([0])]))
    expect(await resolveImages([image.id], images)).toBeNull()
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

it('resolves workspace references without accepting a symlink or a sibling path outside it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-composer-path-'))
  try {
    const workspace = join(root, 'repo')
    await mkdir(workspace)
    const nested = join(workspace, 'example.ts')
    const outside = join(root, 'separate.ts')
    const link = join(workspace, 'redirect.ts')
    await Promise.all([writeFile(nested, ''), writeFile(outside, '')])
    await symlink(outside, link)
    expect(await workspaceFiles(workspace, [nested, nested])).toEqual(['example.ts'])
    expect(await workspaceFiles(workspace, [link])).toBeNull()
    expect(await workspaceFiles(workspace, [outside])).toBeNull()
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})
