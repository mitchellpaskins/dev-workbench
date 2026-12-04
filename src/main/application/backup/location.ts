import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

const pointer = z.strictObject({ active: z.uuid().nullable(), previous: z.uuid().nullable() })
type Pointer = z.infer<typeof pointer>

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

export async function workspaceLocation(profilePath: string) {
  await mkdir(profilePath, { recursive: true, mode: 0o700 })
  const profile = await realpath(profilePath)
  const generations = join(profile, 'workspace-generations')
  const marker = join(profile, 'workspace-generation.json')

  async function folder(id: string | null) {
    if (id === null) return profile
    const directory = join(generations, id)
    if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) {
      throw new Error('Invalid workspace generation')
    }
    return directory
  }

  let current: Pointer | undefined
  try {
    const info = await lstat(marker)
    if (!info.isFile() || info.size > 1024) throw new Error('Invalid workspace marker')
    current = pointer.parse(JSON.parse(await readFile(marker, 'utf8')))
    if (current.active === current.previous) throw new Error('Invalid workspace marker')
  } catch (error) {
    if (!missing(error)) throw error
  }

  async function choose(active: string | null, previous: string | null) {
    const path = await folder(active)
    if (!(await lstat(join(path, 'workbench.sqlite'))).isFile()) throw new Error('Workspace database unavailable')
    const temporary = marker + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temporary, JSON.stringify(pointer.parse({ active, previous })), { flag: 'wx', mode: 0o600, flush: true })
      await rename(temporary, marker)
      current = { active, previous }
    } finally {
      await rm(temporary, { force: true }).catch(() => {})
    }
  }

  return {
    profile,
    root: await folder(current?.active ?? null),
    canSwitch: () => Boolean(current),
    async create() {
      await mkdir(generations, { recursive: true, mode: 0o700 })
      if (await realpath(generations) !== generations) throw new Error('Invalid workspace generations directory')
      const id = randomUUID()
      const root = join(generations, id)
      await mkdir(root, { mode: 0o700 })
      return { root, activate: () => choose(id, current?.active ?? null) }
    },
    async switchPrevious() {
      if (!current) return false
      await choose(current.previous, current.active)
      return true
    }
  }
}
