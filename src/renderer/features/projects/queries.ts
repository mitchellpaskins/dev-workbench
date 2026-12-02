import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ProjectReply, ProjectRequest } from '../../../shared/projects'

export const projectsKey = ['projects'] as const
const detailsKey = (id: string) => ['project-details', id] as const

export function useProjects() {
  return useQuery({ queryKey: projectsKey, queryFn: async () => {
    const result = await window.workbench.projects({ action: 'list' })
    if (result.status !== 'list') throw new Error('Could not load projects.')
    return result.projects
  } })
}

export function useProjectDetails(id: string | undefined) {
  return useQuery({ queryKey: detailsKey(id ?? ''), enabled: Boolean(id), queryFn: async () => {
    if (!id) throw new Error('Select a project.')
    const result = await window.workbench.projects({ action: 'details', projectId: id })
    if (result.status !== 'details') throw new Error('Could not load this project.')
    return result.contents
  } })
}

const messages: Partial<Record<ProjectReply['status'], string>> = {
  assigned: 'This work item already belongs to another project. Remove it there first.',
  conflict: 'This project changed. Refresh the details and try again.',
  unavailable: 'This action is unavailable for the selected project.',
  'file-error': 'Could not use this resource. Check that it is still available.',
  'file-too-large': 'Attachments can be up to 50 MB. Link to the original file to keep it in place.'
}

export function useProjectActions() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (request: ProjectRequest) => {
      const reply = await window.workbench.projects(request)
      if (reply.status === 'ok' || reply.status === 'saved' || reply.status === 'cancelled') return reply
      throw new Error(messages[reply.status] ?? 'Could not complete the project action.')
    },
    onSettled: async (_reply, _error, request) => {
      if (request.action === 'open-resource') return
      const id = 'projectId' in request ? request.projectId : 'previous' in request ? request.previous?.id : undefined
      await Promise.all([
        client.invalidateQueries({ queryKey: projectsKey }),
        id ? client.invalidateQueries({ queryKey: detailsKey(id) }) : undefined
      ])
    }
  })
}
