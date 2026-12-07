import type { KeyboardEvent } from 'react'

export function sendChatOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
      event.nativeEvent.isComposing || event.defaultPrevented) return

  event.preventDefault()
  if (!event.repeat) event.currentTarget.form?.requestSubmit()
}
