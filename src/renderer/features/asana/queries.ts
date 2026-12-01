import { useQuery } from '@tanstack/react-query'
import { asanaRef, type AsanaReply, type AsanaRequest } from '../../../shared/asana'
import type { ExternalRef } from '../../../shared/domain'

export const connectionKey = ['asana-connection'] as const
export const asanaDataKey = ['asana-data'] as const

type ResponseValue = { [K in AsanaReply['kind']]: Extract<AsanaReply, { kind: K }>['value'] }

export async function asanaCall<K extends Exclude<keyof ResponseValue, 'error'>>(request: AsanaRequest, kind: K): Promise<ResponseValue[K]> {
  const reply = await window.workbench.asana(request)
  if (reply.kind === 'error') throw new Error(reply.value)
  if (reply.kind !== kind) throw new Error('Unexpected Asana response.')
  return reply.value as ResponseValue[K]
}

export function useAsanaConnection(enabled = true) {
  return useQuery({
    queryKey: connectionKey, queryFn: () => asanaCall({ action: 'connection' }, 'connection'), enabled,
    refetchInterval: (query) => query.state.data?.syncing ? 800 : 30_000
  })
}

export const taskKey = (ref: ExternalRef | null) => [...asanaDataKey, 'task', ref?.scope, ref?.id] as const

export function useAsanaTask(ref: ExternalRef | null, enabled: boolean) {
  const parsed = asanaRef.safeParse(ref)
  return useQuery({
    queryKey: taskKey(ref), enabled: enabled && parsed.success,
    queryFn: () => asanaCall({ action: 'task', ref: asanaRef.parse(ref) }, 'task'),
    gcTime: 0
  })
}
