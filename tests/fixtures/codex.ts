import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const threadId = '0196893b-d991-741e-96bf-a95291bb9d68'
export const threadTitle = 'Trace checkout retries'
export const timestamp = '2026-12-01T10:00:00.000Z'

export function savedText(type: 'UserMessage' | 'AgentMessage', id: string, text: string) {
  return {
    timestamp, type: 'event_msg', payload: {
      type: 'item_completed', item: {
        type, id, content: [{ type: type === 'UserMessage' ? 'text' : 'Text', text }]
      }
    }
  }
}

export async function createCodexFixture(home: string) {
  const day = join(home, 'sessions', '2026', '12', '01')
  await mkdir(day, { recursive: true })
  const rollout = join(day, 'rollout-2026-12-01T10-00-00-' + threadId + '.jsonl')
  const rows = [
    { type: 'session_meta', payload: {
      id: threadId, cwd: '/fixture/checkout', git: {
        branch: 'feature/retries', repository_url: 'https://fixture-user:fixture-password@example.invalid/checkout?token=fixture-query',
        commit_hash: 'fixture-commit'
      },
      base_instructions: 'Exclude fixture instructions'
    } },
    savedText('UserMessage', 'message-1', 'Investigate a duplicate retry.'),
    { timestamp, type: 'event_msg', payload: {
      type: 'item_completed', item: { type: 'CommandExecution', id: 'fixture-tool', content: [{ text: 'Exclude fixture command output' }] }
    } },
    savedText('AgentMessage', 'message-2', 'The duplicate came from a stale retry token.')
  ]
  const content = rows.map((row) => JSON.stringify(row)).join('\n') + '\n'
  await writeFile(rollout, content)
  await writeFile(join(home, 'session_index.jsonl'), JSON.stringify({ id: threadId, thread_name: threadTitle, updated_at: timestamp }) + '\n')
  return { rollout, day, content }
}

export const turnId = '0196893b-d991-741e-96bf-a95291bb9d70'
export function savedResult(outcome: 'finished' | 'failed' | 'interrupted', recordedAt: string, id = turnId, ordinal = 2) {
  return {
    type: 'event_msg', timestamp: recordedAt, ordinal,
    payload: {
      type: outcome === 'interrupted' ? 'turn_aborted' : 'task_complete',
      turn_id: id, root_turn_id: id,
      ...(outcome === 'failed' && { error: { message: 'Ignore raw failure detail' } })
    }
  }
}
