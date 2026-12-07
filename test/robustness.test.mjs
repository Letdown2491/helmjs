// Regression tests for the 0.15.0 audit fixes: lifecycle on detach, native
// defaults that must never slip through, error reporting, serialization,
// cross-origin policy, history restore, and packaging.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { reset, mount, setRouter, captured, tick, $, window, observers, sources, bundle } from './harness.mjs'

const doc = window.document
const click = (el) => { const e = new window.MouseEvent('click', { bubbles: true, cancelable: true }); el.dispatchEvent(e); return e }
const submit = (form, submitter) => {
  const e = new window.SubmitEvent('submit', { submitter, bubbles: true, cancelable: true })
  form.dispatchEvent(e)
  return e
}
const errors = () => {
  const seen = []
  const on = (e) => seen.push(e)
  doc.addEventListener('h:error', on)
  return { seen, stop: () => doc.removeEventListener('h:error', on) }
}

beforeEach(() => { reset(); setRouter(() => ({ body: '' })); globalThis.confirm = () => true; doc.documentElement.removeAttribute('h-allow-cross-origin') })

// ---------------------------------------------------------------------------
// Packaging: the bundle is an IIFE, so a classic <script> leaks no globals.
// ---------------------------------------------------------------------------

test('loaded as a classic script, the bundle adds no globals', () => {
  const code = readFileSync(new URL(bundle, import.meta.url), 'utf8')
  const { window: w } = new JSDOM('<!DOCTYPE html><body></body>', { url: 'http://localhost/', runScripts: 'outside-only' })
  const before = new Set(Object.keys(w))
  w.eval(code)
  assert.deepEqual(Object.keys(w).filter((k) => !before.has(k)), [])
})

// ---------------------------------------------------------------------------
// Page titles
// ---------------------------------------------------------------------------

test('title: an inline SVG <title> is an icon name, not the page title', async () => {
  doc.title = 'Feed'
  setRouter(() => ({ body: '<button><svg><title>Delete</title><path/></svg></button>' }))
  mount('<button id="b" h-get="/x" h-target="#o">x</button><div id="o"></div>')
  click($('#b'))
  await tick(10)
  assert.equal(doc.title, 'Feed')
  assert.equal($('#o svg title').textContent, 'Delete')
})

test('title: a page <title> applies on success, but not on an error or a cancelled swap', async () => {
  doc.title = 'Start'
  let status = 500
  setRouter(() => ({ status, body: '<title>Next</title><p>x</p>' }))
  mount('<button id="b" h-get="/x" h-target="#o">x</button><div id="o"></div>')
  click($('#b'))
  await tick(10)
  assert.equal(doc.title, 'Start', 'not on 5xx')
  status = 200
  const cancel = (e) => e.preventDefault()
  doc.addEventListener('h:before-swap', cancel)
  click($('#b'))
  await tick(10)
  doc.removeEventListener('h:before-swap', cancel)
  assert.equal(doc.title, 'Start', 'not on a cancelled swap')
  click($('#b'))
  await tick(10)
  assert.equal(doc.title, 'Next')
  assert.equal($('#o').innerHTML, '<p>x</p>')
})

test('title: a deferred swap via detail.swap still applies the original title', async () => {
  doc.title = 'Start'
  setRouter(() => ({ body: '<title>Later</title><p>x</p>' }))
  const take = (e) => { e.preventDefault(); setTimeout(() => e.detail.swap('<p>y</p>'), 5) }
  doc.addEventListener('h:before-swap', take)
  mount('<button id="b" h-get="/x" h-target="#o">x</button><div id="o"></div>')
  click($('#b'))
  await tick(30)
  doc.removeEventListener('h:before-swap', take)
  assert.equal(doc.title, 'Later')
  assert.equal($('#o').innerHTML, '<p>y</p>')
})

// ---------------------------------------------------------------------------
// Morph
// ---------------------------------------------------------------------------

test('morph: mixed text and elements are all kept', async () => {
  setRouter(() => ({ body: 'Hello <b>world</b> and <i>more</i>' }))
  mount('<button id="b" h-get="/x" h-target="#o" h-swap="morph">x</button><div id="o"><b>old</b></div>')
  click($('#b'))
  await tick(10)
  assert.equal($('#o').innerHTML, 'Hello <b>world</b> and <i>more</i>')
})

test('morph: keeps matched nodes and the value a user typed', async () => {
  setRouter(() => ({ body: '<input id="q" name="q" class="new"><p id="p">two</p>' }))
  mount('<button id="b" h-get="/x" h-target="#o" h-swap="morph">x</button><div id="o"><input id="q" name="q"><p id="p">one</p></div>')
  const input = $('#q'), p = $('#p')
  input.value = 'typed'
  click($('#b'))
  await tick(10)
  assert.equal($('#q'), input)
  assert.equal($('#p'), p)
  assert.equal(input.value, 'typed')
  assert.equal(input.className, 'new')
  assert.equal(p.textContent, 'two')
})

test('morph: removes every stale attribute, not every other one', async () => {
  setRouter(() => ({ body: '<p id="p">x</p>' }))
  mount('<button id="b" h-get="/x" h-target="#o" h-swap="morph">x</button><div id="o"><p id="p" a="1" b="2" c="3" d="4">x</p></div>')
  click($('#b'))
  await tick(10)
  assert.deepEqual([...$('#p').attributes].map((a) => a.name), ['id'])
})

test('morph: a preserved element uses its new URL, and gained attributes bind', async () => {
  setRouter((u) => ({ body: u === '/like'
    ? '<button id="t" h-post="/unlike" h-target="#o" h-swap="morph">Unlike</button><span id="s" h-get="/s" h-target="#o">s</span>'
    : '<p>done</p>' }))
  mount('<div id="o"><button id="t" h-post="/like" h-target="#o" h-swap="morph">Like</button><span id="s">s</span></div>')
  click($('#t'))
  await tick(10)
  click($('#t'))
  await tick(10)
  assert.deepEqual(captured.fetches.map((f) => f.url), ['/like', '/unlike'])
})

// ---------------------------------------------------------------------------
// Lifecycle on detach
// ---------------------------------------------------------------------------

test('h-sse: connect fires on open, messages route, and removal closes the stream', async () => {
  const connects = []
  doc.addEventListener('h:sse-connect', (e) => connects.push(e.detail.url), { once: true })
  const root = mount('<div id="s" h-sse="/events" h-target="#m" h-swap="append"><template h-sse-on="note" h-target="#n" h-swap="inner"></template></div><div id="m"></div><div id="n"></div>')
  const es = sources.at(-1)
  assert.deepEqual(connects, [], 'not before the connection opens')
  es.open()
  assert.deepEqual(connects, ['/events'])
  es.send('message', '<p>a</p>')
  es.send('note', '<b>n</b>')
  assert.equal($('#m').innerHTML, '<p>a</p>')
  assert.equal($('#n').innerHTML, '<b>n</b>')
  root.remove()
  await tick(5)
  assert.equal(es.closed, true)
})

test('h-sse: re-rendering opens one stream per element, never stacking', async () => {
  for (let i = 0; i < 3; i++) {
    doc.body.innerHTML = ''
    mount('<div h-sse="/events" h-target="#m"></div><div id="m"></div>')
    await tick(5)
  }
  assert.equal(sources.length, 3)
  assert.deepEqual(sources.map((s) => s.closed), [true, true, false])
})

test('from: listeners are removed when their element leaves the page', async () => {
  setRouter(() => ({ body: '<p>n</p>' }))
  mount('<div id="w"><div h-get="/a" h-trigger="refresh from:body" h-target="#o"></div></div><div id="o"></div>')
  $('#w').innerHTML = '<div h-get="/b" h-trigger="refresh from:body" h-target="#o"></div>'
  await tick(5)
  doc.body.dispatchEvent(new window.CustomEvent('refresh'))
  await tick(10)
  assert.deepEqual(captured.fetches.map((f) => f.url), ['/b'])
})

test('intersect: fires on entry, `once` disconnects, and removal disconnects', async () => {
  setRouter(() => ({ body: '' }))
  const root = mount('<div id="a" h-get="/a" h-trigger="intersect once" h-swap="none"></div><div id="b" h-get="/b" h-trigger="intersect" h-swap="none"></div>')
  const [oa, ob] = observers.slice(-2)
  oa.enter($('#a'), false)
  oa.enter($('#a'))
  await tick(10)
  assert.equal(oa.connected, false, 'once disconnects after the first entry')
  assert.equal(ob.connected, true)
  root.remove()
  await tick(5)
  assert.equal(ob.connected, false, 'a never-intersected sentinel is released on removal')
  assert.deepEqual(captured.fetches.map((f) => f.url), ['/a'])
})

test('a debounced request does nothing if its element left the page meanwhile', async () => {
  const root = mount('<input id="q" name="q" h-get="/s" h-trigger="input debounce:20ms" h-swap="none">')
  $('#q').dispatchEvent(new window.Event('input', { bubbles: true }))
  root.remove()
  await tick(40)
  assert.equal(captured.fetches.length, 0)
})

// ---------------------------------------------------------------------------
// Once helmjs claims an event, the browser default never runs.
// ---------------------------------------------------------------------------

test('debounce: the native submit is prevented at once, and one request follows', async () => {
  mount('<form id="f" action="/x" method="post" h-post h-trigger="submit debounce:20ms" h-swap="none"><button>Go</button></form>')
  assert.equal(submit($('#f')).defaultPrevented, true)
  assert.equal(submit($('#f')).defaultPrevented, true)
  await tick(40)
  assert.equal(captured.fetches.length, 1)
})

test('throttle: a click inside the window is prevented and sends nothing', async () => {
  mount('<a id="a" href="/x" h-get h-trigger="click throttle:1s" h-swap="none">x</a>')
  assert.equal(click($('#a')).defaultPrevented, true)
  assert.equal(click($('#a')).defaultPrevented, true)
  await tick(10)
  assert.equal(captured.fetches.length, 1)
})

test('a submit button\'s own h-confirm is asked, and declining sends nothing', async () => {
  let asked = 0
  globalThis.confirm = () => { asked++; return false }
  mount('<form id="f" action="/x" method="post" h-post><button id="d" formaction="/posts/42" h-delete h-confirm="Delete?">Del</button></form>')
  submit($('#f'), $('#d'))
  await tick(10)
  assert.equal(asked, 1)
  assert.equal(captured.fetches.length, 0)
})

test('a submitter inside [h-ignore] overrides nothing', async () => {
  mount('<form id="f" action="/safe" method="post" h-post h-swap="none"></form><div h-ignore><button id="u" form="f" h-get="https://evil.example/x">x</button></div>')
  submit($('#f'), $('#u'))
  await tick(10)
  assert.equal(captured.fetches[0].method, 'POST')
  assert.equal(captured.fetches[0].url, '/safe')
})

test('a submitter\'s h-post value sets the URL, like h-get\'s', async () => {
  mount('<form id="f" action="/x" method="post" h-post h-swap="none"><button id="b" h-put="/items/7">Save</button></form>')
  submit($('#f'), $('#b'))
  await tick(10)
  assert.equal(captured.fetches[0].method, 'PUT')
  assert.equal(captured.fetches[0].url, '/items/7')
})

// ---------------------------------------------------------------------------
// Boost
// ---------------------------------------------------------------------------

test('boost: one malformed href does not stop later links being enhanced', async () => {
  mount('<nav h-boost><a href="http://[bad">bad</a><a id="good" href="/next">next</a></nav>')
  const e = click($('#good'))
  await tick(10)
  assert.equal(e.defaultPrevented, true)
  assert.equal(captured.fetches.length, 1)
})

test('boost: cross-origin and target= forms stay native', async () => {
  mount(`<div h-boost>
    <form id="pay" action="https://pay.example/checkout" method="post"><button>Pay</button></form>
    <form id="tab" action="/report" target="_blank"><button>Open</button></form>
    <form id="ok" action="/search"><button>Go</button></form></div>`)
  assert.equal(submit($('#pay')).defaultPrevented, false)
  assert.equal(submit($('#tab')).defaultPrevented, false)
  assert.equal(submit($('#ok')).defaultPrevented, true)
  await tick(10)
  assert.deepEqual(captured.fetches.map((f) => f.url), ['/search'])
})

test('a GET form replaces its action\'s query, like a native submit', async () => {
  mount('<form id="f" action="/search?old=1" h-get h-swap="none"><input name="q" value="cats"></form>')
  submit($('#f'))
  await tick(10)
  assert.equal(captured.fetches[0].url, '/search?q=cats')
})

// ---------------------------------------------------------------------------
// h-sync, errors, prefetch
// ---------------------------------------------------------------------------

test('h-sync="drop": a cancelled before-request does not block later requests', async () => {
  mount('<button id="b" h-get="/x" h-sync="drop" h-swap="none">x</button>')
  const cancel = (e) => e.preventDefault()
  doc.addEventListener('h:before-request', cancel, { once: true })
  click($('#b'))
  await tick(10)
  click($('#b'))
  await tick(10)
  assert.equal(captured.fetches.length, 1)
})

test('an invalid selector raises h:error instead of failing silently, and frees the element', async () => {
  const e = errors()
  mount('<button id="b" h-get="/x" h-sync="drop" h-target="#a[">x</button>')
  click($('#b'))
  await tick(10)
  click($('#b'))
  await tick(10)
  e.stop()
  assert.equal(e.seen.length, 2)
  assert.equal($('#b').disabled, false)
})

test('a relative H-Retarget that misses on a 4xx still fires h:error', async () => {
  const e = errors()
  setRouter(() => ({ status: 422, headers: { 'H-Retarget': 'closest .gone' }, body: '<p>bad</p>' }))
  mount('<button id="b" h-post="/x">x</button>')
  click($('#b'))
  await tick(10)
  e.stop()
  assert.equal(e.seen.length, 1)
})

test('h:error for a trigger removed mid-request reaches the document and reverts h-optimistic', async () => {
  const e = errors()
  let release
  globalThis.__hold = new Promise((r) => { release = r })
  const realFetch = globalThis.fetch
  globalThis.fetch = async (...a) => { await globalThis.__hold; return realFetch(...a) }
  setRouter(() => ({ status: 500, body: 'no' }))
  mount('<div id="w"><button id="b" h-post="/x" h-optimistic="class:on" h-optimistic-target="#icon">x</button></div><i id="icon"></i>')
  click($('#b'))
  await tick(5)
  assert.equal($('#icon').className, 'on')
  $('#w').remove()
  release()
  await tick(10)
  globalThis.fetch = realFetch
  e.stop()
  assert.equal(e.seen.length, 1)
  assert.equal($('#icon').className, '')
})

test('h-optimistic: a failed repeat click reverts to the original state', async () => {
  setRouter(() => ({ status: 500, body: '' }))
  let n = 0
  const realFetch = globalThis.fetch
  const holds = []
  globalThis.fetch = async (...a) => { await new Promise((r) => holds.push(r)); return realFetch(...a) }
  mount('<button id="b" h-post="/x" h-optimistic="class:on" h-optimistic-target="#icon">x</button><i id="icon"></i>')
  click($('#b'))
  click($('#b'))
  await tick(5)
  for (const r of holds) r(), n++
  await tick(10)
  globalThis.fetch = realFetch
  assert.equal(n, 2)
  assert.equal($('#icon').className, '')
})

test('prefetch: a failed prefetch falls back to a live request on click', async () => {
  let fail = true
  setRouter(() => { if (fail) throw new Error('offline'); return { body: '<p>live</p>' } })
  mount('<a id="a" href="/page" h-get h-prefetch h-target="#o">Go</a><div id="o"></div>')
  $('#a').dispatchEvent(new window.MouseEvent('mouseenter'))
  await tick(5)
  fail = false
  click($('#a'))
  await tick(10)
  assert.equal($('#o').innerHTML, '<p>live</p>')
})

test('prefetch: a prefetched response is used once, then requests go live', async () => {
  let n = 0
  setRouter(() => ({ body: `<p>${++n}</p>` }))
  mount('<a id="a" href="/page" h-get h-prefetch h-target="#o">Go</a><div id="o"></div>')
  $('#a').dispatchEvent(new window.MouseEvent('mouseenter'))
  await tick(5)
  click($('#a'))
  await tick(10)
  assert.equal($('#o').innerHTML, '<p>1</p>')
  assert.equal(captured.fetches.length, 1, 'the click reused the prefetch')
  click($('#a'))
  await tick(10)
  assert.equal($('#o').innerHTML, '<p>2</p>')
})

test('prefetch: a response fetched for one target is not reused for another', async () => {
  mount('<a id="a" href="/page" h-get h-prefetch h-target="#o">A</a><a id="b" href="/page" h-get h-target="#p">B</a><div id="o"></div><div id="p"></div>')
  $('#a').dispatchEvent(new window.MouseEvent('mouseenter'))
  await tick(5)
  click($('#b'))
  await tick(10)
  assert.equal(captured.fetches.length, 2)
  assert.equal(captured.fetches[1].headers['H-Target'], '#p')
})

test('prefetch: the cache holds at most 50 entries', async () => {
  let html = ''
  for (let i = 0; i < 60; i++) html += `<a id="l${i}" href="/p${i}" h-get h-prefetch h-target="#o">x</a>`
  mount(html + '<div id="o"></div>')
  for (let i = 0; i < 60; i++) $(`#l${i}`).dispatchEvent(new window.MouseEvent('mouseenter'))
  await tick(5)
  const before = captured.fetches.length
  click($('#l0')) // the oldest was evicted, so this goes to the network
  click($('#l59')) // the newest is still cached
  await tick(10)
  assert.equal(before, 60)
  assert.deepEqual(captured.fetches.slice(before).map((f) => f.url), ['/p0'])
})

// ---------------------------------------------------------------------------
// Reference-counted affordances
// ---------------------------------------------------------------------------

test('the indicator stays on until the last overlapping request finishes', async () => {
  const holds = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (...a) => { await new Promise((r) => holds.push(r)); return realFetch(...a) }
  mount('<button id="a" h-get="/a" h-indicator="#spin" h-swap="none">a</button><button id="b" h-get="/b" h-indicator="#spin" h-swap="none">b</button><i id="spin"></i>')
  click($('#a'))
  click($('#b'))
  await tick(5)
  holds[0]()
  await tick(5)
  assert.equal($('#spin').classList.contains('h-loading'), true)
  holds[1]()
  await tick(5)
  globalThis.fetch = realFetch
  assert.equal($('#spin').classList.contains('h-loading'), false)
})

test('a button the author disabled stays disabled after a request', async () => {
  mount('<form id="f" action="/x" method="post" h-post h-swap="none"><button id="go">Go</button><button id="off" disabled>Off</button></form>')
  submit($('#f'))
  assert.equal($('#go').disabled, true)
  await tick(10)
  assert.equal($('#go').disabled, false)
  assert.equal($('#off').disabled, true)
})

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

test('<form h-delete> sends its fields in the query string', async () => {
  mount('<form id="f" action="/item/1" h-delete h-swap="none"><input type="hidden" name="csrf" value="tok"></form>')
  submit($('#f'))
  await tick(10)
  assert.equal(captured.fetches[0].method, 'DELETE')
  assert.equal(captured.fetches[0].url, '/item/1?csrf=tok')
  assert.equal(captured.fetches[0].body, null)
})

test('h-include serializes like a form: checked boxes, all selected options, no disabled fields, containers', async () => {
  mount(`<div id="filters">
      <input type="checkbox" name="a" value="1" checked><input type="checkbox" name="b" value="2">
      <input type="radio" name="r" value="x"><input type="radio" name="r" value="y" checked>
      <select name="m" multiple><option selected>p</option><option>q</option><option selected>s</option></select>
      <input name="d" value="no" disabled><button name="btn" value="no">b</button>
    </div><input id="t" name="t" value="z">
    <button id="go" h-get="/inc" h-include="#filters, #t" h-swap="none">go</button>`)
  click($('#go'))
  await tick(10)
  assert.equal(captured.fetches[0].url, '/inc?a=1&r=y&m=p&m=s&t=z')
})

test('durations: a bare number is milliseconds everywhere, units work', async () => {
  const root = mount('<div h-get="/p" h-trigger="every 20" h-swap="none"></div>')
  await tick(70)
  root.remove()
  assert.ok(captured.fetches.length >= 2, `polled ${captured.fetches.length} times`)
})

test('h-trigger modifiers keep values containing ":" (escaped selectors)', async () => {
  mount('<input id="a:b"><div h-get="/x" h-trigger="ping from:#a\\:b" h-swap="none"></div>')
  doc.getElementById('a:b').dispatchEvent(new window.CustomEvent('ping'))
  await tick(10)
  assert.equal(captured.fetches.length, 1)
})

// ---------------------------------------------------------------------------
// Cross-origin policy
// ---------------------------------------------------------------------------

test('helm headers go to same-origin URLs only; h-headers always go', async () => {
  mount('<button id="x" h-get="https://api.example/v1" h-headers=\'{"X-Key":"k"}\' h-swap="none">x</button><button id="s" h-get="/same" h-swap="none">s</button>')
  click($('#x'))
  click($('#s'))
  await tick(10)
  const [cross, same] = captured.fetches
  assert.deepEqual(cross.headers, { 'X-Key': 'k' })
  assert.equal(same.headers['H-Request'], 'true')
  assert.equal(same.headers['H-Current-URL'], '/')
})

test('h-allow-cross-origin allows https redirects but never javascript: URLs', async () => {
  doc.documentElement.setAttribute('h-allow-cross-origin', '')
  const e = errors()
  let to = 'javascript:alert(1)'
  setRouter(() => ({ headers: { 'H-Redirect': to } }))
  mount('<button id="b" h-post="/x">x</button>')
  click($('#b'))
  await tick(10)
  assert.equal(captured.redirect, null)
  assert.equal(e.seen.length, 1)
  to = 'https://other.example/done'
  click($('#b'))
  await tick(10)
  e.stop()
  assert.equal(captured.redirect, 'https://other.example/done')
})

test('a cross-origin H-Push-Url is ignored without reporting an error', async () => {
  const e = errors()
  setRouter(() => ({ headers: { 'H-Push-Url': 'https://other.example/x' }, body: '<p>ok</p>' }))
  mount('<button id="b" h-get="/x" h-target="#o">x</button><div id="o"></div>')
  click($('#b'))
  await tick(10)
  e.stop()
  assert.equal($('#o').innerHTML, '<p>ok</p>')
  assert.equal(captured.pushed.length, 0)
  assert.equal(e.seen.length, 0)
})

// ---------------------------------------------------------------------------
// Re-entered swaps, history, H-Location
// ---------------------------------------------------------------------------

test('a deferred swap from a superseded request steps aside', async () => {
  let n = 0
  setRouter(() => ({ body: `<p>${++n}</p>` }))
  const later = []
  const defer = (e) => { e.preventDefault(); later.push(e.detail.swap) }
  doc.addEventListener('h:before-swap', defer)
  mount('<button id="b" h-get="/x" h-sync="abort" h-target="#o">x</button><div id="o"></div>')
  click($('#b'))
  await tick(5)
  click($('#b'))
  await tick(5)
  doc.removeEventListener('h:before-swap', defer)
  await later[1]('<p>new</p>')
  await later[0]('<p>old</p>')
  assert.equal($('#o').innerHTML, '<p>new</p>')
})

const pop = (state) => window.dispatchEvent(new window.PopStateEvent('popstate', { state }))

test('popstate: an append entry reloads rather than duplicating content', async () => {
  mount('<ul id="list"><li>a</li></ul>')
  pop({ h: true, url: '/more', target: '#list', swap: 'append', select: null, title: 'T' })
  await tick(10)
  assert.equal(captured.reloaded, true)
  assert.equal(captured.fetches.length, 0)
})

test('popstate: a missing target or a failed fetch reloads', async () => {
  pop({ h: true, url: '/a', target: '#nope', swap: 'inner', select: null, title: 'T' })
  await tick(10)
  assert.equal(captured.reloaded, true)
  captured.reloaded = false
  setRouter(() => ({ status: 500, body: 'err' }))
  mount('<div id="o">keep</div>')
  pop({ h: true, url: '/a', target: '#o', swap: 'inner', select: null, title: 'T' })
  await tick(10)
  assert.equal(captured.reloaded, true)
  assert.equal($('#o').innerHTML, 'keep')
})

test('popstate: a slower earlier restore never lands over a newer one', async () => {
  const holds = {}
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, o) => { await new Promise((r) => { holds[url] = r }); return realFetch(url, o) }
  setRouter((u) => ({ body: `<p>${u}</p>` }))
  mount('<div id="o"></div>')
  pop({ h: true, url: '/first', target: '#o', swap: 'inner', select: null, title: 'T' })
  pop({ h: true, url: '/second', target: '#o', swap: 'inner', select: null, title: 'T' })
  await tick(5)
  holds['/second']()
  await tick(5)
  holds['/first']()
  await tick(5)
  globalThis.fetch = realFetch
  assert.equal($('#o').innerHTML, '<p>/second</p>')
})

test('H-Location to a page that errors falls back to a real navigation', async () => {
  setRouter((u) => u === '/go' ? { headers: { 'H-Location': '/broken' } } : { status: 500, body: 'oops' })
  mount('<button id="b" h-post="/go">x</button>')
  const body = doc.body.innerHTML
  click($('#b'))
  await tick(10)
  assert.equal(captured.redirect, '/broken')
  assert.equal(doc.body.innerHTML, body)
})

// ---------------------------------------------------------------------------
// Coverage for documented behavior that had no test
// ---------------------------------------------------------------------------

test('h-focus focuses its selector after the swap', async () => {
  setRouter(() => ({ body: '<input id="f">' }))
  mount('<button id="b" h-get="/x" h-target="#o" h-focus="#f">x</button><div id="o"></div>')
  click($('#b'))
  await tick(10)
  assert.equal(doc.activeElement, $('#f'))
})

test('h-replace-url replaces the current entry instead of pushing', async () => {
  setRouter(() => ({ body: '<p>x</p>' }))
  mount('<a id="a" href="/tab/2" h-get h-target="#o" h-replace-url>x</a><div id="o"></div>')
  const replacedBefore = captured.replaced.length
  click($('#a'))
  await tick(10)
  assert.equal(captured.pushed.length, 0)
  assert.equal(captured.replaced.at(-1).url, '/tab/2')
  assert.equal(captured.replaced.length, replacedBefore + 1)
})

test('h-ignore: nothing inside is enhanced', async () => {
  mount('<div h-ignore><button id="b" h-post="/x" h-trigger="load">x</button></div>')
  await tick(10)
  click($('#b'))
  await tick(10)
  assert.equal(captured.fetches.length, 0)
})

test('cancelling h:init leaves the element unenhanced', async () => {
  const stop = (e) => e.preventDefault()
  doc.addEventListener('h:init', stop, { once: true })
  mount('<a id="a" href="/x" h-get>x</a>')
  const e = click($('#a'))
  await tick(10)
  assert.equal(e.defaultPrevented, false)
  assert.equal(captured.fetches.length, 0)
})

test('the `once` modifier fires a single request', async () => {
  mount('<button id="b" h-get="/x" h-trigger="click once" h-swap="none">x</button>')
  click($('#b'))
  click($('#b'))
  await tick(10)
  assert.equal(captured.fetches.length, 1)
})
