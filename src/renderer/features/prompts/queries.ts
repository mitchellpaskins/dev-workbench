import { useQuery } from '@tanstack/react-query'

const promptKey = ['prompt-library'] as const

export function usePromptLibrary(enabled = true) {
  return useQuery({ queryKey: promptKey, enabled, queryFn: () => window.workbench.listPrompts() })
}
