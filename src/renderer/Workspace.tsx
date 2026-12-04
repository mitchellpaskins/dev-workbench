import { createContext, useContext, useId, type ReactNode } from 'react'
import { Splitter } from './features/settings/Splitter'
import { activeKey, useNavigation, type ChatTarget } from './navigation'

type PaneSettings = { visible: boolean; width: number; max: number; pending: boolean;
  preview: (width: number | null) => void; commit: (width: number) => void }
export const ContextPaneSettings = createContext<PaneSettings | null>(null)

export function ContextView({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) {
  const id = useId()
  const settings = useContext(ContextPaneSettings)
  if (!settings) throw new Error('ContextView must be inside the workspace shell')
  const { visible, width, max, pending, preview, commit } = settings
  return <div className="context-view" data-sidebar={visible ? 'shown' : 'hidden'}>
    <aside id={id} className="context-sidebar" aria-label="Contextual navigation" hidden={!visible}>{sidebar}</aside>
    {visible && <Splitter preference="sidebarWidth" panelId={id} label="Resize sidebar" width={width} maxWidth={max}
      pending={pending} preview={preview} commit={commit} />}
    <div className="context-content">{children}</div>
  </div>
}

export function WorkspaceTabs({ chatTitles, projectTitles, generalChatTitles }: {
  chatTitles: Map<string, ChatTarget>; projectTitles: Map<string, string>; generalChatTitles: Map<string, string>
}) {
  const { tabs, history, position, activate, close, move } = useNavigation()
  const selected = history[position]
  return <div className="workspace-toolbar">
    <div className="workspace-history" aria-label="Navigation history">
      <button className="icon-action" type="button" title="Go back" aria-label="Go back" disabled={position === 0}
        onClick={() => move(-1)}>‹</button>
      <button className="icon-action" type="button" title="Go forward" aria-label="Go forward" disabled={position >= history.length - 1}
        onClick={() => move(1)}>›</button>
    </div>
    <div className="workspace-tabs" role="tablist" aria-label="Workspace tabs">
      {tabs.map((tab) => {
        const title = (tab.kind === 'chat' ? chatTitles.get(tab.id)?.title
          : tab.kind === 'project' ? projectTitles.get(tab.id) : tab.kind === 'general-chat' ? generalChatTitles.get(tab.id) : undefined) ?? tab.title
        return <div className="workspace-tab" key={tab.key} data-current={selected === tab.key || undefined}>
        <button type="button" role="tab" id={'tab-' + tab.key} aria-selected={selected === tab.key}
          aria-controls={'panel-' + tab.key} tabIndex={selected === tab.key ? 0 : -1} title={title}
          onClick={() => activate(tab.key)} onKeyDown={(event) => {
            const index = tabs.findIndex(({ key }) => key === tab.key)
            const target = event.key === 'ArrowLeft' ? tabs.at(index - 1)
              : event.key === 'ArrowRight' ? tabs[(index + 1) % tabs.length]
                : event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1) : null
            if (target) {
              event.preventDefault()
              activate(target.key)
              document.getElementById('tab-' + target.key)?.focus()
            } else if (event.key === 'Delete' && tab.key !== 'work-items') {
              event.preventDefault()
              close(tab.key)
              document.getElementById('tab-' + activeKey(useNavigation.getState()))?.focus()
            }
          }}>{title}</button>
        {tab.key !== 'work-items' && <button className="icon-action tab-close" type="button" tabIndex={-1}
          title={'Close ' + title + ' tab'} aria-label={'Close ' + title + ' tab'} onClick={() => {
            close(tab.key)
            document.getElementById('tab-' + activeKey(useNavigation.getState()))?.focus()
          }}>×</button>}
        </div>
      })}
    </div>
  </div>
}
