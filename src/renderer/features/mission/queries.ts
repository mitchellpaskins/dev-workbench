import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MissionRequest } from '../../../shared/mission'
import { localDate } from './attention'

const queryKey = ['mission'] as const

export function useMission() {
  const client = useQueryClient()
  const query = useQuery({ queryKey, queryFn: () => window.workbench.mission({ action: 'read' }) })
  const actions = useMutation({
    scope: { id: 'mission' },
    mutationFn: (request: MissionRequest) => window.workbench.mission(request),
    onSuccess: (result) => client.setQueryData(queryKey, result)
  })
  return { query, actions }
}

export function useDeadlineWindow() {
  const [day, setDay] = useState(() => localDate(new Date()))
  useEffect(() => {
    const check = () => setDay(localDate(new Date()))
    const timer = setInterval(check, 60_000)
    window.addEventListener('focus', check)
    return () => { clearInterval(timer); window.removeEventListener('focus', check) }
  }, [])
  const through = new Date(day + 'T12:00:00')
  through.setDate(through.getDate() + 7)
  return { today: day, through: localDate(through) }
}
