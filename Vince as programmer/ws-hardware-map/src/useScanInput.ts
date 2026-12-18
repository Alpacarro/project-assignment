import { useEffect, useRef } from 'react'
import type React from 'react'

// Keyboard-wedge scanners type a whole barcode in a burst (a few ms per character) and may not send Enter.
// A burst followed by a short pause is submitted automatically; slower hand typing still waits for Enter.
const SCANNER_KEY_GAP_MS = 60
const SCAN_IDLE_MS = 200
const MIN_SCAN_LENGTH = 4

export function useScanInput(onScan: (value: string) => void) {
  const callback = useRef(onScan)
  const state = useRef({ last: 0, fast: 0, slow: 0, timer: 0 })
  useEffect(() => { callback.current = onScan })
  useEffect(() => () => window.clearTimeout(state.current.timer), [])

  const cancel = () => window.clearTimeout(state.current.timer)

  return {
    cancel,
    onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
      const scan = state.current
      if (event.key === 'Enter') { cancel(); return }
      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return
      const now = event.timeStamp
      if (!event.currentTarget.value) { scan.fast = 0; scan.slow = 0 }
      else if (now - scan.last <= SCANNER_KEY_GAP_MS) scan.fast++
      else scan.slow++
      scan.last = now
    },
    onValueChange(value: string) {
      const scan = state.current
      cancel()
      if (!value) { scan.fast = 0; scan.slow = 0; return }
      // Tolerate an occasional hiccup in a scan, but hand typing (mostly slow gaps) never auto-submits.
      const looksScanned = scan.fast >= MIN_SCAN_LENGTH - 1 && scan.slow * 5 <= scan.fast
      if (!looksScanned || value.trim().length < MIN_SCAN_LENGTH) return
      scan.timer = window.setTimeout(() => callback.current(value), SCAN_IDLE_MS)
    },
  }
}
