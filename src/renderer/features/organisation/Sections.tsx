import type { ReactNode } from 'react'
import { priority, type OrganisationKind, type OrganisationRef, type OrganisationSection, type Priority } from '../../../shared/organisation'
import { useOrganisation, useOrganisationAction } from './organisation'

export const priorityLabels: Record<Priority, string> = { high: 'High', normal: 'Normal', low: 'Low' }

export function CollapsibleSection({ group, label, count, children }: {
  group: OrganisationSection; label: string; count: number; children: ReactNode
}) {
  const organisation = useOrganisation()
  const action = useOrganisationAction()
  const open = !organisation.collapsed(group)
  return <section className="priority-section">
    <h2><button className="section-toggle" type="button" aria-expanded={open} disabled={action.isPending}
      onClick={() => action.mutate({ action: 'collapse', group, collapsed: open })}>
      <span aria-hidden="true" className="section-chevron" />
      {label} <span className="count">{count}</span>
    </button></h2>
    {action.isError && <p className="error-text" role="alert">Could not save this section. Try again.</p>}
    {open && <div className="priority-content">{children}</div>}
  </section>
}

export function PrioritySections<T>({ kind, items, reference, children }: {
  kind: OrganisationKind; items: T[]; reference: (item: T) => OrganisationRef; children: (items: T[]) => ReactNode
}) {
  const organisation = useOrganisation()
  const groups: Record<Priority, T[]> = { high: [], normal: [], low: [] }
  for (const item of items) groups[organisation.priority(reference(item))].push(item)
  return priority.options.map((section) => groups[section].length > 0 &&
    <CollapsibleSection key={section} group={{ kind, section }} label={priorityLabels[section] + ' priority'}
      count={groups[section].length}>{children(groups[section])}</CollapsibleSection>)
}

export function OrganisationControls({ reference, priorityReference = reference, title }: {
  reference: OrganisationRef; priorityReference?: OrganisationRef; title: string
}) {
  const organisation = useOrganisation()
  const action = useOrganisationAction()
  return <div className="organisation-controls">
    <label>Priority <select aria-label="Priority" value={organisation.priority(priorityReference)} disabled={action.isPending}
      onChange={(event) => action.mutate({ action: 'priority', ref: reference, priority: priority.parse(event.target.value) })}>
      {priority.options.map((option) => <option value={option} key={option}>{priorityLabels[option]}</option>)}
    </select></label>
    <button type="button" className="action" disabled={action.isPending}
      onClick={() => action.mutate({ action: 'archive', ref: reference, title: title.trim().slice(0, 500) || reference.id })}>
      Archive in Workbench
    </button>
    {action.isError && <p className="error-text" role="alert">Could not save this change. Try again.</p>}
  </div>
}
