import { create } from 'zustand'
import type { WorkFilter } from './features/work-items/work-items'

interface UIState {
  selectedId: string | null
  search: string
  filter: WorkFilter
  select: (id: string | null) => void
  searchFor: (search: string) => void
  filterBy: (filter: WorkFilter) => void
}

export const useUI = create<UIState>((set) => ({
  selectedId: null,
  search: '',
  filter: 'all',
  select: (selectedId) => set({ selectedId }),
  searchFor: (search) => set({ search }),
  filterBy: (filter) => set({ filter })
}))
