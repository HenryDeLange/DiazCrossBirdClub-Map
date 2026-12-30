import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './main.css'
import { registerPwaServiceWorker } from './pwa/pwaUpdate'
import { initializePwaInstallPrompt } from './pwa/usePwaInstall'
import { applyThemePreference, getStoredThemePreference } from './theme/theme'

applyThemePreference(getStoredThemePreference())
registerPwaServiceWorker()
initializePwaInstallPrompt()
enableTouchPressFeedback()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

function enableTouchPressFeedback() {
  let pressedControl: Element | null = null
  let pressedPointerId: number | null = null

  const clearPressedControl = (event?: PointerEvent) => {
    if (event && pressedPointerId !== event.pointerId) {
      return
    }

    pressedControl?.removeAttribute('data-pressed')
    pressedControl = null
    pressedPointerId = null
  }

  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || !event.isPrimary || !(event.target instanceof Element)) {
      return
    }

    const control = event.target.closest('button, a, [role="button"]')
    if (!control || control.hasAttribute('disabled') || control.getAttribute('aria-disabled') === 'true') {
      return
    }

    clearPressedControl()
    pressedControl = control
    pressedPointerId = event.pointerId
    control.setAttribute('data-pressed', 'true')
  }, { capture: true, passive: true })
  window.addEventListener('pointerup', clearPressedControl, { capture: true, passive: true })
  window.addEventListener('pointercancel', clearPressedControl, { capture: true, passive: true })
  window.addEventListener('blur', () => clearPressedControl())
}
