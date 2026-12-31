import * as React from "react"

/**
 * Dialogs opened from a button's onClick (not a Radix Trigger) lose focus on close: Radix returns it
 * to the trigger, and there isn't one. This remembers what had focus when the dialog opened and puts
 * focus back there on close, if it's still on the page. A caller's own onCloseAutoFocus runs first
 * and can opt out with preventDefault.
 */
export function useReturnFocus({ onOpenAutoFocus, onCloseAutoFocus }) {
  const opener = React.useRef(null)
  return {
    onOpenAutoFocus: (event) => {
      const active = document.activeElement
      opener.current = active && active !== document.body ? active : null
      onOpenAutoFocus?.(event)
    },
    onCloseAutoFocus: (event) => {
      onCloseAutoFocus?.(event)
      if (event.defaultPrevented) return
      const el = opener.current
      opener.current = null
      if (el?.isConnected) {
        event.preventDefault()
        el.focus()
      }
    },
  }
}
