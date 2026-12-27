/** Whether nothing useful has the focus: the control that had it is gone, or disabled (the browser lets go of it a moment later). */
export function isFocusLost(): boolean {
  const active = document.activeElement
  return active === null || active === document.body || active.matches(':disabled')
}

/** With a mouse and a keyboard, a text field can take the focus on its own; on touch it would open the keyboard over the page. */
export function hasMouseAndKeyboard(): boolean {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches
}
