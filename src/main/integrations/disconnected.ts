import { type Integrations, unavailableCodexCapabilities } from './ports'

const unavailable = () => Promise.reject(new Error('Service integration unavailable'))

export const disconnectedIntegrations: Integrations = {
  asana: {
    provider: 'asana',
    status: { state: 'disconnected', detail: 'Asana integration is pending.' },
    list: unavailable
  },
  codex: {
    provider: 'codex',
    status: { state: 'disconnected', detail: 'Desktop connection is pending.' },
    capabilities: unavailableCodexCapabilities,
    list: unavailable
  },
  todoist: {
    provider: 'todoist',
    status: { state: 'disconnected', detail: 'Todoist integration is pending.' },
    list: unavailable
  }
}
