import { create } from 'zustand'
import type { GeneralChatSummary } from '../shared/ai-chat'
import { localCodexThreadId } from '../shared/codex-tracking'

export type View = 'work-items' | 'asana' | 'projects' | 'conversations' | 'attention' | 'archive' | 'prompts' | 'integrations' | 'settings'

export const viewTitles: Record<View, string> = {
  'work-items': 'Work items', asana: 'My Asana tasks', projects: 'Projects', conversations: 'Codex conversations',
  attention: 'Needs Attention', archive: 'Archive', prompts: 'Prompt library', integrations: 'Integrations', settings: 'Settings'
}

export type ChatTarget = { id: string; title: string }
type ChatContext = { workId?: string; targets?: ChatTarget[]; linkConflict?: boolean; projectLinkConflict?: boolean }
type SectionTab = { kind: 'section'; key: View; title: string }
export type ChatTab = ChatContext & ChatTarget & { kind: 'chat'; key: `codex:${string}`; origin: string }
type ProjectTab = { kind: 'project'; key: `project:${string}`; id: string; title: string }
type GeneralChatTab = { kind: 'general-chat'; key: `general:${string}`; id: string; title: string }
export type WorkspaceTab = SectionTab | ChatTab | ProjectTab | GeneralChatTab

const section = (key: View): SectionTab => ({ kind: 'section', key, title: viewTitles[key] })
const home = section('work-items')

interface Navigation {
  tabs: WorkspaceTab[]
  history: string[]
  position: number
  show: (view: View) => void
  openChat: (chat: ChatTarget, context?: ChatContext) => void
  openGeneralChat: (chat: GeneralChatSummary) => void
  openProject: (project: { id: string; name: string }) => void
  activate: (key: string) => void
  close: (key: string) => void
  move: (direction: -1 | 1) => void
}

export const activeKey = ({ history, position }: Navigation) => history[position]

function visit(state: Navigation, tab: WorkspaceTab) {
  const tabs = state.tabs.some(({ key }) => key === tab.key)
    ? state.tabs.map((current) => current.key === tab.key ? tab : current) : [...state.tabs, tab]
  if (activeKey(state) === tab.key) return { tabs }
  const history = [...state.history.slice(0, state.position + 1), tab.key].slice(-100)
  return { tabs, history, position: history.length - 1 }
}

export const useNavigation = create<Navigation>((set) => ({
  tabs: [home], history: [home.key], position: 0,
  show: (view) => set((state) => visit(state, section(view))),
  openGeneralChat: ({ id, title }) => set((state) => visit(state, { kind: 'general-chat', id, title, key: `general:${id}` })),
  openProject: ({ id, name }) => set((state) => visit(state, { kind: 'project', id, title: name, key: `project:${id}` })),
  openChat: (chat, context) => set((state) => {
    const id = localCodexThreadId(chat.id)
    if (!id) return state
    const key = `codex:${id}` as const
    const current = state.tabs.find((tab): tab is ChatTab => tab.kind === 'chat' && tab.key === key)
    const from = state.tabs.find((tab) => tab.key === activeKey(state))
    const origin = from?.kind === 'chat' ? from.origin : from?.key ?? home.key
    return visit(state, {
      kind: 'chat', id, key, title: current && current.title !== 'Codex chat' && chat.title === 'Codex chat'
        ? current.title : chat.title, origin: current ? current.origin : origin,
      workId: context?.workId ?? current?.workId, targets: context?.targets ?? current?.targets,
      linkConflict: context?.linkConflict ?? current?.linkConflict,
      projectLinkConflict: context?.projectLinkConflict ?? current?.projectLinkConflict
    })
  }),
  activate: (key) => set((state) => {
    const tab = state.tabs.find((tab) => tab.key === key)
    return tab ? visit(state, tab) : state
  }),
  close: (key) => set((state) => {
    const closed = state.tabs.find((tab) => tab.key === key)
    if (!closed || closed.key === home.key) return state
    const tabs = state.tabs.filter((tab) => tab.key !== key)
    const history = state.history.filter((entry) => entry !== key)
    const previous = state.history.slice(0, state.position + 1).filter((entry) => entry !== key)
    const position = Math.max(0, previous.length - 1)
    if (activeKey(state) !== key) return { tabs, history, position }
    const origin = closed.kind === 'chat' ? tabs.find((tab) => tab.key === closed.origin) : undefined
    if (origin && history[position] !== origin.key) {
      return visit({ ...state, tabs, history, position }, origin)
    }
    return { tabs, history: history.length ? history : [home.key], position }
  }),
  move: (direction) => set(({ position, history }) => ({
    position: Math.min(history.length - 1, Math.max(0, position + direction))
  }))
}))
