import { z } from 'zod'
import {
  asanaGid, type AsanaRef, type AsanaTaskDetail, type AsanaUpdate, type AsanaWorkflow
} from '../../../shared/asana'
import type { AsanaTask } from '../../../shared/domain'
import { AsanaError, type AsanaHttp } from './http'

const named = z.object({ gid: asanaGid, name: z.string() })
const idOnly = z.object({ gid: asanaGid })
const inputEnum = named.extend({ enabled: z.boolean().optional() })
const field = named.extend({
  resource_subtype: z.string().nullish(), type: z.string().nullish(),
  display_value: z.string().nullish(), enabled: z.boolean().optional(),
  is_value_read_only: z.boolean().optional(),
  text_value: z.string().nullish(), enum_value: named.nullish(),
  multi_enum_values: named.array().nullish(), enum_options: inputEnum.array().nullish()
})
const membership = z.object({ project: named.nullish(), section: named.nullish() })
const task = named.extend({
  completed: z.boolean(),
  parent: idOnly.extend({ name: z.string().nullish() }).nullish(),
  due_on: z.iso.date().nullish(), due_at: z.iso.datetime({ offset: true }).nullish(),
  workspace: idOnly.nullish(), assignee: named.nullish(),
  projects: named.array().nullish(), memberships: membership.array().nullish(),
  custom_fields: field.array().nullish(), notes: z.string().nullish(), permalink_url: z.string().nullish()
})
const story = z.object({
  gid: asanaGid, resource_subtype: z.string(), text: z.string().nullish(),
  created_at: z.iso.datetime({ offset: true }), created_by: named.nullish()
})
const settingsField = z.object({ custom_field: field.nullish() })

const compactFields = [
  'gid', 'name', 'completed', 'due_on', 'due_at', 'workspace.gid', 'permalink_url', 'parent.gid', 'parent.name',
  'projects.gid', 'projects.name', 'memberships.project.gid', 'memberships.project.name',
  'memberships.section.gid', 'memberships.section.name',
  'custom_fields.gid', 'custom_fields.name', 'custom_fields.resource_subtype', 'custom_fields.display_value',
  'custom_fields.enum_value.gid', 'custom_fields.enum_value.name',
  'custom_fields.multi_enum_values.gid', 'custom_fields.multi_enum_values.name'
].join(',')
const detailFields = compactFields + ',notes,assignee.gid,assignee.name,custom_fields.text_value,custom_fields.enabled,custom_fields.is_value_read_only'

const kindOf = (value: z.infer<typeof field>) => value.resource_subtype ?? value.type ?? 'unknown'
const projectMemberships = (raw: z.infer<typeof task>) => {
  const memberships = new Map((raw.projects ?? []).map((project) => [project.gid, { project, section: null as z.infer<typeof named> | null }]))
  for (const { project, section } of raw.memberships ?? []) {
    if (project) memberships.set(project.gid, { project, section: section ?? null })
  }
  return [...memberships.values()]
}
const values = (value: z.infer<typeof field>) => value.enum_value ? [value.enum_value] : value.multi_enum_values ?? []

export function taskPermalink(id: string, provided?: string | null): string {
  if (provided) {
    try {
      const url = new URL(provided)
      if (url.origin === 'https://app.asana.com' && !url.username && !url.password) return url.href
    } catch {
      // Use the stable task route when Asana omits or returns an invalid permalink.
    }
  }
  return 'https://app.asana.com/0/0/' + encodeURIComponent(id)
}

function acceptanceCriteria(raw: z.infer<typeof task>) {
  const custom = raw.custom_fields?.find(({ name }) => /^acceptance criteria$/i.test(name.trim()))
  const text = custom?.text_value?.trim() || custom?.display_value?.trim()
  if (text) return text
  const lines = raw.notes?.split(/\r?\n/) ?? []
  const index = lines.findIndex((line) => /^(?:\s*#{1,6}\s+)?\s*acceptance criteria\s*(?::|$)/i.test(line))
  if (index < 0) return undefined
  const next = lines.findIndex((line, position) => position > index && /^\s*#{1,6}\s+/.test(line))
  const inline = lines[index].replace(/^(?:\s*#{1,6}\s+)?\s*acceptance criteria\s*:?\s*/i, '')
  return [inline, ...lines.slice(index + 1, next < 0 ? undefined : next)].join('\n').trim() || undefined
}

function summary(raw: z.infer<typeof task>, scope: string): AsanaTask {
  const memberships = projectMemberships(raw)
  const projectNames = [...new Set(memberships.map(({ project }) => project.name))]
  const sectionNames = memberships.flatMap(({ section }) => section ? [section.name] : [])
  const customStatusNames = (raw.custom_fields ?? []).flatMap((entry) =>
    values(entry).map(({ name }) => entry.name + ' · ' + name))
  const primaryStatus = raw.custom_fields?.find((entry) =>
    /^status$/i.test(entry.name.trim()) && values(entry).length > 0)
  return {
    ref: { id: raw.gid, scope },
    title: raw.name,
    project: projectNames[0] ?? null,
    projectNames,
    status: (primaryStatus ? values(primaryStatus).map(({ name }) => name).join(', ') : sectionNames[0]) ?? null,
    statusNames: [...new Set([...sectionNames, ...customStatusNames])],
    dueOn: raw.due_on ?? raw.due_at?.slice(0, 10) ?? null,
    completed: raw.completed,
    parent: raw.parent ? { ref: { scope, id: raw.parent.gid }, title: raw.parent.name ?? '' } : null,
    url: taskPermalink(raw.gid, raw.permalink_url)
  }
}

function detail(raw: z.infer<typeof task>, scope: string): AsanaTaskDetail {
  return {
    ...summary(raw, scope),
    dueAt: raw.due_at ? new Date(raw.due_at).toISOString() : null,
    description: raw.notes ?? undefined,
    acceptanceCriteria: acceptanceCriteria(raw),
    memberships: projectMemberships(raw),
    assignee: raw.assignee ?? null,
    fields: (raw.custom_fields ?? []).map((entry) => ({
      gid: entry.gid, name: entry.name, display: entry.display_value ?? null,
      kind: kindOf(entry), values: values(entry),
      editable: entry.enabled !== false && entry.is_value_read_only !== true
    }))
  }
}

export function asanaClient(api: ReturnType<AsanaHttp['using']>) {
  const workspaces = () => api.all('workspaces', named, { opt_fields: 'gid,name' })

  async function get(ref: AsanaRef) {
    const raw = await api.one('tasks/' + ref.id, task, { opt_fields: detailFields })
    if (raw.gid !== ref.id || raw.workspace?.gid !== ref.scope) {
      throw new AsanaError('This task is outside the selected Asana workspace.')
    }
    return detail(raw, ref.scope)
  }

  async function workflow(current: AsanaTaskDetail, projectId: string): Promise<AsanaWorkflow> {
    const membership = current.memberships.find(({ project }) => project.gid === projectId)
    if (!membership) throw new AsanaError('This task does not belong to that project.')
    const [sections, fields] = await Promise.allSettled([
      api.all('projects/' + projectId + '/sections', named, { opt_fields: 'gid,name' }),
      api.all('projects/' + projectId + '/custom_field_settings', settingsField, {
        opt_fields: 'custom_field.gid,custom_field.name,custom_field.resource_subtype,custom_field.enum_options.gid,custom_field.enum_options.name,custom_field.enum_options.enabled'
      })
    ])
    const editable = fields.status === 'fulfilled' ? fields.value.flatMap<AsanaWorkflow['fields'][number]>(({ custom_field: entry }) => {
      if (!entry || !current.fields.some(({ gid, editable }) => gid === entry.gid && editable)) return []
      const kind = kindOf(entry)
      if (kind !== 'enum' && kind !== 'multi_enum') return []
      return [{
        gid: entry.gid, name: entry.name, kind,
        options: (entry.enum_options ?? []).filter(({ enabled }) => enabled === true).map(({ gid, name }) => ({ gid, name }))
      }]
    }) : []
    return {
      project: membership.project,
      sections: sections.status === 'fulfilled' ? sections.value : [],
      fields: editable,
      unavailable: [...(sections.status === 'rejected' ? ['Project sections'] : []),
        ...(fields.status === 'rejected' ? ['Workflow fields'] : [])]
    }
  }

  return {
    async identify() {
      const [user, choices] = await Promise.all([
        api.one('users/me', named, { opt_fields: 'gid,name' }), workspaces()
      ])
      return { user, workspaces: choices }
    },
    workspaces,
    async assigned(scope: string) {
      const results = await api.all('tasks', task, {
        assignee: 'me', workspace: scope, completed_since: 'now', opt_fields: compactFields
      })
      return results.filter(({ workspace, completed }) => !completed && (!workspace || workspace.gid === scope))
        .map((row) => summary(row, scope))
    },
    get,
    async resolveTask(id: string) {
      const raw = await api.one('tasks/' + id, idOnly.extend({ workspace: idOnly.nullish() }), { opt_fields: 'gid,workspace.gid' })
      return raw.gid === id && raw.workspace ? { id, scope: raw.workspace.gid } : null
    },
    async subtasks(ref: AsanaRef) {
      await get(ref)
      const children = await api.all('tasks/' + ref.id + '/subtasks', named.extend({
        completed: z.boolean(), workspace: idOnly.nullish()
      }), { opt_fields: 'gid,name,completed,workspace.gid' })
      return children.filter(({ completed, workspace }) => !completed && (!workspace || workspace.gid === ref.scope))
        .map(({ gid, name }) => ({ gid, name }))
    },
    workflow,
    async comments(ref: AsanaRef) {
      await get(ref)
      const entries = await api.all('tasks/' + ref.id + '/stories', story, {
        opt_fields: 'gid,text,created_at,created_by.gid,created_by.name,resource_subtype'
      })
      return entries.filter(({ resource_subtype }) => resource_subtype === 'comment_added').map((entry) => ({
        gid: entry.gid, author: entry.created_by?.name ?? 'Unknown author',
        text: entry.text ?? '', createdAt: new Date(entry.created_at).toISOString()
      }))
    },
    async comment(ref: AsanaRef, text: string) {
      await get(ref)
      await api.write('tasks/' + ref.id + '/stories', 'POST', { text })
    },
    assignees: (scope: string) => api.all('users', named, { workspace: scope, opt_fields: 'gid,name' }),
    async update(ref: AsanaRef, update: AsanaUpdate) {
      const current = await get(ref)
      const path = 'tasks/' + ref.id
      switch (update.kind) {
        case 'completed':
          await api.write(path, 'PUT', { completed: update.value })
          break
        case 'due':
          await api.write(path, 'PUT', update.value === null && current.dueAt ? { due_at: null } : { due_on: update.value })
          break
        case 'assignee':
          if (update.value) {
            await api.one('workspaces/' + ref.scope + '/users/' + update.value, idOnly, { opt_fields: 'gid' })
          }
          await api.write(path, 'PUT', { assignee: update.value })
          break
        case 'section': {
          const { sections } = await workflow(current, update.project)
          if (!sections.some(({ gid }) => gid === update.value)) throw new AsanaError('That section is unavailable for this project.')
          await api.write('sections/' + update.value + '/addTask', 'POST', { task: ref.id })
          break
        }
        case 'field': {
          const { fields } = await workflow(current, update.project)
          const selected = fields.find(({ gid }) => gid === update.field)
          const choices = [...new Set(update.values)]
          if (!selected || (selected.kind === 'enum' && choices.length > 1) ||
            !choices.every((value) => selected.options.some(({ gid }) => gid === value))) {
            throw new AsanaError('That workflow field or option is unavailable for this project.')
          }
          const value = selected.kind === 'enum' ? choices[0] ?? null : choices
          await api.write(path, 'PUT', { custom_fields: { [update.field]: value } })
          break
        }
      }
      try {
        return await get(ref)
      } catch {
        throw new AsanaError('Asana accepted the change. The updated task could not be loaded. Refresh before editing again.')
      }
    }
  }
}
