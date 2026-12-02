import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createChatWorktree, inspectCheckout, removeChatWorktree } from '../src/main/integrations/codex/worktrees'

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}
function commit(cwd: string, summary: string) {
  git(cwd, '-c', 'user.name=Workbench Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qam', summary)
}

it('creates two independent worktrees from a selected branch while retaining changes in the original checkout', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'workbench-test-worktrees-'))
  try {
    const repo = join(temporary, 'repo')
    const home = join(temporary, 'trees')
    const nested = join(repo, 'app')
    await mkdir(nested, { recursive: true })
    git(repo, 'init', '-q', '-b', 'main')
    await writeFile(join(nested, 'file.txt'), 'base contents\n')
    await writeFile(join(repo, '.gitignore'), 'local.cache\n')
    git(repo, 'add', '.')
    commit(repo, 'Initial fixture')
    git(repo, 'branch', 'feature')
    const main = git(repo, 'rev-parse', 'HEAD')
    await writeFile(join(nested, 'file.txt'), 'current branch commit\n')
    commit(repo, 'Advance main')
    await writeFile(join(nested, 'file.txt'), 'unsaved in main\n')

    const options = await inspectCheckout(nested)
    expect(options?.currentRef).toBe('refs/heads/main')
    const feature = options?.branches.find(({ ref }) => ref === 'refs/heads/feature')
    expect(feature?.commit).toBe(main)
    if (!feature) throw new Error('Missing fixture branch')
    const base = { ref: feature.ref, commit: feature.commit }
    const [first, second] = await Promise.all([
      createChatWorktree(nested, home, base), createChatWorktree(nested, home, base)
    ])
    expect(first.status).toBe('worktree-created')
    expect(second.status).toBe('worktree-created')
    if (first.status !== 'worktree-created' || second.status !== 'worktree-created') return
    const a = first.worktree
    const b = second.worktree
    expect(a.branch).not.toBe(b.branch)
    expect(a.cwd).toBe(join(a.path, 'app'))
    expect(git(a.cwd, 'rev-parse', 'HEAD')).toBe(main)
    expect(git(b.cwd, 'rev-parse', 'HEAD')).toBe(main)
    await writeFile(join(a.cwd, 'file.txt'), 'first chat\n')
    expect(await readFile(join(b.cwd, 'file.txt'), 'utf8')).toBe('base contents\n')
    expect(await readFile(join(nested, 'file.txt'), 'utf8')).toBe('unsaved in main\n')
    expect(await removeChatWorktree(home, a)).toBe('worktree-dirty')
    await writeFile(join(b.path, 'local.cache'), 'ignored by Git\n')
    expect(await removeChatWorktree(home, b)).toBe('worktree-dirty')

    commit(a.path, 'Keep the chat commit')
    const saved = git(a.path, 'rev-parse', 'HEAD')
    expect(await removeChatWorktree(home, a)).toBe('ok')
    await expect(access(a.path)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(git(repo, 'rev-parse', 'refs/heads/' + a.branch)).toBe(saved)
    git(repo, 'branch', '-f', 'feature', 'main')
    expect(await createChatWorktree(nested, home, base)).toEqual({ status: 'worktree-stale' })
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
})
