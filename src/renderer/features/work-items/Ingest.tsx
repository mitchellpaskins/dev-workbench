import { useState } from 'react'
import type { AsanaTask, WorkItem } from '../../../shared/domain'
import type { WorkbenchSnapshot } from '../../../shared/ipc'
import { PromptComposer } from '../prompts/Composer'
import { sameRef } from './work-items'

export function Ingest({ item, ticket, snapshot, onUpdated }: {
  item: WorkItem; ticket?: AsanaTask; snapshot: WorkbenchSnapshot; onUpdated: (item: WorkItem) => void
}) {
  const [open, setOpen] = useState(false)
  const reference = item.asana
  const eligible = reference && !snapshot.workItems.some((entry) => sameRef(entry.asana, reference) && entry.conversations.length)
  return <>
    {eligible && <button type="button" className="action" onClick={() => setOpen(true)}>Ingest</button>}
    {open && <PromptComposer item={item} ticket={ticket} snapshot={snapshot} template={null}
      action="ingest" onIngested={onUpdated} close={() => setOpen(false)} />}
  </>
}
