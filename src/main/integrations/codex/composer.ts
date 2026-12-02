import { open, realpath, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, isAbsolute, relative, sep } from 'node:path'
import { z } from 'zod'
import { liveModel, maxLiveImages, type LiveImage, type LiveModel } from '../../../shared/codex-live.ts'
import type { AppServerConnection } from './app-server.ts'

export const imageExtensions = ['png', 'jpg', 'jpeg', 'webp']
const maxImageBytes = 20 * 1024 * 1024
const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

type ImageFile = { path: string; size: number; stamp: string }
export type StagedImage = LiveImage & ImageFile

async function inspectImage(path: string): Promise<ImageFile | null> {
  const canonical = await realpath(path)
  const file = await open(canonical, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxImageBytes || info.size < 12) return null
    const header = Buffer.alloc(12)
    const { bytesRead } = await file.read(header, 0, header.length, 0)
    if (bytesRead !== header.length) return null
    const supported = header.subarray(0, 8).equals(pngHeader) ||
      header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff ||
      header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP'
    return supported ? {
      path: canonical, size: info.size, stamp: [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('/')
    } : null
  } finally {
    await file.close()
  }
}

export async function stageImages(paths: string[], existing: StagedImage[]) {
  const unique = new Map(existing.map((image) => [image.path, image]))
  const newImages: StagedImage[] = []
  if (paths.length > maxLiveImages) return null
  for (const path of paths) {
    const file = await inspectImage(path).catch(() => null)
    if (!file) return null
    if (unique.has(file.path)) continue
    const image = { ...file, id: randomUUID(), name: basename(path) }
    unique.set(file.path, image)
    newImages.push(image)
  }
  const staged = [...unique.values()]
  if (staged.length > maxLiveImages || staged.reduce((size, image) => size + image.size, 0) > maxImageBytes) return null
  return newImages
}

export async function resolveImages(ids: string[] | undefined, staged: Map<string, StagedImage>) {
  const images = await Promise.all([...new Set(ids)].map(async (id) => {
    const image = staged.get(id)
    if (!image) return null
    const file = await inspectImage(image.path).catch(() => null)
    return file?.stamp === image.stamp && file.path === image.path ? image : null
  }))
  return images.every((image) => image !== null) ? images : null
}

export async function workspaceFiles(root: string, paths: string[]) {
  try {
    const directory = await realpath(root)
    const files = await Promise.all(paths.map(async (path) => {
      const canonical = await realpath(path)
      const file = relative(directory, canonical)
      if (!file || isAbsolute(file) || file === '..' || file.startsWith('..' + sep)) return null
      return (await stat(canonical)).isFile() ? file : null
    }))
    return files.every((file) => file !== null) ? [...new Set(files)] : null
  } catch {
    return null
  }
}

const wireModel = z.object({
  model: liveModel.shape.model,
  displayName: liveModel.shape.displayName,
  defaultReasoningEffort: liveModel.shape.defaultEffort.optional(),
  supportedReasoningEfforts: z.array(z.object({
    reasoningEffort: liveModel.shape.efforts.element.shape.value, description: z.string()
  })),
  inputModalities: z.array(z.string()).optional(),
  hidden: z.boolean().optional(),
  isDefault: z.boolean()
})
const modelPage = z.object({ data: z.array(z.unknown()), nextCursor: z.string().nullish() })

export async function listModels(server: AppServerConnection, modelProvider?: string) {
  const models = new Map<string, LiveModel>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  do {
    const page = modelPage.parse(await server.request('model/list', { limit: 50, includeHidden: false, cursor, modelProvider }))
    for (const raw of page.data) {
      const result = wireModel.safeParse(raw)
      if (!result.success || result.data.hidden) continue
      const model = result.data
      models.set(model.model, {
        model: model.model, displayName: model.displayName, isDefault: model.isDefault,
        defaultEffort: model.defaultReasoningEffort ?? null,
        efforts: model.supportedReasoningEfforts.map(({ reasoningEffort, description }) => ({ value: reasoningEffort, description })),
        supportsImages: model.inputModalities?.includes('image') ?? true
      })
    }
    cursor = page.nextCursor ?? undefined
    if (!cursor || cursors.has(cursor)) break
    cursors.add(cursor)
  } while (cursors.size < 20)
  return [...models.values()]
}
