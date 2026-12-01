import type { ExternalRef, WorkItem } from '../../../shared/domain'

export function sameRef(a: ExternalRef | null, b: ExternalRef) {
  return a?.id === b.id && a.scope === b.scope
}


export type WorkFilter = 'all' | 'asana' | 'independent'

export function matchesWorkItem(item: WorkItem, search: string, filter: WorkFilter) {
  if (filter === 'asana' && !item.asana) return false
  if (filter === 'independent' && item.asana) return false
  const term = search.trim().toLowerCase()
  if (!term) return true
  return [item.title, item.asana?.id, item.repository?.path, ...item.tags]
    .some((value) => value?.toLowerCase().includes(term))
}
