// Minimal jsdom harness for HelmJS automated tests.
// Sets up a single DOM + globals, mocks fetch, and spies on history/navigation,
// then imports the built bundle (dist/helm.js) once for its side effects.
import { JSDOM } from 'jsdom'

// A test file can set globalThis.helmTestBody before importing this harness,
// for a page whose first HTML is already there when the bundle runs.
const dom = new JSDOM(`<!DOCTYPE html><html><head></head><body>${globalThis.helmTestBody ?? ''}</body></html>`, {
  url: 'http://localhost/',
})
const { window } = dom

// Captured navigation side effects (assert these instead of really navigating).
export const captured = { redirect: null, reloaded: false, pushed: [], replaced: [], fetches: [], backs: 0 }

// fetch router: each test assigns `routes(url, opts) => { status?, headers?, body? }`.
export let router = () => ({ body: '' })
export const setRouter = (fn) => { router = fn }

const makeRes = ({ status = 200, headers = {}, body = '' }) => ({
  status,
  ok: status < 400,
  headers: {
    get: (n) => {
      const k = Object.keys(headers).find((h) => h.toLowerCase() === n.toLowerCase())
      return k ? headers[k] : null
    },
  },
  text: async () => body,
})

globalThis.fetch = async (url, opts = {}) => {
  captured.fetches.push({ url: String(url), method: opts.method || 'GET', headers: opts.headers || {}, signal: !!opts.signal, body: opts.body })
  return makeRes(router(String(url), opts))
}

// Location stub: capture redirect / reload without really navigating.
Object.defineProperty(globalThis, 'location', {
  configurable: true,
  value: {
    _href: 'http://localhost/',
    get href() { return this._href },
    set href(v) { captured.redirect = v; this._href = v },
    get pathname() { try { return new URL(this._href).pathname } catch { return '/' } },
    get search() { try { return new URL(this._href).search } catch { return '' } },
    origin: 'http://localhost',
    reload() { captured.reloaded = true },
  },
})

// History spy that records and delegates to jsdom for same-origin paths.
const realHistory = window.history
globalThis.history = {
  get state() { return realHistory.state },
  pushState(s, t, u) { captured.pushed.push({ state: s, url: u }); try { realHistory.pushState(s, t, u) } catch {} },
  replaceState(s, t, u) { captured.replaced.push({ state: s, url: u }); try { realHistory.replaceState(s, t, u) } catch {} },
  back() { captured.backs++ },
}

// Expose the DOM + classes the bundle references via bare globals.
for (const k of [
  'document', 'window', 'MutationObserver', 'DOMParser', 'CustomEvent', 'Event',
  'FormData', 'Node', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement',
  'HTMLSelectElement', 'HTMLFormElement', 'HTMLButtonElement', 'SubmitEvent', 'URL', 'URLSearchParams',
]) {
  if (window[k]) globalThis[k] = window[k]
}
globalThis.window = window
// Window-level functions the bundle calls bare, as browsers allow.
for (const k of ['addEventListener', 'removeEventListener', 'scrollTo']) globalThis[k] = (...a) => window[k](...a)
for (const k of ['scrollY', 'innerWidth', 'innerHeight']) Object.defineProperty(globalThis, k, { configurable: true, get: () => window[k] })

// The clipboard: tests set `clipboard.secure` (isSecureContext), `clipboard.api`
// (whether navigator.clipboard exists), `clipboard.fail` (writeText rejects) and
// `clipboard.exec` (document.execCommand('copy')'s answer); `clipboard.written`
// records what was copied either way.
export const clipboard = { secure: true, api: true, fail: false, exec: false, written: [] }
Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, get: () => clipboard.secure })
Object.defineProperty(globalThis.navigator, 'clipboard', {
  configurable: true,
  get: () => clipboard.api ? {
    writeText: (t) => clipboard.fail ? Promise.reject(new Error('denied')) : (clipboard.written.push(t), Promise.resolve()),
  } : undefined,
})
window.document.execCommand = (cmd) => {
  if (cmd !== 'copy' || !clipboard.exec) return false
  clipboard.written.push(window.document.activeElement?.value)
  return true
}

// jsdom has neither IntersectionObserver nor EventSource. These stubs record
// every instance so tests can drive them: `io.enter(el)` reports an
// intersection, `es.open()` / `es.send(type, data)` drive a stream.
export const observers = []
globalThis.IntersectionObserver = class {
  constructor(cb, opts) { this.cb = cb; this.opts = opts; this.targets = new Set(); this.connected = true; observers.push(this) }
  observe(el) { this.targets.add(el) }
  disconnect() { this.connected = false; this.targets.clear() }
  enter(el, isIntersecting = true) { if (this.targets.has(el)) this.cb([{ target: el, isIntersecting }]) }
}
export const sources = []
globalThis.EventSource = class {
  constructor(url) { this.url = url; this.closed = false; this.listeners = {}; sources.push(this) }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) }
  close() { this.closed = true }
  open() { this.onopen?.({}) }
  send(type, data) { const e = { data }; type === 'message' ? this.onmessage?.(e) : (this.listeners[type] || []).forEach((f) => f(e)) }
}

// Import the built bundle for its side effects (auto-init + listeners).
// `npm test` rebuilds ./.build.mjs from src first (the pretest step), so tests
// always run current code; `npm run test:dist` sets HELM_BUNDLE to run the same
// suite against the minified dist/helm.js.
export const bundle = process.env.HELM_BUNDLE || './.build.mjs'
await import(bundle)

export { window, dom }

// Reset DOM + captured state between tests.
export function reset() {
  window.document.body.innerHTML = ''
  globalThis.location._href = 'http://localhost/'
  captured.redirect = null
  captured.reloaded = false
  captured.pushed.length = 0
  captured.replaced.length = 0
  captured.fetches.length = 0
  captured.backs = 0
  observers.length = 0
  sources.length = 0
  Object.assign(clipboard, { secure: true, api: true, fail: false, exec: false, written: [] })
}

// Insert HTML into <body> and initialize HelmJS on it deterministically.
export function mount(html) {
  const root = window.document.createElement('div')
  root.innerHTML = html
  window.document.body.appendChild(root)
  // Dispatch h:process so the bundle initializes the new subtree synchronously.
  root.dispatchEvent(new window.CustomEvent('h:process', { bubbles: true }))
  return root
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))
export const $ = (s) => window.document.querySelector(s)
