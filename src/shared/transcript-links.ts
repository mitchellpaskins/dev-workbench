import { z } from 'zod'

export const workspaceReference = z.strictObject({
  path: z.string().min(1).max(4096).refine((path) =>
    [...path].every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)),
  line: z.int().positive().optional()
})
export type WorkspaceReference = z.infer<typeof workspaceReference>

export function webLink(value: string): string | null {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      ? url.href : null
  } catch {
    return null
  }
}

export function fileReference(value: string, kind: 'link' | 'code'): WorkspaceReference | null {
  let target = value.trim()
  if (!target || target.startsWith('#') || target.startsWith('//')) return null
  if (target.startsWith('file:')) {
    try {
      const url = new URL(target)
      if (url.host || url.search) return null
      target = url.pathname + url.hash
      if (/^\/[a-z]:\//i.test(target)) target = target.slice(1)
    } catch {
      return null
    }
  }
  try { target = decodeURIComponent(target) } catch { /* A file name may contain a literal percent sign. */ }
  if (target.startsWith('//') || target.startsWith('\\\\')) return null
  const anchor = target.match(/#L(\d+)(?:C\d+)?(?:-L\d+(?:C\d+)?)?$/i)
  const address = anchor ?? target.match(/:(\d+)(?::\d+)?$/)
  const path = address ? target.slice(0, address.index) : target
  const windows = /^[a-z]:[/\\]/i.test(path)
  if ((!windows && /^[a-z][\w+.-]*:/i.test(path)) || /[?<>|*"]/u.test(path) || path.includes('#')) return null
  if (kind === 'code') {
    const pathLike = /[/\\]/u.test(path) || /(?:^\.[\w-]+$|\.[a-z\d]{1,16}$)/iu.test(path) ||
      (address && /[\p{L}_]/u.test(path))
    if (!pathLike || /[=(){};]/u.test(path)) return null
  }
  const parsed = workspaceReference.safeParse({ path, line: address ? Number(address[1]) : undefined })
  return parsed.success ? parsed.data : null
}
