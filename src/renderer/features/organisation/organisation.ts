import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { WorkItem } from '../../../shared/domain'
import { priority } from '../../../shared/organisation'
import type { OrganisationKind, OrganisationRef, OrganisationRequest, OrganisationSection } from '../../../shared/organisation'

const queryKey = ['organisation'] as const
export const refKey = ({ kind, scope, id }: OrganisationRef) => JSON.stringify([kind, scope, id])
export const workRef = (id: string) => ({ kind: 'work-item' as const, scope: 'local' as const, id })
export const sourceRef = (kind: Exclude<OrganisationKind, 'work-item'>, ref: { scope: string; id: string }): OrganisationRef => ({
  kind, scope: ref.scope, id: ref.id
})
export const workPriorityRef = ({ id, asana }: WorkItem): OrganisationRef => asana ? sourceRef('asana', asana) : workRef(id)
const groupKey = ({ kind, section }: OrganisationSection) => JSON.stringify([kind, section])

export function useOrganisation() {
  const query = useQuery({ queryKey, queryFn: () => window.workbench.organisation({ action: 'read' }) })
  const entries = new Map(query.data?.entries.map((entry) => [refKey(entry), entry]))
  const collapsed = new Set(query.data?.collapsed.map(groupKey))
  const getPriority = (ref: OrganisationRef) => entries.get(refKey(ref))?.priority ?? 'normal'
  return {
    query,
    archived: (ref: OrganisationRef) => entries.get(refKey(ref))?.archive ?? null,
    priority: getPriority,
    comparePriority: (a: OrganisationRef, b: OrganisationRef) =>
      priority.options.indexOf(getPriority(a)) - priority.options.indexOf(getPriority(b)),
    collapsed: (group: OrganisationSection) => collapsed.has(groupKey(group))
  }
}

export function useOrganisationAction() {
  const client = useQueryClient()
  return useMutation({
    mutationKey: queryKey,
    scope: { id: 'organisation' },
    mutationFn: (request: OrganisationRequest) => window.workbench.organisation(request),
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: (value) => { client.setQueryData(queryKey, value) }
  })
}
