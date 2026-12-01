export const workspace = { gid: '100', name: 'Engineering' }
export const secondWorkspace = { gid: '101', name: 'Research' }
export const user = { gid: '200', name: 'Taylor Fixture' }
export const otherUser = { gid: '201', name: 'Alex Fixture' }
export const project = { gid: '300', name: 'Platform' }
export const currentSection = { gid: '400', name: 'Backlog' }
export const nextSection = { gid: '401', name: 'Validation' }
export const statusField = { gid: '500', name: 'Delivery phase' }
export const statusStarting = { gid: '501', name: 'Queued' }
export const statusNext = { gid: '502', name: 'Review' }
export const disabledOption = { gid: '503', name: 'Old status' }
export const active = { scope: workspace.gid, id: '600' }
export const child = { scope: workspace.gid, id: '602' }
export const finished = { scope: workspace.gid, id: '601' }
export const fixtureToken = 'synthetic-asana-token'

export function createAsanaApi() {
  const calls: { url: URL; method: string; data: Record<string, unknown> | undefined }[] = []
  const task = {
    gid: active.id, name: 'Validate retrieval windows', workspace,
    assignee: user as typeof user | null, due_on: '2026-12-04' as string | null,
    due_at: null as string | null, completed: false, projects: [project],
    memberships: [{ project, section: currentSection }],
    notes: 'Coordinate the deployment.\n\n## Acceptance criteria\n- Verify both paths.\n\n## Rollout\nUse a fixture.',
    permalink_url: 'https://app.asana.com/0/300/600',
    custom_fields: [{ ...statusField, resource_subtype: 'enum', enum_value: statusStarting }]
  }
  const old = { ...task, gid: finished.id, name: 'Complete baseline', completed: true, due_on: null }
  const subtask = { ...task, gid: child.id, name: 'Review recovery checks', parent: { gid: task.gid, name: task.name } }
  const comments = [{
    gid: '700', resource_subtype: 'comment_added', text: 'Synthetic review comment.',
    created_at: '2026-12-01T10:00:00.000Z', created_by: otherUser
  }]
  let limitOnTaskSecondPage = false
  const response = (data: unknown) => Response.json({ data })
  const page = (data: unknown[], offset?: string) => Response.json({ data, next_page: offset
    ? { offset, uri: 'https://example.invalid/never-follow' } : null })

  const fetchFixture: typeof fetch = async (value, init) => {
    const url = new URL(String(value))
    const path = url.pathname.replace('/api/1.0/', '')
    const method = init?.method ?? 'GET'
    const data = init?.body ? JSON.parse(String(init.body)).data : undefined
    calls.push({ url, method, data })
    if (url.origin !== 'https://app.asana.com') throw new Error('Unexpected origin')
    if (new Headers(init?.headers).get('Authorization') !== 'Bearer ' + fixtureToken) return new Response(null, { status: 401 })

    if (path === 'users/me') return response(user)
    if (path === 'workspaces') return url.searchParams.has('offset') ? page([secondWorkspace]) : page([workspace], 'more-workspaces')
    if (path === 'tasks') {
      if (url.searchParams.get('assignee') !== 'me' || url.searchParams.get('completed_since') !== 'now') throw new Error('Incorrect scope for assigned tasks')
      if (url.searchParams.get('workspace') === secondWorkspace.gid) return page([])
      if (url.searchParams.get('offset') !== 'more-tasks') return page(task.assignee?.gid === user.gid ? [task] : [], 'more-tasks')
      if (limitOnTaskSecondPage) return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
      return page([old, subtask])
    }
    if (path === 'tasks/' + active.id) {
      if (method === 'GET') return response(task)
      if (typeof data.completed === 'boolean') task.completed = data.completed
      if ('due_on' in data) task.due_on = data.due_on
      if ('due_at' in data) task.due_at = data.due_at
      if ('assignee' in data) task.assignee = data.assignee === user.gid ? user : data.assignee === otherUser.gid ? otherUser : null
      if (data.custom_fields) task.custom_fields[0].enum_value = data.custom_fields[statusField.gid] === statusNext.gid ? statusNext : statusStarting
      return response(task)
    }
    if (path === 'tasks/' + active.id + '/subtasks') return page([subtask, old])
    if (path === 'tasks/' + child.id) return response(subtask)
    if (path === 'tasks/' + finished.id) return response(old)
    if (path === 'tasks/' + active.id + '/stories') {
      if (method === 'POST') {
        const added = { ...comments[0], gid: String(700 + comments.length), text: String(data.text), created_by: user }
        comments.push(added)
        return response(added)
      }
      return page([...comments, { ...comments[0], gid: '799', resource_subtype: 'assigned', text: 'Synthetic status event.' }])
    }
    if (path === 'users') return url.searchParams.has('offset') ? page([otherUser]) : page([user], 'more-users')
    if (path === 'workspaces/' + workspace.gid + '/users/' + otherUser.gid) return response(otherUser)
    if (path === 'projects/' + project.gid + '/sections') return page([currentSection, nextSection])
    if (path === 'projects/' + project.gid + '/custom_field_settings') {
      return page([{ custom_field: { ...statusField, resource_subtype: 'enum',
        enum_options: [{ ...statusStarting, enabled: true }, { ...statusNext, enabled: true }, { ...disabledOption, enabled: false }]
      } }])
    }
    if (path === 'sections/' + nextSection.gid + '/addTask') {
      task.memberships[0].section = nextSection
      return response({})
    }
    return new Response(null, { status: 404 })
  }
  return { fetch: fetchFixture, calls, task, limit: () => { limitOnTaskSecondPage = true } }
}
