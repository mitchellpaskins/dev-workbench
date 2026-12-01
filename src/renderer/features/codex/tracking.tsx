import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  codexOutcomeLabels, type CodexTrackingRequest, type CodexWatch, type LinkedCodexActivity
} from '../../../shared/codex-tracking'

const watchesKey = ['codex-watches'] as const
const linkedKey = ['codex-linked-activity'] as const
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })

async function readWatches(request: CodexTrackingRequest) {
  const response = await window.workbench.codexTracking(request)
  if (response.kind === 'error') throw new Error(response.value)
  if (response.kind !== 'watches') throw new Error('Could not load Codex watches.')
  return response.value
}

export function useCodexWatches(enabled: boolean) {
  return useQuery({
    queryKey: watchesKey, enabled,
    queryFn: () => readWatches({ action: 'watches' }),
    refetchInterval: (query) => query.state.data?.length ? 2500 : false
  })
}

export function useLinkedCodexActivity(enabled: boolean) {
  return useQuery({
    queryKey: linkedKey, enabled, refetchInterval: 5_000,
    queryFn: async () => {
      const reply = await window.workbench.codexTracking({ action: 'linkedActivity' })
      if (reply.kind !== 'linkedActivity') throw new Error('Could not load linked chat activity.')
      return reply.value
    }
  })
}

export function useCodexWatchAction() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: readWatches,
    onSuccess: (value) => {
      queryClient.setQueryData(watchesKey, value)
      void queryClient.invalidateQueries({ queryKey: linkedKey })
    }
  })
}

export function RecordedResult({ id, watch, linked }: { id: string; watch?: CodexWatch; linked?: LinkedCodexActivity }) {
  const query = useQuery({
    queryKey: ['codex-recorded-result', id, watch?.result?.turnId],
    async queryFn() {
      const response = await window.workbench.codexTracking({ action: 'result', id })
      if (response.kind !== 'result') throw new Error('Could not read saved turn results.')
      return response.value
    },
    gcTime: 0,
    refetchInterval: watch ? 7000 : false
  })
  const action = useCodexWatchAction()
  const unread = watch?.unread ? watch.result : linked?.unread ? linked.result : null
  const result = query.data === undefined ? watch?.result : query.data
  return (
    <section className="conversation-link" aria-label="Saved turn result">
      <div className="detail-title-row">
        <h3>Saved turn result</h3>
        <button type="button" className="action" aria-pressed={Boolean(watch)} disabled={action.isPending}
          onClick={() => action.mutate({ action: 'watch', id, enabled: !watch })}>
          {watch ? 'Stop watching' : 'Watch results'}
        </button>
      </div>
      {result
        ? <p><strong>{codexOutcomeLabels[result.outcome]}</strong> <span className="muted">{dateFormat.format(new Date(result.recordedAt))}</span></p>
        : <p className="muted">{query.isPending ? 'Reading saved activity…' : 'No completed turn found in recent saved activity.'}</p>}
      <p className="muted">Watch for unread results and desktop alerts while Workbench runs. Live status stays in Codex Desktop.</p>
      {unread && <button type="button" className="action" disabled={action.isPending}
        onClick={() => action.mutate({ action: 'seen', id, turnId: unread.turnId })}>Mark as read</button>}
      {(action.error || query.error) && <p role="alert" className="error-text">{(action.error ?? query.error)?.message}</p>}
    </section>
  )
}
