import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
export type GitContext = { cwd: string; env: NodeJS.ProcessEnv }

export function gitContext(cwd: string): GitContext {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } as NodeJS.ProcessEnv
  for (const key of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG(_.*)?)$/u.test(key)) {
      delete env[key]
    }
  }
  return { cwd, env }
}

export function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error ? error.code : undefined
}

export function git(context: GitContext, args: string[], differencesExit = false, timeout = 8000) {
  return run('git', [
    '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', ...args
  ], {
    cwd: context.cwd, env: context.env, encoding: 'utf8', maxBuffer: 1024 * 1024, timeout, windowsHide: true
  }).then(({ stdout }) => stdout, (error: unknown) => {
    if (differencesExit && errorCode(error) === 1 && typeof (error as { stdout?: unknown }).stdout === 'string') {
      return (error as { stdout: string }).stdout
    }
    throw error
  })
}

export async function disableGitFilters(context: GitContext) {
  // Git can invoke a configured clean/process filter while inspecting the worktree.
  const filters = await git(context, [
    'config', '--null', '--name-only', '--get-regexp', '^filter[.].*[.](clean|smudge|process|required)$'
  ]).catch((error: unknown) => {
    if (errorCode(error) === 1) return ''
    throw error
  })
  const keys = [...new Set(filters.split('\0').filter(Boolean))]
  if (keys.length) context.env.GIT_CONFIG_COUNT = String(keys.length)
  for (const [index, key] of keys.entries()) {
    context.env['GIT_CONFIG_KEY_' + index] = key
    context.env['GIT_CONFIG_VALUE_' + index] = key.endsWith('.required') ? 'false' : ''
  }
}
