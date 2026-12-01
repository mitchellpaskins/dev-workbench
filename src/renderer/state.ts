import { create } from 'zustand'
import type { WorkFilter } from './features/work-items/work-items'

type View = 'work-items' | 'asana' | 'conversations' | 'archive' | 'prompts' | 'integrations' | 'settings'
interface UIState {
  view: View
  selectedId: string | null
  search: string
  filter: WorkFilter
  show: (view: View) => void
  select: (id: string | null) => void
  searchFor: (search: string) => void
  filterBy: (filter: WorkFilter) => void
}

export const useUI = create<UIState>((set) => ({
  view: 'work-items',
  selectedId: null,
  search: '',
  filter: 'all',
  show: (view) => set({ view }),
  select: (selectedId) => set({ selectedId }),
  searchFor: (search) => set({ search }),
  filterBy: (filter) => set({ filter })
}))
