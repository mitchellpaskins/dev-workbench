import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import type { AiChatAction, GeneralChat } from '../../src/shared/ai-chat'

test('uses an Ollama model and resumes the standalone chat from the catalogue', async () => {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'workbench-local-chat-'))
  let app: ElectronApplication | undefined
  try {
    app = await electron.launch({
      args: ['.', '--use-mock-keychain', '--user-data-dir=' + profile],
      env: { ...process.env, CODEX_HOME: profile, WORKBENCH_CODEX_APP_SERVER: 'ws://127.0.0.1:9' }
    })
    const page = await app.firstWindow()
    await expect(page.getByRole('button', { name: 'New work item' })).toBeVisible()
    const id = 'c5b14773-bce8-4a89-9bb8-6054f47115af'
    await app.evaluate(({ ipcMain }, id) => {
      const state: GeneralChat = { id, title: 'New Ollama chat', provider: 'ollama', running: false, model: null, turns: [] }
      let created = false
      ipcMain.removeHandler('workbench:ai-chat')
      ipcMain.handle('workbench:ai-chat', (_event, input: AiChatAction) => {
        if (input.action === 'list') {
          const { id, title, provider, running, model } = state
          return { status: 'list', chats: created ? [{ id, title, provider, running, model }] : [] }
        }
        if (input.action === 'create') created = true
        if (input.action === 'models') return { status: 'models', models: ['first:local', 'second:local'] }
        if (input.action === 'send') {
          Reflect.set(globalThis, 'ollamaFixtureRequest', input)
          state.title = input.prompt
          state.model = input.model
          state.running = true
          const turn: GeneralChat['turns'][number] = {
            id: '000a55d8-c044-4790-afa6-304db0a826e6', prompt: input.prompt, model: input.model,
            text: '', status: 'running', error: null
          }
          state.turns.push(turn)
          setTimeout(() => {
            state.running = false
            turn.status = 'complete'
            turn.text = '**Fixture** response'
          }, 400)
        }
        return { status: 'chat', chat: state }
      })
    }, id)
    const chats = page.getByRole('navigation').getByRole('button', { name: 'Codex conversations' })
    await chats.click()
    await page.getByRole('button', { name: 'New Ollama chat' }).click()
    const workspace = page.getByRole('region', { name: 'General chat' })
    await workspace.getByRole('combobox', { name: 'Model', exact: true }).selectOption('second:local')
    await workspace.getByRole('checkbox', { name: 'Include recent messages' }).uncheck()
    await workspace.getByRole('textbox', { name: 'Message', exact: true }).fill('No repository needed')
    await workspace.getByRole('textbox', { name: 'Message', exact: true }).press('Enter')
    await expect(workspace.getByText('Fixture response')).toBeVisible()
    expect(await app.evaluate(() => Reflect.get(globalThis, 'ollamaFixtureRequest'))).toEqual({
      action: 'send', id, model: 'second:local', prompt: 'No repository needed', includeHistory: false
    })
    await expect(workspace.getByRole('combobox', { name: 'Reasoning effort' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Close No repository needed tab' }).click()
    await page.getByRole('region', { name: 'General chats' }).getByRole('button', { name: /No repository needed/ }).click()
    await expect(workspace.getByText('Fixture response')).toBeVisible()
  } finally {
    await app?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
