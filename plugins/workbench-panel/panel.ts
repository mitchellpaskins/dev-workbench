import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'
import { OpenAIExtensions } from '@openai/mcp-extensions/app'

const review = 'Review the changes discussed in this chat. Report any concrete correctness issues and missing tests. Leave the files unchanged.'
const button = document.querySelector<HTMLButtonElement>('#review')!
const status = document.querySelector<HTMLElement>('#status')!
document.querySelector<HTMLElement>('#prompt')!.textContent = review

const app = new App({ name: 'Workbench', version: '0.1.0' })
const extensions = new OpenAIExtensions(app)

function applyStyle() {
  const context = app.getHostContext()
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
}

app.addEventListener('hostcontextchanged', applyStyle)

async function connect() {
  if (window.parent === window) {
    status.textContent = 'Open this panel in a Codex conversation.'
    return
  }

  try {
    await app.connect(undefined, { timeout: 8_000 })
  } catch {
    status.textContent = 'Could not connect to this conversation. Reopen the panel to try again.'
    return
  }

  applyStyle()
  const nativeMessage = extensions.message
  if (!nativeMessage && !app.getHostCapabilities()?.message?.text) {
    status.textContent = 'This app does not allow the panel to send messages.'
    return
  }

  button.disabled = false
  status.textContent = ''
  button.addEventListener('click', async () => {
    if (button.disabled) return
    button.disabled = true
    status.textContent = 'Sending…'
    const message = { role: 'user' as const, content: [{ type: 'text' as const, text: review }] }
    const options = { timeout: 15_000 }
    try {
      const result = nativeMessage ? await nativeMessage.send({
        ...message, _meta: { 'openai/message': { target: 'active', send: true } }
      }, options) : await app.sendMessage(message, options)
      if (result.isError) {
        status.textContent = 'The app did not accept the prompt. You can try again.'
        button.disabled = false
      } else {
        status.textContent = 'Review prompt accepted. Check this conversation for the message.'
      }
    } catch {
      status.textContent = 'Delivery could not be confirmed. Check the conversation before trying again.'
    }
  })
}

void connect()
