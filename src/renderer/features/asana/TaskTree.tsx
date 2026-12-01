import type { AsanaRef } from '../../../shared/asana'
import type { AsanaTask } from '../../../shared/domain'
import { sameRef } from '../work-items/work-items'

type Branch = { task: AsanaTask; children: Branch[]; nested: boolean }
const key = (ref: AsanaTask['ref']) => JSON.stringify([ref.scope, ref.id])

function forest(tasks: AsanaTask[]) {
  const keys = new Set(tasks.map(({ ref }) => key(ref)))
  const children = new Map<string, AsanaTask[]>()
  const visited = new Set<string>()
  const parentKey = ({ ref, parent }: AsanaTask) =>
    parent && parent.ref.scope === ref.scope && !sameRef(parent.ref, ref) ? key(parent.ref) : null
  const roots: AsanaTask[] = []
  for (const task of tasks) {
    const parent = parentKey(task)
    if (!parent || !keys.has(parent)) {
      roots.push(task)
      continue
    }
    const siblings = children.get(parent) ?? []
    siblings.push(task)
    children.set(parent, siblings)
  }

  function expand(task: AsanaTask, nested: boolean): Branch {
    const id = key(task.ref)
    visited.add(id)
    const branches: Branch[] = []
    for (const child of children.get(id) ?? []) {
      if (!visited.has(key(child.ref))) branches.push(expand(child, true))
    }
    return { task, nested, children: branches }
  }

  const result = roots.map((task) => expand(task, false))
  for (const task of tasks) {
    if (!visited.has(key(task.ref))) result.push(expand(task, false))
  }
  return result
}

export function TaskTree({ tasks, selected, open }: {
  tasks: AsanaTask[]
  selected: AsanaRef | null
  open: (ref: AsanaTask['ref']) => void
}) {
  function render({ task, children, nested }: Branch) {
    const metadata = [!nested && task.parent && 'Subtask of ' + (task.parent.title || task.parent.ref.id),
      task.project, task.status, task.dueOn && 'Due ' + task.dueOn].filter(Boolean)
    return <li key={key(task.ref)}>
      <button type="button" className="work-row" aria-pressed={sameRef(selected, task.ref)} onClick={() => open(task.ref)}>
        <span>{task.title}</span>
        {metadata.length > 0 && <small>{metadata.join(' · ')}</small>}
      </button>
      {children.length > 0 && <details className="asana-branches" open>
        <summary>{children.length} {children.length === 1 ? 'subtask' : 'subtasks'}</summary>
        <ul>{children.map(render)}</ul>
      </details>}
    </li>
  }
  return <ul>{forest(tasks).map(render)}</ul>
}
