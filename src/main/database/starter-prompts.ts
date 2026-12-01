import type { PromptDraft } from '../../shared/domain'

export const starterPrompts: PromptDraft[] = [
  {
    name: 'Investigate this ticket', category: 'Planning', favorite: true,
    description: 'Investigate the work without making changes.',
    body: 'Investigate {{workItem.title}} without making changes. Describe what happens today, likely causes, and what you would verify next.\n\nLocal notes\n{{workItem.notes}}',
    roles: ['investigation'], preview: true, submission: 'draft'
  },
  {
    name: 'Produce an implementation plan', category: 'Planning', favorite: true,
    description: 'Plan the smallest workable change and its verification.',
    body: 'Produce an implementation plan for {{workItem.title}}. Include validation steps and decisions that need my input.',
    roles: ['planning', 'investigation'], preview: true, submission: 'draft'
  },
  {
    name: 'Implement the agreed plan', category: 'Delivery', favorite: true,
    description: 'Proceed with the approach already agreed in context.',
    body: 'Implement the agreed plan for {{workItem.title}}. Run the relevant checks and report the results.',
    roles: ['implementation'], preview: true, submission: 'draft'
  },
  {
    name: 'Continue from where you left off', category: 'Delivery', favorite: false,
    description: 'Resume work from the current conversation context.',
    body: 'Continue from where you left off. Review the last verified state and complete the next agreed step.',
    roles: [], preview: true, submission: 'draft'
  },
  {
    name: 'Run the relevant tests', category: 'Verification', favorite: true,
    description: 'Exercise the changed behavior and report failures.',
    body: 'Run the relevant tests for {{workItem.title}}. Report what ran, any failures and the checks you could not run.',
    roles: ['testing', 'implementation'], preview: true, submission: 'draft'
  },
  {
    name: 'Review your changes', category: 'Verification', favorite: false,
    description: 'Review the diff for regressions and missing verification.',
    body: 'Review your changes for correctness, regressions and missing tests. List actionable findings with file references.',
    roles: ['review', 'implementation'], preview: true, submission: 'draft'
  },
  {
    name: 'Review against acceptance criteria', category: 'Verification', favorite: false,
    description: 'Compare the implementation with the original ticket.',
    body: 'Review the changes against the original acceptance criteria for {{ticket.title}}. Report evidence for each criterion.\n\n{{ticket.acceptanceCriteria}}',
    roles: ['review', 'testing'], preview: true, submission: 'draft'
  },
  {
    name: 'Check for unintended side effects', category: 'Verification', favorite: false,
    description: 'Check related flows and compatibility.',
    body: 'Check for unintended side effects of these changes. Inspect related paths and compatibility for existing data and callers.',
    roles: ['review', 'testing'], preview: true, submission: 'draft'
  },
  {
    name: 'Summarise changes for a pull request', category: 'Updates', favorite: false,
    description: 'Draft a pull request summary and test notes.',
    body: 'Draft a pull request summary for {{workItem.title}} with the purpose, changes, tests and remaining risks.',
    roles: [], preview: true, submission: 'draft'
  },
  {
    name: 'Summarise progress for Asana', category: 'Updates', favorite: false,
    description: 'Draft an update for the ticket owner.',
    body: 'Draft an Asana progress update for {{workItem.title}}. Include completed work, next steps and any decisions needed.',
    roles: [], preview: true, submission: 'draft'
  },
  {
    name: 'Identify outstanding work', category: 'Planning', favorite: false,
    description: 'List unresolved work and dependencies.',
    body: 'Identify the outstanding work for {{workItem.title}}. Prioritise remaining tasks and flag blockers.',
    roles: [], preview: true, submission: 'draft'
  },
  {
    name: 'Prepare a handover', category: 'Updates', favorite: false,
    description: 'Summarise the current state for the next developer.',
    body: 'Prepare a handover for {{workItem.title}}. Include the current state, key decisions, verification and the next step.\n\nLocal notes\n{{workItem.notes}}',
    roles: [], preview: true, submission: 'draft'
  }
]
