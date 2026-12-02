import { randomUUID } from 'node:crypto'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { checkoutBase, type ChatWorktree, type CheckoutBase, type CheckoutOptions } from '../../../shared/codex-worktree.ts'
import { disableGitFilters, git, gitContext } from './git-process.ts'

async function inspect(cwd: string) {
  if (!isAbsolute(cwd)) return null
  const path = await realpath(cwd)
  const context = gitContext(path)
  context.env.GIT_NO_LAZY_FETCH = '1'
  if ((await git(context, ['rev-parse', '--is-inside-work-tree'])).trim() !== 'true') return null
  const repository = await realpath((await git(context, ['rev-parse', '--show-toplevel'])).replace(/\n$/u, ''))
  const refs = await git(context, [
    'for-each-ref', '--sort=refname', '--format=%(refname)%00%(objectname)%00%(symref)', 'refs/heads', 'refs/remotes'
  ])
  const branches: CheckoutOptions['branches'] = []
  for (const entry of refs.split('\n')) {
    const [ref, commit, symbolic] = entry.split('\0')
    if (!ref || symbolic) continue
    const base = checkoutBase.safeParse({ ref, commit })
    if (base.success) branches.push({ ...base.data, label: ref.replace(/^refs\/(?:heads|remotes)\//u, '') })
  }
  const tracked = (await git(context, ['symbolic-ref', '--quiet', 'HEAD']).catch(() => '')).trim()
  const head = checkoutBase.safeParse({ ref: 'HEAD', commit: (await git(context, ['rev-parse', '--verify', 'HEAD']).catch(() => '')).trim() })
  const currentRef = branches.some(({ ref }) => ref === tracked) ? tracked : head.success ? 'HEAD' : null
  if (currentRef === 'HEAD' && head.success) branches.unshift({ ...head.data, label: 'Current detached HEAD' })
  return { context, path, repository, currentRef, branches }
}

export async function inspectCheckout(cwd: string): Promise<CheckoutOptions | null> {
  try {
    const repo = await inspect(cwd)
    return repo ? { cwd: repo.path, branches: repo.branches, currentRef: repo.currentRef } : null
  } catch {
    return null
  }
}

export async function createChatWorktree(cwd: string, home: string, base: CheckoutBase) {
  let path: string | undefined
  try {
    const repo = await inspect(cwd)
    if (!repo) return { status: 'worktree-unavailable' } as const
    if (!repo.branches.some(({ ref, commit }) => ref === base.ref && commit === base.commit)) return { status: 'worktree-stale' } as const
    const verified = (await git(repo.context, ['rev-parse', '--verify', base.ref + '^{commit}'])).trim()
    if (verified !== base.commit) return { status: 'worktree-stale' } as const
    const directory = relative(repo.repository, repo.path)
    if (directory && !(await git(repo.context, ['cat-file', '-t', base.commit + ':' + directory]).catch(() => '')).startsWith('tree')) {
      return { status: 'worktree-subdirectory-missing' } as const
    }
    await mkdir(home, { recursive: true })
    const token = randomUUID()
    const branch = 'workbench/' + token
    path = join(await realpath(home), token)
    await disableGitFilters(repo.context)
    await git(repo.context, ['worktree', 'add', '-b', branch, '--', path, base.commit], false, 30_000)
    const workingDirectory = join(path, directory)
    if (!(await stat(workingDirectory)).isDirectory()) return { status: 'worktree-retained', path } as const
    return {
      status: 'worktree-created',
      worktree: { repository: repo.repository, path, cwd: workingDirectory, branch,
        base: { ref: base.ref, commit: base.commit }, removed: false }
    } as const
  } catch {
    return path && await stat(path).then(() => true, () => false)
      ? { status: 'worktree-retained', path } as const : { status: 'worktree-unavailable' } as const
  }
}

export async function removeChatWorktree(home: string, worktree: ChatWorktree) {
  try {
    const managedRoot = await realpath(home)
    const path = await realpath(worktree.path)
    if (dirname(path) !== managedRoot || path !== worktree.path) {
      return 'worktree-unavailable'
    }
    const repo = gitContext(worktree.repository)
    const registered = await git(repo, ['worktree', 'list', '--porcelain', '-z'])
    if (!registered.split('\0').includes('worktree ' + path)) return 'worktree-unavailable'
    const context = gitContext(path)
    const [origin, linked] = await Promise.all([repo, context].map((checkout) =>
      git(checkout, ['rev-parse', '--path-format=absolute', '--git-common-dir'])))
    if (await realpath(origin.replace(/\n$/u, '')) !== await realpath(linked.replace(/\n$/u, ''))) return 'worktree-unavailable'
    if (!(await git(context, ['symbolic-ref', '--quiet', 'HEAD']).catch(() => '')).trim()) return 'worktree-detached'
    await disableGitFilters(context)
    const status = await git(context, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored', '--ignore-submodules=none'])
    if (status) return 'worktree-dirty'
    await git(repo, ['worktree', 'remove', '--', path])
    return 'ok'
  } catch {
    return 'worktree-unavailable'
  }
}
