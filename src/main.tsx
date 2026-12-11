import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/design-system/main.css'
import { App } from '@/app/App'
import { initPwaListener } from '@/app/pwa'

initPwaListener()

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
