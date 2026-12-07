import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server'
import type { OpenAIUiToolMetadata } from '@openai/mcp-extensions/server'

const uri = 'ui://workbench/panel.html'
const server = new McpServer({ name: 'workbench-panel', version: '0.1.0' })

registerAppResource(server, 'Workbench', uri, { mimeType: RESOURCE_MIME_TYPE }, async () => ({
  contents: [{
    uri, mimeType: RESOURCE_MIME_TYPE,
    text: await readFile(join(__dirname, 'panel.html'), 'utf8'),
    _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } }
  }]
}))

const entrypoint = { entrypoints: [{ type: 'thread' }] } satisfies OpenAIUiToolMetadata
registerAppTool(server, 'open_workbench_panel', {
  title: 'Workbench',
  description: 'Open the Workbench panel with a sample Review prompt for this conversation.',
  inputSchema: {},
  annotations: { readOnlyHint: true, openWorldHint: false },
  _meta: { ui: { resourceUri: uri }, 'openai/ui': entrypoint }
}, async () => ({ content: [{ type: 'text', text: 'The Workbench panel contains a sample Review prompt.' }] }))

void server.connect(new StdioServerTransport()).catch(() => {
  process.stderr.write('Workbench could not start the panel MCP server.\n')
  process.exitCode = 1
})
