import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  reviewFileKey, reviewSourceLabels, type DiffLine, type ReviewFeedback, type ReviewFile, type ReviewFileKey, type ReviewPatch
} from '../../../shared/codex-review.ts'

import { disableGitFilters, errorCode, git, gitContext, type GitContext } from './git-process.ts'
const diffFlags = [
  '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '--no-indent-heuristic',
  '--output-indicator-new=+', '--output-indicator-old=-', '--output-indicator-context= ',
  '--unified=3', '--inter-hunk-context=0'
]
const maxFiles = 250
const maxRows = 1000
type ChangedFiles = { git: GitContext; files: ReviewFile[] }

async function readChanges(cwd: string): Promise<ChangedFiles | null> {
  const context = gitContext(cwd)
  const inside = await git(context, ['rev-parse', '--is-inside-work-tree']).catch((error: unknown) => {
    if (errorCode(error) === 128) return 'false'
    throw error
  })
  if (inside.trim() !== 'true') return null
  const prefix = (await git(context, ['rev-parse', '--show-prefix'])).replace(/\r?\n$/u, '')
  await disableGitFilters(context)
  const status = await git(context, [
    'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=dirty', '--', '.'
  ])
  const files: ReviewFile[] = []
  for (const record of status.split('\0')) {
    if (record.length < 4) continue
    const codes = record.slice(0, 2)
    const fullPath = record.slice(3)
    if (!fullPath.startsWith(prefix)) continue
    const path = fullPath.slice(prefix.length)
    if (!reviewFileKey.shape.path.safeParse(path).success || isAbsolute(path) || path.split('/').includes('..')) continue
    const code = (value: string): ReviewFile['change'] =>
      value === 'A' ? 'added' : value === 'D' ? 'deleted' : value === 'T' ? 'type-changed' : 'modified'
    if (codes === '??') {
      files.push({ path, source: 'untracked', change: 'added', openWorkingLines: true })
    } else if (codes.includes('U') || codes === 'AA' || codes === 'DD') {
      files.push({ path, source: 'conflict', change: 'conflicted', openWorkingLines: false })
    } else {
      if (codes[0] !== ' ') files.push({ path, source: 'staged', change: code(codes[0]), openWorkingLines: codes[1] === ' ' && codes[0] !== 'D' })
      if (codes[1] !== ' ') files.push({ path, source: 'working', change: code(codes[1]), openWorkingLines: codes[1] !== 'D' })
    }
  }
  return { git: context, files }
}

function reviewFailure(error: unknown) {
  return { status: errorCode(error) === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'review-too-large' : 'review-unavailable' } as const
}

export async function listReviewFiles(cwd: string) {
  try {
    const changes = await readChanges(cwd)
    if (!changes) return { status: 'review-not-git' } as const
    return { status: 'review-files', files: changes.files.slice(0, maxFiles), total: changes.files.length } as const
  } catch (error) {
    return reviewFailure(error)
  }
}

function parsePatch(file: ReviewFile, raw: string): ReviewPatch {
  const hunks: ReviewPatch['hunks'] = []
  let nextId = 0
  let oldLine = 0
  let newLine = 0
  let truncated = false
  for (const text of raw.split('\n')) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(text)
    if (header) {
      oldLine = Number(header[1])
      newLine = Number(header[2])
      hunks.push({ header: text, lines: [] })
      continue
    }
    const hunk = hunks.at(-1)
    if (!hunk || ![' ', '+', '-', '\\'].includes(text[0])) continue
    if (nextId === maxRows) {
      truncated = true
      break
    }
    const line: DiffLine = text[0] === '+' ? { id: nextId, kind: 'added', text: text.slice(1), newLine: newLine++ }
      : text[0] === '-' ? { id: nextId, kind: 'removed', text: text.slice(1), oldLine: oldLine++ }
      : text[0] === ' ' ? { id: nextId, kind: 'context', text: text.slice(1), oldLine: oldLine++, newLine: newLine++ }
      : { id: nextId, kind: 'note', text }
    hunk.lines.push(line)
    nextId++
  }
  const notice = truncated ? 'Showing the first 1,000 diff lines.'
    : file.source === 'conflict' ? 'This file has a merge conflict. A two-sided diff is unavailable.'
    : !hunks.length ? 'There are no text changes to display. This can be a binary or metadata-only change.' : null
  return {
    file, fingerprint: createHash('sha256').update(JSON.stringify(file)).update(raw).digest('hex'),
    hunks, notice
  }
}

export async function readReviewPatch(cwd: string, key: ReviewFileKey) {
  try {
    const changes = await readChanges(cwd)
    if (!changes) return { status: 'review-not-git' } as const
    const file = changes.files.find(({ path, source }) => path === key.path && source === key.source)
    if (!file) return { status: 'review-stale' } as const
    let raw = ''
    if (file.source === 'untracked') {
      const absolute = resolve(cwd, file.path)
      const parent = relative(await realpath(cwd), await realpath(resolve(absolute, '..')))
      if (isAbsolute(parent) || parent === '..' || parent.startsWith('..' + sep)) return { status: 'review-stale' } as const
      const info = await lstat(absolute)
      if (!info.isFile() && !info.isSymbolicLink()) return { status: 'review-unavailable' } as const
      raw = await git(changes.git, ['diff', ...diffFlags, '--no-index', '--', '/dev/null', file.path], true)
    } else if (file.source !== 'conflict') {
      raw = await git(changes.git, [
        'diff', ...diffFlags, '--relative', '--ignore-submodules=dirty',
        ...(file.source === 'staged' ? ['--cached'] : []), '--', file.path
      ])
    }
    return { status: 'review-patch', patch: parsePatch(file, raw) } as const
  } catch (error) {
    return reviewFailure(error)
  }
}

export function formatReviewFeedback(patch: ReviewPatch, input: ReviewFeedback): string | null {
  const selected = new Set(input.lines)
  const selectedLines: string[] = []
  const excerpts: string[] = []
  for (const hunk of patch.hunks) {
    const indices = new Set<number>()
    for (const [index, line] of hunk.lines.entries()) {
      if (!selected.delete(line.id)) continue
      if (line.kind !== 'added' && line.kind !== 'removed') return null
      const side = line.kind === 'added' ? 'new' : 'old'
      selectedLines.push(side + ' line ' + (line.newLine ?? line.oldLine))
      for (let context = Math.max(0, index - 2); context <= Math.min(hunk.lines.length - 1, index + 2); context++) indices.add(context)
    }
    if (!indices.size) continue
    const excerpt = [...indices].sort((a, b) => a - b).map((index, position, values) => {
      const row = hunk.lines[index]
      const gap = position > 0 && index !== values[position - 1] + 1 ? '\n…\n' : '\n'
      const sign = row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : row.kind === 'context' ? ' ' : ''
      return gap + sign + row.text
    }).join('')
    excerpts.push(hunk.header + excerpt)
  }
  if (selected.size || !selectedLines.length) return null
  const diff = excerpts.join('\n')
  if (diff.length > 16000) return null
  const fenceLength = Math.max(3, ...[...diff.matchAll(/`+/gu)].map(([match]) => match.length + 1))
  const fence = '`'.repeat(fenceLength)
  const message = [
    'Review feedback for ' + JSON.stringify(patch.file.path) + ' (' + reviewSourceLabels[patch.file.source] + ')',
    'Selected: ' + selectedLines.join(', '),
    input.comment,
    fence + 'diff\n' + diff + '\n' + fence
  ].join('\n\n')
  return message.length <= 16000 ? message : null
}
