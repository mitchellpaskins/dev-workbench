import { randomUUID } from 'node:crypto'
import { rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import type { CodexTransferReply, CodexTransferRequest } from '../../shared/codex-transfer'
import type { AsanaTask, WorkItem } from '../../shared/domain'
import { asanaRef } from '../../shared/asana'
import type { WorkspaceStore } from '../database/work-items'
import { taskPermalink } from '../integrations/asana/client'
import type { codexDesktop } from '../integrations/codex/desktop'
import type { codexLive } from '../integrations/codex/live'
import type { TransferHistory } from '../integrations/codex/transfer-history'

type Desktop = ReturnType<typeof codexDesktop>
type Live = ReturnType<typeof codexLive>
type Source = { id: string; workId?: string }
type Metadata = Extract<CodexTransferReply, { status: 'context' }>

const shorten = (value: string, length: number) => value.length > length ? value.slice(0, length - 1) + '…' : value
const oneLine = (value: string) => value.replace(/\s+/gu, ' ').trim()

async function savePrivate(path: string, text: string) {
  if (!isAbsolute(path)) throw new Error('Invalid save destination')
  const temporary = join(dirname(path), '.workbench-transcript-' + randomUUID())
  try {
    await writeFile(temporary, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

function draftPrompt(context: Metadata, transcript: string, next: string) {
  const open = context.checklist.filter(({ done }) => !done)
  return [
    'Continue this work from Workbench. Read the local transcript at ' + JSON.stringify(transcript) + ' before making changes.',
    (context.workId ? 'Work item: ' : 'Chat: ') + shorten(oneLine(context.title), 180),
    context.ticket && 'Asana: ' + shorten(oneLine(context.ticket), 300),
    context.branch && 'Branch: ' + shorten(oneLine(context.branch), 180),
    context.checklist.length > 0 && 'Checklist: ' + open.length + ' open of ' + context.checklist.length +
      (open.length ? '\n' + open.slice(0, 4).map(({ text }) => '- ' + shorten(oneLine(text), 125)).join('\n') : ''),
    'Next action: ' + (next || 'Review the handoff, summarise the current state, and continue the next unfinished task.')
  ].filter(Boolean).join('\n\n')
}

export function desktopTransfer(options: {
  store: WorkspaceStore
  desktop: Desktop
  sourceDesktop: () => Desktop
  live: () => Live
  readTicket: (item: WorkItem) => Promise<AsanaTask | null>
  choosePath: (name: string) => Promise<string | null>
}) {
  const exporting = new Set<string>()
  const isSameRef = (id: string, ref: { scope: string; id: string }) => ref.scope === 'local' && ref.id.toLowerCase() === id

  function getItem(source: Source) {
    const match = (item: WorkItem) => item.conversations.some((ref) => isSameRef(source.id, ref))
    if (source.workId) {
      const item = options.store.find(source.workId)
      return item && match(item) ? item : null
    }
    const matches = options.store.list().filter(match)
    return matches.length === 1 ? matches[0] : null
  }

  async function inspect(source: Source, item: WorkItem | null) {
    const live = options.live()
    const originalDesktop = options.sourceDesktop()
    const [current, savedInDesktop, savedInSource, task] = await Promise.all([
      live.transferMetadata(source.id),
      options.desktop.session(source.id).catch(() => null),
      originalDesktop === options.desktop ? Promise.resolve(null) : originalDesktop.session(source.id).catch(() => null),
      item?.asana ? options.readTicket(item).catch(() => null) : Promise.resolve(null)
    ])
    if (!current && !savedInDesktop && !savedInSource && !item) return null
    const worktree = options.store.chatWorktree(source.id)
    const resolved = worktree ? (worktree.removed ? null : worktree.cwd)
      : current?.cwd ?? savedInSource?.cwd ?? savedInDesktop?.cwd ?? item?.repository?.path
    const workspace = resolved && isAbsolute(resolved) && (await stat(resolved).catch(() => null))?.isDirectory() ? resolved : null
    const checklist = item ? options.store.checklist({
      action: 'list', owner: item.asana ? { kind: 'asana', ...item.asana } : { kind: 'work-item', scope: 'local', id: item.id }
    }).items.map(({ text, done }) => ({ text, done })) : []
    const sourceWorkspace = current?.cwd ?? savedInSource?.cwd
    const ticket = asanaRef.safeParse(item?.asana)
    const context: Metadata = {
      status: 'context', desktopAvailable: options.desktop.available(),
      sameChat: Boolean(savedInDesktop && (!sourceWorkspace || sourceWorkspace === savedInDesktop.cwd)),
      busy: current?.busy ?? false,
      title: task?.title ?? item?.title ?? current?.title ?? 'Codex chat ' + source.id.slice(0, 8),
      workspace, branch: worktree?.branch ?? current?.branch ?? savedInSource?.branch ?? savedInDesktop?.branch ??
        (item?.repository?.branches.length === 1 ? item.repository.branches[0] : null),
      workId: item?.id, ticket: ticket.success ? taskPermalink(ticket.data.id, task?.url)
        : item?.asana ? 'Task ' + item.asana.id : null, checklist
    }
    return { context, task, live, originalDesktop }
  }

  async function history(live: Live, reader: Desktop, id: string): Promise<TransferHistory | null> {
    const result = await live.transferHistory(id)
    if (result?.sections.length) return result
    const sourceHistory = await reader.savedHistory(id).catch(() => null)
    const fallback = sourceHistory?.messages.length || reader === options.desktop ? sourceHistory
      : await options.desktop.savedHistory(id).catch(() => null) ?? sourceHistory
    if (fallback) return {
      sections: fallback.messages.map(({ role, text }) => '### ' + (role === 'user' ? 'You' : 'Codex') + '\n\n' + text),
      partial: true
    }
    return result && !result.partial ? result : null
  }

  return async (request: CodexTransferRequest): Promise<CodexTransferReply> => {
    const source = { id: request.id.toLowerCase(), workId: request.workId }
    const item = getItem(source)
    if (source.workId && !item) return { status: 'conflict' }
    if (request.action === 'link') {
      const destination = request.destination.toLowerCase()
      if (!item || destination === source.id) return { status: 'conflict' }
      if (item.conversations.some((ref) => isSameRef(destination, ref))) return { status: 'linked', item }
      if (options.store.isArchived({ kind: 'work-item', scope: 'local', id: item.id })) return { status: 'conflict' }
      const linked = options.store.update({ id: item.id, updatedAt: item.updatedAt }, {
        ...item, conversations: [...item.conversations, { scope: 'local', id: destination, role: 'general' }]
      })
      return linked ? { status: 'linked', item: linked } : { status: 'conflict' }
    }
    if (request.action === 'export-draft' && exporting.has(source.id)) return { status: 'busy' }
    if (request.action === 'export-draft') exporting.add(source.id)
    try {
      const details = await inspect(source, item)
      if (!details) return { status: 'not-found' }
      const { context, task, live, originalDesktop } = details
      if (request.action === 'inspect') return context
      if (context.busy) return { status: 'busy' }
      if (request.action === 'open-existing') {
        if (!context.sameChat) return { status: 'not-found' }
        const result = await options.desktop.handoff({ kind: 'existing', id: source.id })
        return { status: result === 'opened' ? 'opened' : 'unavailable' }
      }

      const path = await options.choosePath('workbench-handoff-' + source.id.slice(0, 8) + '.md')
      if (!path) return { status: 'cancelled' }
      if ((await live.transferMetadata(source.id))?.busy) return { status: 'busy' }
      const transcript = await history(live, originalDesktop, source.id)
      if (!transcript) return { status: 'history-unavailable' }
      const document = [
        '# Workbench handoff',
        'Original chat: ' + source.id,
        context.title,
        context.ticket && 'Asana: ' + context.ticket,
        context.workspace && 'Workspace: ' + context.workspace,
        context.branch && 'Branch: ' + context.branch,
        task?.description && '## Task description\n\n' + task.description,
        task?.acceptanceCriteria && '## Acceptance criteria\n\n' + task.acceptanceCriteria,
        item?.notes && '## Workbench notes\n\n' + item.notes,
        context.checklist.length > 0 && '## Checklist\n\n' + context.checklist.map(({ text, done }) => '- [' + (done ? 'x' : ' ') + '] ' + text).join('\n'),
        request.nextAction && '## Next action\n\n' + request.nextAction,
        '## Saved transcript',
        transcript.partial && 'This export contains a bounded excerpt of the available history.',
        transcript.sections.length ? transcript.sections.join('\n\n') : 'The chat has no saved messages yet.'
      ].filter(Boolean).join('\n\n') + '\n'
      try {
        await savePrivate(path, document)
      } catch {
        return { status: 'save-failed' }
      }
      const prompt = draftPrompt(context, path, request.nextAction)
      const current = await live.transferMetadata(source.id)
      const opened = !current?.busy && await options.desktop.handoff({
        kind: 'new-draft', prompt, path: context.workspace ?? undefined
      }) === 'opened'
      return { status: 'exported', path, opened, prompt, partial: transcript.partial }
    } finally {
      exporting.delete(source.id)
    }
  }
}
