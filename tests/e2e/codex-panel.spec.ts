import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { buildCodexPanel } from '../../tools/build-codex-panel'

test('the Workbench panel sends one Review prompt to its current conversation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workbench-panel-test-'))
  const client = new Client({ name: 'workbench-panel-test', version: '0.1.0' })
  let application: ElectronApplication | undefined
  try {
    const plugin = await buildCodexPanel(root)
    const config = JSON.parse(await readFile(join(plugin, '.mcp.json'), 'utf8'))
    const { command, args } = config.mcpServers['workbench-panel']
    await client.connect(new StdioClientTransport({ command, args }))
    const { tools } = await client.listTools()
    expect(tools).toMatchObject([{ name: 'open_workbench_panel', _meta: {
      'openai/ui': { entrypoints: [{ type: 'thread' }] }, ui: { resourceUri: 'ui://workbench/panel.html' }
    } }])
    const { contents } = await client.readResource({ uri: 'ui://workbench/panel.html' })
    const resource = contents[0]
    if (!resource || !('text' in resource)) throw new Error('Workbench did not provide an HTML panel')
    await client.close()

    application = await electron.launch({ args: ['.', '--use-mock-keychain', '--user-data-dir=' + join(root, 'profile')],
      env: { ...process.env, CODEX_HOME: join(root, 'codex') } })
    const page = await application.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    await page.goto('about:blank')
    await page.evaluate((html) => {
      const requests: unknown[] = []
      Reflect.set(window, 'panelMessages', requests)
      const frame = document.createElement('iframe')
      frame.title = 'Sample Codex conversation'
      frame.srcdoc = html
      window.addEventListener('message', (event) => {
        if (event.source !== frame.contentWindow) return
        const { id, method, params } = event.data
        if (method === 'ui/initialize') {
          frame.contentWindow?.postMessage({ jsonrpc: '2.0', id, result: {
            protocolVersion: params.protocolVersion, hostInfo: { name: 'Fixture host', version: '1.0.0' },
            hostCapabilities: { experimental: { 'openai/message': {} } }, hostContext: { theme: 'light' }
          } }, '*')
        }
        if (method === 'ui/message') {
          requests.push(params)
          frame.contentWindow?.postMessage({ jsonrpc: '2.0', id, result: {} }, '*')
        }
      })
      document.body.append(frame)
    }, resource.text)

    const panel = page.frameLocator('iframe[title="Sample Codex conversation"]')
    const button = panel.getByRole('button', { name: 'Send review prompt' })
    await expect(button).toBeEnabled()
    expect(await page.evaluate(() => Reflect.get(window, 'panelMessages'))).toEqual([])
    const preview = await panel.locator('#prompt').innerText()
    await button.evaluate((element: HTMLButtonElement) => { element.click(); element.click() })
    await expect(button).toBeDisabled()
    await expect(panel.getByRole('status')).toHaveText('Review prompt accepted. Check this conversation for the message.')
    expect(await page.evaluate(() => Reflect.get(window, 'panelMessages'))).toEqual([{
      role: 'user', content: [{ type: 'text', text: preview }],
      _meta: { 'openai/message': { target: 'active', send: true } }
    }])
  } finally {
    await application?.close()
    await client.close()
    await rm(root, { recursive: true, force: true })
  }
})
