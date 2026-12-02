import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { formatReviewFeedback, listReviewFiles, readReviewPatch } from '../src/main/integrations/codex/git-review'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

it('keeps staged, working and untracked changes scoped to the chat workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-review-'))
  try {
    const cwd = join(root, 'app')
    await mkdir(cwd)
    git(root, 'init', '-q')
    await Promise.all([
      writeFile(join(cwd, 'sample.txt'), 'first\nold line\nlast\n'),
      writeFile(join(cwd, 'removed.txt'), 'file being removed\n'),
      writeFile(join(root, 'outside.txt'), 'outside workspace\n')
    ])
    git(root, 'add', '.')
    git(root, '-c', 'user.name=Workbench Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial fixture')
    await writeFile(join(cwd, 'sample.txt'), 'first\nstaged line\nlast\n')
    git(root, 'add', 'app/sample.txt')
    const index = await readFile(join(root, '.git', 'index'))
    await Promise.all([
      writeFile(join(cwd, 'sample.txt'), 'first\nworking line\nlast\n'),
      writeFile(join(cwd, 'new [file].ts'), 'new content\n'),
      writeFile(join(cwd, 'blob.dat'), Buffer.from([0, 1, 2, 3])),
      writeFile(join(root, 'outside.txt'), 'edited outside workspace\n'),
      rm(join(cwd, 'removed.txt'))
    ])
    const result = await listReviewFiles(cwd)
    expect(result.status).toBe('review-files')
    if (result.status !== 'review-files') throw new Error('No Git changes')
    expect(result.files).toEqual(expect.arrayContaining([
      { path: 'sample.txt', source: 'staged', change: 'modified', openWorkingLines: false },
      { path: 'sample.txt', source: 'working', change: 'modified', openWorkingLines: true },
      { path: 'removed.txt', source: 'working', change: 'deleted', openWorkingLines: false },
      { path: 'new [file].ts', source: 'untracked', change: 'added', openWorkingLines: true }
    ]))
    expect(result.files.some(({ path }) => path.includes('outside'))).toBe(false)
    const working = await readReviewPatch(cwd, { path: 'sample.txt', source: 'working' })
    expect(working.status).toBe('review-patch')
    if (working.status !== 'review-patch') throw new Error('No diff')
    const rows = working.patch.hunks[0].lines
    expect(rows.find(({ kind }) => kind === 'removed')).toMatchObject({ oldLine: 2, text: 'staged line' })
    expect(rows.find(({ kind }) => kind === 'added')).toMatchObject({ newLine: 2, text: 'working line' })
    const feedback = {
      file: { path: 'sample.txt', source: 'working' as const }, fingerprint: working.patch.fingerprint,
      lines: rows.filter(({ kind }) => kind === 'added' || kind === 'removed').map(({ id }) => id),
      comment: 'Check both versions.', delivery: 'draft' as const
    }
    expect(formatReviewFeedback(working.patch, feedback)).toContain('Selected: old line 2, new line 2')
    expect(formatReviewFeedback(working.patch, feedback)).toContain('-staged line\n+working line')
    expect(formatReviewFeedback(working.patch, { ...feedback, lines: [9999] })).toBeNull()
    const added = await readReviewPatch(cwd, { path: 'new [file].ts', source: 'untracked' })
    expect(added).toMatchObject({ status: 'review-patch', patch: { hunks: [{ lines: [{ kind: 'added', newLine: 1, text: 'new content' }] }] } })
    expect(await readReviewPatch(cwd, { path: 'blob.dat', source: 'untracked' }))
      .toMatchObject({ status: 'review-patch', patch: { hunks: [], notice: expect.any(String) } })
    expect(await readReviewPatch(cwd, { path: '../outside.txt', source: 'working' })).toEqual({ status: 'review-stale' })
    await writeFile(join(cwd, 'sample.txt'), 'first\nchanged after review\nlast\n')
    const newer = await readReviewPatch(cwd, { path: 'sample.txt', source: 'working' })
    expect(newer).toMatchObject({ status: 'review-patch' })
    if (newer.status === 'review-patch') expect(newer.patch.fingerprint).not.toBe(working.patch.fingerprint)
    expect(await readFile(join(root, '.git', 'index'))).toEqual(index)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

it('reads a Git diff without invoking configured repository filters', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'workbench-review-filters-'))
  try {
    git(cwd, 'init', '-q')
    await Promise.all([writeFile(join(cwd, 'file.txt'), 'before\n'), writeFile(join(cwd, '.gitattributes'), '*.txt filter=fixture\n')])
    git(cwd, 'add', '.')
    git(cwd, '-c', 'user.name=Workbench Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Initial fixture')
    git(cwd, 'config', 'filter.fixture.clean', 'touch filter-ran && cat')
    git(cwd, 'config', 'filter.fixture.required', 'true')
    await writeFile(join(cwd, 'file.txt'), 'after\n')
    expect(await readReviewPatch(cwd, { path: 'file.txt', source: 'working' })).toMatchObject({ status: 'review-patch' })
    await expect(access(join(cwd, 'filter-ran'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(cwd, { force: true, recursive: true })
  }
})
