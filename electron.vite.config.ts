import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command, mode }) => ({
  main: {
    define: {
      __WORKBENCH_DEVELOPMENT__: JSON.stringify(command === 'serve'),
      __WORKBENCH_DEMO__: JSON.stringify(command === 'serve' && mode === 'demo')
    }
  },
  preload: {
    build: { externalizeDeps: false, rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } } }
  },
  renderer: {
    server: { host: '127.0.0.1' },
    plugins: [
      react(),
      {
        name: 'workbench-content-security-policy',
        apply: 'build',
        transformIndexHtml: () => [{
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: "default-src 'none'; script-src 'self'; style-src 'self'; form-action 'none'; base-uri 'none'"
          },
          injectTo: 'head-prepend'
        }]
      }
    ]
  }
}))
