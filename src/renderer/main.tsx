import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { WorkbenchBridge } from '../shared/ipc'
import { App } from './App'
import './styles.css'

declare global {
  interface Window { workbench: WorkbenchBridge }
}

const queryClient = new QueryClient({
  // The renderer talks to local IPC. Main handles network failures and cached provider data.
  defaultOptions: {
    queries: { staleTime: 30_000, retry: false, networkMode: 'always' },
    mutations: { networkMode: 'always' }
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>
)
