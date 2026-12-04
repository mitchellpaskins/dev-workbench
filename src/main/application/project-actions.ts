import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, realpath, rm, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import type { ProjectReply, ProjectRequest, ProjectResource } from '../../shared/projects'
import { webLink } from '../../shared/transcript-links'
import type { ProjectStore } from '../database/projects'

type PickKind = Extract<ProjectRequest, { action: 'pick-resource' }>['kind']
export const maxAttachment = 50 * 1024 * 1024

export function managedAttachmentName(resource: Extract<ProjectResource, { kind: 'attachment' }>) {
  const extension = extname(resource.label)
  return resource.id + (/^\.[a-z0-9]{1,15}$/i.test(extension) ? extension : '')
}

export function projectActions(store: ProjectStore, dependencies: {
  root?: string
  pick: (kind: PickKind) => Promise<string | null>
  isRepository: (path: string) => Promise<boolean>
  reveal: (path: string) => void
  openWeb: (url: string) => Promise<void>
}) {
  async function pick(projectId: string, kind: PickKind): Promise<ProjectReply> {
    if (!dependencies.root) return { status: 'unavailable' }
    const source = await dependencies.pick(kind)
    if (!source) return { status: 'cancelled' }
    let copied: string | undefined
    let added = false
    try {
      const path = await realpath(source)
      const info = await stat(path)
      const folder = kind === 'folder' || kind === 'repository'
      if (folder ? !info.isDirectory() : !info.isFile()) return { status: 'file-error' }
      if (kind === 'repository' && !await dependencies.isRepository(path)) return { status: 'file-error' }
      const id = randomUUID()
      const label = (basename(path) || path).slice(0, 240)
      if (kind !== 'attachment') return store.addResource(projectId, { id, kind, path, label })
      if (info.size > maxAttachment) return { status: 'file-too-large' }
      const value = { id, kind, label } as const
      const parent = join(dependencies.root, projectId)
      await mkdir(parent, { recursive: true, mode: 0o700 })
      const target = join(dependencies.root, projectId, managedAttachmentName(value))
      await copyFile(path, target, constants.COPYFILE_EXCL)
      copied = target
      if ((await stat(target)).size > maxAttachment) return { status: 'file-too-large' }
      const result = store.addResource(projectId, value)
      added = result.status === 'ok'
      return result
    } catch {
      return { status: 'file-error' }
    } finally {
      if (copied && !added) await rm(copied, { force: true }).catch(() => {})
    }
  }

  async function open(projectId: string, resourceId: string): Promise<ProjectReply> {
    const resource = store.getResource(projectId, resourceId)
    if (!resource) return { status: 'unavailable' }
    try {
      if (resource.kind === 'web') {
        const url = webLink(resource.url)
        if (!url) return { status: 'unavailable' }
        await dependencies.openWeb(url)
      } else {
        const stored = resource.kind === 'attachment' ? dependencies.root && join(dependencies.root, projectId, managedAttachmentName(resource)) : resource.path
        if (!stored || !isAbsolute(stored)) return { status: 'unavailable' }
        const path = await realpath(stored)
        if (resource.kind === 'attachment' && path !== stored) return { status: 'unavailable' }
        dependencies.reveal(path)
      }
      return { status: 'ok' }
    } catch {
      return { status: 'file-error' }
    }
  }

  return async (request: ProjectRequest): Promise<ProjectReply> => {
    switch (request.action) {
      case 'list': return { status: 'list', projects: store.list() }
      case 'details': return store.details(request.projectId)
      case 'save': return store.save(request.draft, request.previous)
      case 'archive': return store.archive(request.previous, request.archived)
      case 'work-item': return store.workItem(request.projectId, request.itemId, request.linked)
      case 'chat': return store.chat(request.projectId, request.chatId, request.linked)
      case 'save-note': return store.saveNote(request.projectId, request.draft, request.previous)
      case 'delete-note': return store.deleteNote(request.projectId, request.previous)
      case 'add-link': {
        const url = webLink(request.url)
        return url ? store.addResource(request.projectId, { id: randomUUID(), kind: 'web', label: request.label, url })
          : { status: 'unavailable' }
      }
      case 'pick-resource': return pick(request.projectId, request.kind)
      case 'open-resource': return open(request.projectId, request.resourceId)
      case 'remove-resource': {
        const value = store.removeResource(request.projectId, request.resourceId)
        if (!value) return { status: 'conflict' }
        if (value.kind === 'attachment' && dependencies.root) {
          await rm(join(dependencies.root, request.projectId, managedAttachmentName(value)), { force: true }).catch(() => {})
        }
        return { status: 'ok' }
      }
      case 'delete': {
        if (!store.delete(request.previous)) return { status: 'conflict' }
        if (dependencies.root) {
          await rm(join(dependencies.root, request.previous.id), { recursive: true, force: true }).catch(() => {})
        }
        return { status: 'ok' }
      }
    }
  }
}
