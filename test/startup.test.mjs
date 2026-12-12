// Start-up: elements already in the page's first HTML when the bundle runs, as
// with a deferred script. Every attribute must be ready to wire by then.
import { test } from 'node:test'
import assert from 'node:assert/strict'

globalThis.helmTestBody = `
  <a id="top" href="#" h-scroll-up>Top</a>
  <button id="k" h-key="n">New</button>
  <details id="d" h-dismiss open><summary>Menu</summary><a role="menuitem" href="#">Item</a></details>`
const { window, $ } = await import('./harness.mjs')

test('start-up: elements in the first HTML are wired, and the listeners after them still register', () => {
  assert.equal($('#k').getAttribute('aria-keyshortcuts'), 'n', 'h-key was wired at start-up')
  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert.equal($('#d').hasAttribute('open'), false, 'Escape closes an h-dismiss menu')
})
