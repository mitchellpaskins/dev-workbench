import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { WorkspaceReference } from '../../../shared/transcript-links.ts'

const byteLimit = 2 * 1024 * 1024
const excerptRadius = 35

export async function readWorkspacePreview(cwd: string, reference: WorkspaceReference) {
  try {
    const root = await realpath(cwd)
    const canonical = await realpath(resolve(cwd, reference.path))
    const path = relative(root, canonical)
    if (!path || isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) return { status: 'outside-workspace' } as const

    const file = await open(canonical, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
    try {
      const info = await file.stat()
      if (!info.isFile()) return { status: 'preview-unavailable' } as const
      if (info.size > byteLimit) return { status: 'preview-too-large' } as const
      const bytes = Buffer.alloc(info.size + 1)
      let length = 0
      while (length < bytes.length) {
        const { bytesRead } = await file.read(bytes, length, bytes.length - length, length)
        if (!bytesRead) break
        length += bytesRead
      }
      if (length > info.size) return { status: 'preview-unavailable' } as const
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length))
      if (text.includes('\0')) return { status: 'preview-unavailable' } as const
      const lines = text.split(/\r\n|\n|\r/u)
      if (lines.length > 1 && lines.at(-1) === '') lines.pop()
      const line = Math.min(reference.line ?? 1, lines.length)
      const startLine = Math.max(1, line - excerptRadius)
      return { status: 'file-preview', preview: {
        path, line, startLine, totalLines: lines.length, lines: lines.slice(startLine - 1, line + excerptRadius)
      } } as const
    } finally {
      await file.close()
    }
  } catch {
    return { status: 'preview-unavailable' } as const
  }
}
