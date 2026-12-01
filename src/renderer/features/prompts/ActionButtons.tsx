import type { ReactNode } from 'react'
import { promptActions, type PromptAction } from '../../../shared/prompt-actions'

export function PromptActionButtons({ onChoose, children }: { onChoose: (action: PromptAction) => void; children?: ReactNode }) {
  return <div className="button-group" aria-label="Prompt shortcuts">
    {(Object.keys(promptActions) as PromptAction[]).map((action) =>
      <button type="button" className="action" key={action} onClick={() => onChoose(action)}>
        {promptActions[action].label}
      </button>)}
    {children}
  </div>
}
