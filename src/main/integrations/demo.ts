import type { WorkItem } from '../../shared/domain'
import { type Integrations, unavailableCodexCapabilities } from './ports'

const createdAt = '2026-11-24T10:00:00.000Z'
const updatedAt = '2026-11-30T15:30:00.000Z'
const asana = { scope: 'demo-workspace', id: 'AS-241' }
const todoist = { scope: 'demo-account', id: 'TD-407' }
const codex = { scope: 'demo-host', id: 'CX-168' }

export const demoWorkItems: WorkItem[] = [
  {
    id: '25f7588a-3b67-4191-8c19-b627ea85a75c',
    title: 'Harden checkout retry behaviour',
    asana,
    conversations: [{ ...codex, role: 'investigation' }],
    todoist: [todoist],
    repository: { path: '/example/commerce-platform', branches: ['fix/safe-checkout-retries'] },
    notes: 'Reproduce the duplicate-charge case using the sandbox payment provider.',
    pullRequests: [],
    tags: ['payments'],
    display: {},
    createdAt,
    updatedAt
  },
  {
    id: 'e49064b3-5120-4478-98f2-2fb9310904cc',
    title: 'Refresh local development setup',
    asana: null,
    conversations: [],
    todoist: [],
    repository: { path: '/example/dev-tooling', branches: ['docs/local-setup'] },
    notes: 'Check the setup steps on a clean macOS profile.',
    pullRequests: [],
    tags: ['tooling'],
    display: {},
    createdAt,
    updatedAt: '2026-11-29T13:30:00.000Z'
  }
]

const status = { state: 'demo', detail: 'Synthetic development fixtures.' } as const
export const demoIntegrations: Integrations = {
  asana: {
    provider: 'asana',
    status,
    async list() {
      return { items: [{
        ref: asana, title: 'Harden checkout retry behaviour', project: 'Commerce Platform',
        status: 'In progress', dueOn: '2026-12-04', completed: false
      }], nextCursor: null }
    }
  },
  codex: {
    provider: 'codex', status, capabilities: unavailableCodexCapabilities,
    async list() {
      return { items: [{
        ref: codex, title: 'Investigate intermittent checkout failures',
        cwd: '/example/commerce-platform',
        git: { branch: 'fix/safe-checkout-retries', sha: null, originUrl: null },
        execution: { status: 'running', evidence: 'inferred' }, updatedAt
      }], nextCursor: null }
    }
  },
  todoist: {
    provider: 'todoist',
    status,
    async list() {
      return { items: [{
        ref: todoist, title: 'Write up retry scenarios', project: 'Engineering', completed: false
      }], nextCursor: null }
    }
  }
}
