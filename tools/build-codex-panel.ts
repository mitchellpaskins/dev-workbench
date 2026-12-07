import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const source = fileURLToPath(new URL('../plugins/workbench-panel', import.meta.url))
const name = 'workbench-panel'
const marketplaceName = 'workbench-local'

function writeJson(path: string, data: object) {
  return writeFile(path, JSON.stringify(data, null, 2) + '\n')
}

export async function buildCodexPanel(root: string) {
  root = resolve(root)
  const plugin = join(root, 'plugins', name)
  const manifestFolder = join(plugin, '.codex-plugin')
  const marketplaceFolder = join(root, '.agents', 'plugins')
  await Promise.all([mkdir(manifestFolder, { recursive: true }), mkdir(marketplaceFolder, { recursive: true })])

  const [template, panel] = await Promise.all([
    readFile(join(source, 'panel.html'), 'utf8'),
    build({ entryPoints: [join(source, 'panel.ts')], bundle: true, write: false, minify: true,
      format: 'iife', platform: 'browser', target: 'chrome120' }),
    build({ entryPoints: [join(source, 'server.ts')], outfile: join(plugin, 'server.cjs'),
      bundle: true, format: 'cjs', platform: 'node', target: 'node24' })
  ])
  const script = panel.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  await Promise.all([
    writeFile(join(plugin, 'panel.html'), template.replace('<!-- PANEL_SCRIPT -->', () => `<script>${script}</script>`)),
    writeJson(join(manifestFolder, 'plugin.json'), {
      name, version: '0.1.0', description: 'A Workbench prompt panel for a Codex conversation.',
      mcpServers: './.mcp.json', requires_local_executor: true,
      interface: { displayName: 'Workbench', shortDescription: 'Send a sample Review prompt from a Codex conversation panel.' }
    }),
    writeJson(join(plugin, '.mcp.json'), {
      mcpServers: { [name]: { type: 'stdio', command: process.execPath, args: [join(plugin, 'server.cjs')] } }
    }),
    writeJson(join(marketplaceFolder, 'marketplace.json'), {
      name: marketplaceName, interface: { displayName: 'Workbench Local' },
      plugins: [{ name, source: { source: 'local', path: './plugins/' + name },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }]
    })
  ])
  return plugin
}

if (import.meta.main) {
  const root = resolve('release', 'codex-panel-marketplace')
  await buildCodexPanel(root)
  process.stdout.write(`Built the Workbench Codex plugin at ${root}\n`)
}
