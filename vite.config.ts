import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/news': {
        target: 'https://api.gdeltproject.org',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/news/, '/api/v2/doc/doc'),
      },
      '/api/ubuntu': {
        target: 'https://ubuntu.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ubuntu/, '/security'),
      },
    },
  },
})
