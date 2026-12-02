import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { app } from 'electron'
import { products, type ProductId } from '../shared/product'

function identifyProduct(): ProductId {
  if (!app.isPackaged) return process.argv.includes('--study') ? 'study' : 'workbench'
  const { productVariant } = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8'))
  if (productVariant === 'workbench' || productVariant === 'study') return productVariant
  throw new Error('Missing packaged product identity')
}

export function configureProduct() {
  const id = identifyProduct()
  const product = products[id]
  app.setName(product.name)
  if (process.platform === 'win32') app.setAppUserModelId(product.appId)
  if (id === 'study') {
    const override = app.commandLine.getSwitchValue('user-data-dir')
    const parent = isAbsolute(override) ? override : app.getPath('appData')
    const profile = join(parent, product.name)
    // Chromium and the app must use the same profile before the instance lock or any window.
    app.commandLine.removeSwitch('user-data-dir')
    mkdirSync(profile, { recursive: true, mode: 0o700 })
    if (!lstatSync(profile).isDirectory()) throw new Error('The Study needs its own profile directory')
    app.setPath('userData', profile)
    app.setPath('sessionData', profile)
  }
  return { id, ...product }
}
