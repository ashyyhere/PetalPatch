import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

async function renderApp() {
  const root = createRoot(document.getElementById('root')!)
  if (import.meta.env.DEV && window.location.pathname === '/__shadertoy-test') {
    const { default: ShaderTest } = await import('./ShaderTest.tsx')
    root.render(<StrictMode><ShaderTest /></StrictMode>)
    return
  }

  const { default: App } = await import('./App.tsx')
  root.render(<StrictMode><App /></StrictMode>)
}

void renderApp()
