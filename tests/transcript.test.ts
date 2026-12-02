import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { fileReference, webLink } from '../src/shared/transcript-links'
import { readWorkspacePreview } from '../src/main/integrations/codex/workspace-preview'

it('parses workspace paths and line locations without treating executable schemes as links', () => {
  expect(fileReference('src/feature.ts:43:2', 'code')).toEqual({ path: 'src/feature.ts', line: 43 })
  expect(fileReference('./package.json', 'link')).toMatchObject({ path: './package.json' })
  expect(fileReference('file:///tmp/working%20tree/index.ts#L15-L20', 'link'))
    .toEqual({ path: '/tmp/working tree/index.ts', line: 15 })
  expect(fileReference('src/sample.ts:0', 'code')).toBeNull()
  expect(fileReference('javascript:alert(1)', 'link')).toBeNull()
  expect(fileReference('file://host/volume/file.ts', 'link')).toBeNull()
  expect(fileReference('npm test', 'code')).toBeNull()
  expect(fileReference('12:30', 'code')).toBeNull()
  expect(webLink('https://example.com/docs')).toBe('https://example.com/docs')
  expect(webLink('javascript:alert(1)')).toBeNull()
  expect(webLink('https://name:secret@example.com/docs')).toBeNull()
})

it('previews the requested text line and keeps absolute paths and symlink escapes outside the workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-transcript-'))
  try {
    const cwd = join(root, 'repo')
    await mkdir(cwd)
    const filename = 'File name.ts'
    const local = join(cwd, filename)
    const outside = join(root, 'outside.ts')
    await Promise.all([
      writeFile(local, Array.from({ length: 120 }, (_, index) => 'line ' + (index + 1)).join('\r\n') + '\r\n'),
      writeFile(outside, 'outside workspace'),
      writeFile(join(cwd, 'binary.dat'), Buffer.from([0, 1, 2])),
      writeFile(join(cwd, 'large.txt'), Buffer.alloc(2 * 1024 * 1024 + 1, 'x'))
    ])
    await symlink(outside, join(cwd, 'escape.ts'))
    const reply = await readWorkspacePreview(cwd, { path: local, line: 80 })
    expect(reply).toMatchObject({ status: 'file-preview', preview: { path: filename, line: 80, startLine: 45, totalLines: 120 } })
    if (reply.status === 'file-preview') expect(reply.preview.lines[35]).toBe('line 80')
    expect(await readWorkspacePreview(cwd, { path: 'escape.ts' })).toEqual({ status: 'outside-workspace' })
    expect(await readWorkspacePreview(cwd, { path: '../outside.ts' })).toEqual({ status: 'outside-workspace' })
    expect(await readWorkspacePreview(cwd, { path: outside })).toEqual({ status: 'outside-workspace' })
    expect(await readWorkspacePreview(cwd, { path: 'binary.dat' })).toEqual({ status: 'preview-unavailable' })
    expect(await readWorkspacePreview(cwd, { path: 'large.txt' })).toEqual({ status: 'preview-too-large' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
