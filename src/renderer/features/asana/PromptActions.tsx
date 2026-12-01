import { useState } from 'react'
import type { PromptAction } from '../../../shared/prompt-actions'
import { PromptActionButtons } from '../prompts/ActionButtons'
import type { AsanaTask } from '../../../shared/domain'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { PromptComposer } from '../prompts/Composer'
import { sameRef } from '../work-items/work-items'

export function AsanaPromptActions({ task, snapshot }: { task: AsanaTask; snapshot: WorkbenchSnapshot }) {
  const [selection, setSelection] = useState<{ action?: PromptAction }>()
  const taskItems = snapshot.workItems.filter(({ asana }) => sameRef(asana, task.ref))
  return <section className="conversation-link" aria-label="Codex prompts">
    <h3>Codex prompts</h3>
    <PromptActionButtons onChoose={(action) => setSelection({ action })}>
      <button type="button" className="action" onClick={() => setSelection({})}>Choose a prompt</button>
    </PromptActionButtons>
    {selection && <PromptComposer snapshot={snapshot} template={null} ticket={task} taskItems={taskItems}
      action={selection.action} close={() => setSelection(undefined)} />}
  </section>
}
