import { useState } from 'react'
import type { AsanaTask, WorkItem } from '../../../shared/domain'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { promptActions } from '../../../shared/prompt-actions'
import { PromptComposer } from './Composer'

export function ChatPromptActions({ chat, title, item, ticket, snapshot }: {
  chat: WorkItem['conversations'][number]
  title: string
  item?: WorkItem
  ticket?: AsanaTask
  snapshot: WorkbenchSnapshot
}) {
  const [selection, setSelection] = useState<{ action?: 'review' | 'deliberate' }>()
  return <div className="button-group chat-prompt-actions" role="group" aria-label={'Prompts for ' + title}>
    {(['review', 'deliberate'] as const).map((action) =>
      <button type="button" className="action" key={action} onClick={() => setSelection({ action })}>
        {promptActions[action].label}
      </button>)}
    <button type="button" className="action" onClick={() => setSelection({})}>Choose a prompt</button>
    {selection && <PromptComposer snapshot={snapshot} template={null} item={item} ticket={ticket} chat={chat}
      action={selection.action} close={() => setSelection(undefined)} />}
  </div>
}
