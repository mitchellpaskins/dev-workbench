import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { managedCodex } from '../src/main/integrations/codex/managed'

it.skipIf(process.platform === 'win32')('tries the next installation when the first Codex launcher rejects App Server startup', async () => {
  const folder = await mkdtemp(join(await realpath(tmpdir()), 'wb-codex-startup-test-'))
  const stale = join(folder, 'stale')
  const working = join(folder, 'working')
  const remember = vi.fn()
  const options = { home: join(folder, 'codex'), workspace: join(folder, 'workspace'), available: true, external: false,
    isArchived: () => false, remember, openBrowser: async () => {} }
  const outdated = managedCodex({ ...options, binary: join(stale, 'codex') })
  const fallback = managedCodex(options)
  try {
    await mkdir(stale)
    await mkdir(working)
    await writeFile(join(stale, 'codex'), '#!/bin/sh\nprintf "error: unexpected argument fixture\n" >&2\nexit 2\n', { mode: 0o700 })
    await writeFile(join(working, 'codex'), `#!/usr/bin/env node
const readline = require('node:readline')
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  const result = request.method === 'account/read' ? { account: null, requiresOpenaiAuth: true } : {}
  process.stdout.write(JSON.stringify({ id: request.id, result }) + '\\n')
})
`, { mode: 0o700 })
    vi.stubEnv('PATH', [stale, working, dirname(process.execPath), process.env.PATH ?? ''].join(delimiter))
    expect(await outdated.command('start')).toMatchObject({ state: 'failed', message: expect.stringContaining('does not support') })
    expect(await fallback.command('start')).toMatchObject({ state: 'running', account: 'signed-out' })
    expect(remember).toHaveBeenCalledWith(true)
  } finally {
    await Promise.all([outdated.close(), fallback.close()])
    vi.unstubAllEnvs()
    await rm(folder, { recursive: true, force: true })
  }
})
