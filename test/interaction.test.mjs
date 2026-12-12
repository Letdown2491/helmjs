// h-scroll-up (#1), h-contextmenu (#2) and h-key (#3): client-side interaction
// attributes that need no request.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { reset, mount, tick, $, window } from './harness.mjs'

const doc = window.document
beforeEach(() => { reset(); scrollToY(0) })

// ---------------------------------------------------------------------------
// h-scroll-up
// ---------------------------------------------------------------------------

function scrollToY(y) {
  Object.defineProperty(window, 'scrollY', { configurable: true, value: y })
  window.dispatchEvent(new window.Event('scroll'))
}

test('h-scroll-up: set while scrolling up away from the top, cleared going down or at the top', () => {
  mount('<a id="pill" href="#top" h-scroll-up>Top</a>')
  const pill = $('#pill')
  scrollToY(800)
  assert.equal(pill.classList.contains('h-scroll-up'), false, 'scrolling down')
  scrollToY(600)
  assert.equal(pill.classList.contains('h-scroll-up'), true, 'scrolling up, away from the top')
  scrollToY(700)
  assert.equal(pill.classList.contains('h-scroll-up'), false, 'down again')
  scrollToY(300)
  assert.equal(pill.classList.contains('h-scroll-up'), true)
  scrollToY(0)
  assert.equal(pill.classList.contains('h-scroll-up'), false, 'at the top')
})

test('h-scroll-up: a value names the class, and content swapped in picks up the current state', () => {
  scrollToY(900)
  scrollToY(500)
  mount('<a id="pill" href="#top" h-scroll-up="show">Top</a>')
  assert.equal($('#pill').className, 'show')
})

// ---------------------------------------------------------------------------
// h-contextmenu
// ---------------------------------------------------------------------------

const rightClick = (el, init = {}) => {
  const e = new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 50, ...init })
  el.dispatchEvent(e)
  return e
}
// jsdom has no Popover API; give the menu a minimal one.
const popover = (el) => {
  el.shown = 0
  el.showPopover = () => { el.shown++ }
  return el
}

test('h-contextmenu: right-click opens the named popover at the pointer instead of the browser menu', () => {
  mount('<article id="card" h-contextmenu="card-menu"><p id="text">note</p></article><div id="card-menu" popover>menu</div>')
  const menu = popover($('#card-menu'))
  const e = rightClick($('#text'))
  assert.equal(e.defaultPrevented, true)
  assert.equal(menu.shown, 1)
  assert.equal(menu.style.left, '40px')
  assert.equal(menu.style.top, '50px')
  assert.equal(menu.style.margin, '0px')
})

test('h-contextmenu: Shift+right-click, a missing popover, and no Popover API all keep the browser menu', () => {
  mount(`<div id="a" h-contextmenu="m">a</div><div id="m" popover>m</div>
    <div id="b" h-contextmenu="nope">b</div>
    <div id="c" h-contextmenu="plain">c</div><div id="plain">no popover api</div>`)
  popover($('#m'))
  assert.equal(rightClick($('#a'), { shiftKey: true }).defaultPrevented, false)
  assert.equal(rightClick($('#b')).defaultPrevented, false)
  assert.equal(rightClick($('#c')).defaultPrevented, false)
})

test('h-contextmenu: with the button still held (Linux, macOS) the menu opens when it is released', async () => {
  // Opening it while the button is down would let the release light-dismiss it.
  mount('<article id="card" h-contextmenu="card-menu">note</article><div id="card-menu" popover>menu</div>')
  const menu = popover($('#card-menu'))
  assert.equal(rightClick($('#card'), { buttons: 2 }).defaultPrevented, true, 'the browser menu stays shut')
  assert.equal(menu.shown, 0, 'not while the button is down')
  doc.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, button: 2 }))
  await tick()
  assert.equal(menu.shown, 1)
  assert.equal(menu.style.left, '40px')
  doc.dispatchEvent(new window.MouseEvent('pointerup', { bubbles: true, button: 2 }))
  await tick()
  assert.equal(menu.shown, 1, 'a later release opens nothing more')
})

test('h-contextmenu: a keyboard-opened menu (no pointer position) opens under the element', () => {
  mount('<button id="t" h-contextmenu="m">t</button><div id="m" popover>m</div>')
  const menu = popover($('#m'))
  $('#t').getBoundingClientRect = () => ({ left: 12, bottom: 34 })
  rightClick($('#t'), { clientX: 0, clientY: 0 })
  assert.equal(menu.style.left, '12px')
  assert.equal(menu.style.top, '34px')
})

test('h-contextmenu: ignored inside [h-ignore]', () => {
  mount('<div h-ignore><p id="t" h-contextmenu="m">user content</p></div><div id="m" popover>m</div>')
  popover($('#m'))
  assert.equal(rightClick($('#t')).defaultPrevented, false)
})

// ---------------------------------------------------------------------------
// h-key
// ---------------------------------------------------------------------------

const press = (key, init = {}, target = doc.body) => {
  const e = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(e)
  return e
}
const clicks = (el) => { const seen = []; el.addEventListener('click', (e) => { e.preventDefault(); seen.push(e) }); return seen }

test('h-key: a key clicks its element, and the shortcut is mirrored to aria-keyshortcuts', () => {
  mount('<a id="new" href="/compose" h-key="n">New</a>')
  const seen = clicks($('#new'))
  assert.equal(press('n').defaultPrevented, true)
  assert.equal(seen.length, 1)
  assert.equal($('#new').getAttribute('aria-keyshortcuts'), 'n')
})

test('h-key: alternatives, modifiers and named keys', () => {
  mount('<button id="s" h-key="Control+k /">Search</button><button id="x" h-key="Escape">Close</button><button id="p" h-key="Space">Play</button>')
  const s = clicks($('#s')), x = clicks($('#x')), p = clicks($('#p'))
  press('k')                        // no Control
  press('k', { ctrlKey: true, altKey: true }) // extra modifier
  assert.equal(s.length, 0)
  press('k', { ctrlKey: true })
  press('/')
  assert.equal(s.length, 2)
  press('Escape')
  press(' ')
  assert.equal(x.length, 1)
  assert.equal(p.length, 1)
})

test('h-key: single-character keys never fire while typing; modified and named keys do', () => {
  mount('<input id="q"><button id="n" h-key="n">N</button><button id="k" h-key="Control+k">K</button><button id="esc" h-key="Escape">E</button>')
  const n = clicks($('#n')), k = clicks($('#k')), esc = clicks($('#esc'))
  assert.equal(press('n', {}, $('#q')).defaultPrevented, false)
  press('k', { ctrlKey: true }, $('#q'))
  press('Escape', {}, $('#q'))
  assert.deepEqual([n.length, k.length, esc.length], [0, 1, 1])
})

test('h-key: a form field is focused rather than clicked', () => {
  mount('<input id="q" h-key="/"><a id="other" href="#">x</a>')
  press('/')
  assert.equal(doc.activeElement, $('#q'))
})

test('h-key: repeats, handled events and [h-ignore] content are skipped', () => {
  mount('<button id="a" h-key="a">A</button><div h-ignore><button id="b" h-key="b">B</button></div>')
  const a = clicks($('#a')), b = clicks($('#b'))
  press('a', { repeat: true })
  const handled = (e) => e.preventDefault()
  doc.body.addEventListener('keydown', handled, { once: true, capture: true })
  press('a')
  press('b')
  assert.deepEqual([a.length, b.length], [0, 0])
})

// ---------------------------------------------------------------------------
// h-copy
// ---------------------------------------------------------------------------

import { clipboard, captured } from './harness.mjs'

const click = (el) => {
  const e = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
  el.dispatchEvent(e)
  return e
}

test('h-copy: copies its text instead of following the link, then marks the element', async () => {
  mount('<a id="c" href="/copy/abc" h-copy="note1abc">Copy post ID</a>')
  const seen = []
  doc.addEventListener('h:copied', (e) => seen.push(e.detail.text), { once: true })
  assert.equal(click($('#c')).defaultPrevented, true)
  await tick()
  assert.deepEqual(clipboard.written, ['note1abc'])
  assert.equal($('#c').classList.contains('h-copied'), true)
  assert.deepEqual(seen, ['note1abc'])
  assert.equal(captured.redirect, null)
})

test('h-copy: without a secure context it uses the copy command', () => {
  clipboard.secure = false
  clipboard.exec = true
  mount('<button id="c" h-copy="hello">Copy text</button>')
  assert.equal(click($('#c')).defaultPrevented, true)
  assert.deepEqual(clipboard.written, ['hello'])
  assert.equal($('#c').classList.contains('h-copied'), true)
})

test('h-copy: when nothing can copy, the link is followed to its fallback page', async () => {
  clipboard.secure = false
  mount('<a id="c" href="/copy/abc" h-copy="x">Copy</a>')
  assert.equal(click($('#c')).defaultPrevented, false, 'no copy command either: the browser follows the link')
  clipboard.secure = true
  clipboard.fail = true
  assert.equal(click($('#c')).defaultPrevented, true)
  await tick()
  assert.equal(captured.redirect, 'http://localhost/copy/abc', 'a refused clipboard falls back to the page')
  assert.equal($('#c').classList.contains('h-copied'), false)
})

test('h-copy: a copy from a menu item closes its h-dismiss menu', async () => {
  mount('<details id="m" h-dismiss open><summary>⋮</summary><div role="menu"><a id="c" role="menuitem" href="/copy/abc" h-copy="text">Copy text</a></div></details>')
  click($('#c'))
  await tick()
  assert.equal($('#m').hasAttribute('open'), false)
})

test('h-copy: inside h-ignore it does nothing', () => {
  mount('<div h-ignore><a id="c" href="/copy/abc" h-copy="x">Copy</a></div>')
  assert.equal(click($('#c')).defaultPrevented, false)
  assert.deepEqual(clipboard.written, [])
})

test('h-copy: on a boosted page the copy stands, with no request to the fallback page', async () => {
  mount('<div h-boost><a id="c" href="/copy/abc" h-copy="note1abc">Copy</a></div>')
  assert.equal(click($('#c')).defaultPrevented, true)
  await tick()
  assert.deepEqual(clipboard.written, ['note1abc'])
  assert.deepEqual(captured.fetches, [], 'the boosted link is left to h-copy')
  clipboard.fail = true
  click($('#c'))
  await tick()
  assert.equal(captured.redirect, 'http://localhost/copy/abc', 'a failed copy still reaches the fallback page')
})

// ---------------------------------------------------------------------------
// h-back
// ---------------------------------------------------------------------------

import { setRouter } from './harness.mjs'

const atPage = (back) => history.replaceState({ h: true, url: 'http://localhost/now', target: null, swap: 'inner', select: null, title: '', back }, '')

test('h-back: goes back when the page before is this app\'s, without fetching its href', async () => {
  atPage(true)
  mount('<div h-boost><a id="b" href="/" h-back>Back</a></div>')
  assert.equal(click($('#b')).defaultPrevented, true)
  await tick()
  assert.equal(captured.backs, 1)
  assert.equal(captured.fetches.length, 0)
})

test('h-back: on a first page it follows its href, boosted as any link', async () => {
  atPage(false)
  setRouter(() => ({ body: '<p>Home</p>' }))
  mount('<div h-boost><a id="b" href="/" h-back>Back</a></div>')
  click($('#b'))
  await tick()
  assert.equal(captured.backs, 0)
  assert.equal(captured.fetches[0]?.url, '/')
})

test('h-back: a click with a modifier key stays the browser\'s', () => {
  atPage(true)
  mount('<a id="b" href="/" h-back>Back</a>')
  const e = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true })
  $('#b').dispatchEvent(e)
  assert.equal(e.defaultPrevented, false)
  assert.equal(captured.backs, 0)
})

test('h-back: a boosted navigation records that the page before is this app\'s; a replace keeps what was known', async () => {
  atPage(false)
  setRouter(() => ({ body: '<p>About</p>' }))
  mount('<div h-boost><a id="a" href="/about">About</a></div>')
  click($('#a'))
  await tick()
  assert.equal(captured.pushed.at(-1)?.state.back, true)
  atPage(false)
  mount('<div h-get="/x" h-trigger="load" h-replace-url="/x?y=1" h-swap="none"></div>')
  await tick()
  assert.equal(captured.replaced.at(-1)?.state.back, false)
})
