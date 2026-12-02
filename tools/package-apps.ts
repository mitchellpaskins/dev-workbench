import { join } from 'node:path'
import { build, Platform } from 'electron-builder'
import { build as bundle } from 'esbuild'
import { products } from '../src/shared/product.ts'

const host = process.platform === 'darwin' ? Platform.MAC : process.platform === 'win32' ? Platform.WINDOWS : null
if (!host) throw new Error('Build these packages on macOS or Windows.')
const target = process.argv.includes('--dir') ? 'dir' : host === Platform.MAC ? 'zip' : 'nsis'
await bundle({ entryPoints: ['tools/checklist.ts'], outfile: 'out/checklist.cjs', bundle: true, platform: 'node', target: 'node24' })

for (const [id, product] of Object.entries(products)) {
  const icon = join('assets', id + '.png')
  await build({
    targets: host.createTarget(target),
    publish: 'never',
    config: {
      appId: product.appId,
      productName: product.name,
      files: ['out/**/*', '!out/checklist.cjs', 'assets/*.png'],
      extraResources: [{ from: 'out/checklist.cjs', to: 'checklist.cjs' }],
      extraMetadata: { productVariant: id },
      directories: { output: join('release', id) },
      npmRebuild: false,
      mac: { icon, category: 'public.app-category.productivity',
        identity: process.env.CSC_LINK || process.env.CSC_NAME ? undefined : '-' },
      win: { icon }
    }
  })
}
