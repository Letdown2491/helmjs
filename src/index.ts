// HelmJS: a small hypermedia library where the server drives every state
// transition and everything degrades to plain HTML. The built bundle is an IIFE,
// so it works as a classic <script> and as a module without leaking globals.

const SWAPS = ['inner', 'outer', 'before', 'after', 'prepend', 'append', 'none', 'morph'] as const
export type SwapStrategy = typeof SWAPS[number]
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface HConfig {
  trigger: Event
  action: string
  method: HttpMethod
  target: Element
  swap: SwapStrategy
  // Wrap this swap in a View Transition. Off by default (whole-viewport
  // cross-fades ghost on rapid/concurrent partial swaps); opt in per-swap with
  // `h-swap="... transition"`/`h-transition`, or globally with <html
  // h-view-transitions>. A before-request listener can also toggle it.
  transition: boolean
  body: FormData | null
  headers: Record<string, string>
  // Aborted when a newer request on the same element supersedes this one
  // (h-sync="abort"); listeners doing async work in h:before-swap can watch it.
  signal?: AbortSignal
}

// Detail carried by the cancelable h:before-swap event. `swap` is the re-entry
// seam: a listener that calls preventDefault() (taking over the swap) may do
// async work and then call swap(html, response?, url?) to feed replacement
// content back through helmjs's normal swap pipeline. A given response supplies
// the placement headers (H-Reselect/Retarget/Reswap/Push-Url/Trigger); omit it
// to reuse the original response's headers. Resolves when the swap completes,
// and does nothing if a newer request on the element has started since.
export interface BeforeSwapDetail {
  cfg: HConfig
  response: Response
  html: string
  swap: (html: string, response?: Response, url?: string) => Promise<void>
}

export interface HState {
  h: true
  url: string
  target: string | null
  swap: SwapStrategy
  select: string | null
  title: string
  /** Whether the entry before this one is a page of this app (h-back). */
  back?: boolean
}

// Internal-only property names end in `_`: the build mangles exactly those, so
// public shapes (HConfig, event details, HState) are never renamed.
interface ElState { ctl_?: AbortController; seq_?: number; opt_?: { el_: Element; cls_: string; had_: boolean } }
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
type Fetched = { res_: Response; text_: string }

const root = document.documentElement
const elState = new WeakMap<Element, ElState>()
const state = (el: Element): ElState => elState.get(el) || (elState.set(el, {}), elState.get(el)!)
const $ = (s: string) => document.querySelector(s)
const has = (el: Element, a: string) => el.hasAttribute(a)
const attr = (el: Element, name: string, fallback = ''): string => el.getAttribute(name) ?? fallback
const attached = (n: Node) => document.contains(n)
const ignore = (el: Element): boolean => !!el.closest('[h-ignore]')
const isSwap = (s: unknown): s is SwapStrategy => SWAPS.includes(s as SwapStrategy)
const postOrGet = (m: string): HttpMethod => m.toUpperCase() === 'POST' ? 'POST' : 'GET'

// One-time wiring marks per element and feature ('i' request, 's' SSE,
// 'p' prefetch, 'n' insert, 'c' combobox), so re-processing never double-binds.
const marks = new WeakMap<Element, Set<string>>()
const marked = (el: Element, k: string) => !!marks.get(el)?.has(k)
const claim = (el: Element, k: string): boolean => {
  if (ignore(el) || marked(el, k)) return false
  marks.get(el)?.add(k) ?? marks.set(el, new Set(k))
  return true
}

// Detach cleanup: anything bound to an element but living outside it (a
// listener on another element, an interval, an observer, an EventSource) is
// registered here and released once a DOM removal leaves the element detached.
let live: [Element, () => void][] = []
const onGone = (el: Element, fn: () => void) => void live.push([el, fn])
const sweep = () => { live = live.filter(([e, f]) => attached(e) || (f(), false)) }

// Reference counts for shared request affordances (disabled controls, the
// indicator class, the global busy flag), so overlapping requests never clear
// one another's state early. `apply` runs only on the 0<->1 edge.
const bump = (m: WeakMap<Element, number>, els: Element[], d: number, apply: (e: Element, on: boolean) => void) => {
  for (const e of els) {
    const c = (m.get(e) || 0) + d
    m.set(e, c)
    if (c === +(d > 0)) apply(e, d > 0)
  }
}
const offs = new WeakMap<Element, number>(), loads = new WeakMap<Element, number>(), busies = new WeakMap<Element, number>()
const isOff = (e: Element) => e.tagName === 'A' ? e.getAttribute('aria-disabled') === 'true' : has(e, 'disabled')
const setOff = (e: Element, on: boolean) => {
  if (e.tagName !== 'A') return void e.toggleAttribute('disabled', on)
  e.classList.toggle('h-disabled', on)
  on ? e.setAttribute('aria-disabled', 'true') : e.removeAttribute('aria-disabled')
}
const setLoad = (e: Element, on: boolean) => void e.classList.toggle('h-loading', on)
// data-h-busy: a "helm is doing something" flag on <html> for site-wide loaders
// in pure CSS, with document-level h:busy / h:idle on its edges. Background
// triggers (every/load/intersect) and prefetch are excluded by default.
const setBusy = (e: Element, on: boolean) => {
  e.toggleAttribute('data-h-busy', on)
  fire(e, on ? 'h:busy' : 'h:idle')
}

// Dispatch a bubbling, cancelable event. `fire` takes the full name (server-driven
// H-Trigger events, h:busy/h:idle); `emit` prefixes helmjs's own `h:`.
const fire = (el: Element, type: string, detail: unknown = {}): boolean =>
  el.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, cancelable: true }))
const emit = (el: Element, type: string, detail: object = {}): boolean => fire(el, 'h:' + type, detail)

// Emit on the element and, when it has left the document (so the event can't
// bubble there), on <html> as well, so app-level listeners still see it.
const emitUp = (el: Element, type: string, detail: object) => {
  emit(el, type, detail)
  if (!attached(el)) emit(root, type, detail)
}

// h-optimistic revert: an h:error rolls back the pending optimistic class of the
// request-owning element it belongs to (the target itself or its nearest
// enhanced ancestor).
const revert = (n: Element | null) => {
  for (; n; n = n.parentElement) if (marked(n, 'i')) {
    const s = elState.get(n)
    if (s?.opt_) { s.opt_.el_.classList.toggle(s.opt_.cls_, s.opt_.had_); s.opt_ = undefined }
    return
  }
}

const fail = (el: Element, detail: object) => {
  if (!attached(el)) revert(el)
  emitUp(el, 'error', detail)
}

// Resolve the scroll animation for an h-scroll behavior modifier. An explicit
// `instant`/`auto`/`smooth` token always wins; otherwise we default to `smooth`,
// but honor prefers-reduced-motion by falling back to an instant jump.
const scrollBehavior = (token: string | undefined): ScrollBehavior =>
  (token === 'instant' || token === 'auto') ? 'auto'
  : token === 'smooth' ? 'smooth'
  : (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) ? 'auto'
  : 'smooth'

const doScroll = (el: Element, scroll: string, behavior: ScrollBehavior): void => {
  if (scroll === 'top') scrollTo({ top: 0, behavior })
  else if (scroll === 'bottom') scrollTo({ top: document.body.scrollHeight, behavior })
  else (scroll === 'target' ? el : $(scroll))?.scrollIntoView({ behavior, block: 'start' })
}

const selectFragment = (html: string, selector: string): string => {
  const el = new DOMParser().parseFromString(html, 'text/html').querySelector(selector)
  return el ? el.innerHTML : html
}

// A target value is trigger-relative when it uses an htmx-style keyword resolved
// against the element that initiated the request rather than the document:
//   this          -> the trigger itself
//   closest <sel> -> trigger.closest(sel)
//   find <sel>    -> trigger.querySelector(sel)
const isRelTarget = (s: string): boolean => s === 'this' || /^(closest|find)\s/.test(s)

// Resolve a target selector against a trigger element. Relative keywords (above)
// resolve locally; any other value is a document-wide querySelector. Returns null
// when a relative keyword can't resolve, including when the trigger was detached
// mid-request, so the caller skips the swap rather than targeting a stale node.
const resolveTarget = (s: string, trigger: Element): Element | null => {
  if (!isRelTarget(s)) return $(s)
  if (!attached(trigger)) return null
  if (s === 'this') return trigger
  const rest = s.slice(s.indexOf(' ') + 1).trim()
  return !rest ? null : s[0] === 'c' ? trigger.closest(rest) : trigger.querySelector(rest)
}

// True when a (possibly relative) URL resolves to the current origin.
const sameOrigin = (u: string): boolean => {
  try { return new URL(u, location.href).origin === location.origin } catch { return false }
}

// An element is boosted when an ancestor (or itself) carries h-boost (not "false").
const boosted = (el: Element): boolean => {
  const b = el.closest('[h-boost]')
  return !!b && b.getAttribute('h-boost') !== 'false'
}

// The default target for a request: its h-target, else <body> when boosted.
const targetOf = (el: Element, own: string | null): string => own || (boosted(el) ? 'body' : '')

// Fire one or many server-driven events from an H-Trigger header value.
// Accepts a JSON object {"name": detail, ...} or a comma-separated list of names.
const fireTriggers = (el: Element, spec: string): void => {
  let map: Record<string, unknown> | undefined
  try { const j = JSON.parse(spec); if (j && typeof j === 'object') map = j } catch {}
  if (map) for (const k in map) fire(el, k, map[k])
  else for (const n of spec.split(',')) { const t = n.trim(); if (t) fire(el, t) }
}

// Base headers on same-origin helmjs requests. H-Current-URL carries the
// document's location (pathname + search) so a shared control can get
// page-dependent behavior server-side (htmx parity: HX-Current-URL). These are
// never sent cross-origin, where they would leak the page URL and force a
// CORS preflight.
const hdrs = (tgt?: string | null): Record<string, string> => {
  const h: Record<string, string> = { 'H-Request': 'true', 'H-Current-URL': location.pathname + location.search }
  if (tgt) h['H-Target'] = tgt
  return h
}

// Merge an h-headers attribute's JSON over a base header set (author override).
// Malformed JSON is ignored so a typo can't wipe the base headers.
const mergeHeaders = (base: Record<string, string>, json: string | null): Record<string, string> => {
  if (json) try { return { ...base, ...JSON.parse(json) } } catch {}
  return base
}

// Split a response's page <title> from its markup. <title> inside inline <svg>
// is an icon's accessible name, not the page's, so it is left alone.
const splitTitle = (html: string): [string, string] => {
  let title = ''
  html = html.replace(/<svg[\s\S]*?<\/svg>|<title(?=[\s>])[^>]*>([\s\S]*?)<\/title>/gi,
    (m, t?: string) => t == null ? m : (title ||= t.trim(), ''))
  return [html, title]
}

// Fetch a document/fragment with the standard helm headers. Rejects on a non-2xx
// status so callers fall back to a real navigation or reload.
const fetchHtml = async (url: string, tgt: string): Promise<[string, string]> => {
  const r = await fetch(url, { headers: hdrs(tgt) })
  if (!r.ok) throw Error(`${r.status}`)
  return splitTitle(await r.text())
}

// `push`: a new entry, so the one before it is this app's page; a replaced
// entry keeps what the current one knew.
const hstate = (url: string, target: string | null, swap: SwapStrategy, select: string | null, push: boolean): HState =>
  ({ h: true, url, target, swap, select, title: document.title, back: push || canGoBack() })

// Whether the history entry before this one is a page of this app, so going
// back stays in it (h-back).
const canGoBack = () => !!(history.state as HState | null)?.back

// "event mod mod:value", where a value may itself contain ':'.
const parseTrigger = (str: string): [string, Map<string, string>] => {
  const [event, ...parts] = str.trim().split(/\s+/), mods = new Map<string, string>()
  for (const p of parts) { const [k, ...v] = p.split(':'); mods.set(k, v.length ? v.join(':') : 'true') }
  return [event, mods]
}

const debounce = (fn: (e: Event) => void, ms: number) => {
  let t: ReturnType<typeof setTimeout>
  return (e: Event) => { clearTimeout(t); t = setTimeout(() => fn(e), ms) }
}

const throttle = (fn: (e: Event) => void, ms: number) => {
  let last = 0
  return (e: Event) => { const now = Date.now(); if (now - last >= ms) { last = now; fn(e) } }
}

// Durations: "500" or "500ms" (milliseconds), "2s", "1m".
const parseTTL = (s?: string): number => {
  const m = s?.match(/^(\d+)(ms|s|m)?$/)
  return m ? +m[1] * (m[2] === 's' ? 1e3 : m[2] === 'm' ? 6e4 : 1) : 0
}

const processOOB = (html: string): string => {
  if (!html.includes('h-oob')) return html
  const t = document.createElement('template')
  t.innerHTML = html
  for (const o of t.content.querySelectorAll('[h-oob]')) {
    const s = o.getAttribute('h-oob') || 'true'
    o.removeAttribute('h-oob')
    const tgt = o.id ? document.getElementById(o.id) : null
    // The OOB element's id names the target; only outer/true replaces the element
    // itself (outerHTML), every other strategy uses the OOB element's contents.
    const strat = s === 'true' ? 'outer' : s as SwapStrategy
    if (tgt) doSwap(tgt, strat === 'outer' ? o.outerHTML : o.innerHTML, strat)
    o.remove()
  }
  return t.innerHTML
}

const doSwap = (target: Element, html: string, s: SwapStrategy): void => {
  if (s === 'outer') target.outerHTML = html
  else if (s === 'before') target.insertAdjacentHTML('beforebegin', html)
  else if (s === 'after') target.insertAdjacentHTML('afterend', html)
  else if (s === 'prepend') target.insertAdjacentHTML('afterbegin', html)
  else if (s === 'append') target.insertAdjacentHTML('beforeend', html)
  else if (s === 'morph') morph(target, html)
  else if (s !== 'none') target.innerHTML = html // inner (default) + unknown values
}

// Morph: patch the target in place so focus, input values and scroll survive.
// Afterwards the target is re-processed, so elements that gained h-* attributes
// get wired (the observer only sees added nodes, not attribute changes).
const morph = (target: Element, html: string): void => {
  const t = document.createElement('template')
  t.innerHTML = html.trim()
  morphChildren(target, t.content)
  process(target)
}

const morphChildren = (parent: Element, next: ParentNode): void => {
  const oldEls = [...parent.children], nextEls = [...next.children]
  // Mixed text content can't be matched element-by-element: take the new nodes.
  if ([...parent.childNodes, ...next.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()))
    return parent.replaceChildren(...next.childNodes)

  const byId = new Map<string, Element>()
  for (const c of oldEls) if (c.id) byId.set(c.id, c)
  const used = new Set<Element>()
  nextEls.forEach((n, i) => {
    const o = oldEls[i]
    const m = n.id ? byId.get(n.id) : o && o.tagName === n.tagName && !o.id && !used.has(o) ? o : undefined
    const ref = parent.children[i] || null
    if (m) { used.add(m); if (ref !== m) parent.insertBefore(m, ref); morphNodes(m, n) }
    else parent.insertBefore(n, ref)
  })
  for (const c of oldEls) if (!used.has(c)) c.remove()
}

const morphNodes = (old: Element, next: Element): void => {
  if (old.tagName !== next.tagName) return old.replaceWith(next)

  const isIn = old instanceof HTMLInputElement, isTa = old instanceof HTMLTextAreaElement
  for (const { name } of [...old.attributes]) if (!has(next, name)) old.removeAttribute(name)
  for (const { name, value } of next.attributes) {
    if ((isIn || isTa) && name === 'value') continue
    if (old.getAttribute(name) !== value) old.setAttribute(name, value)
  }

  if (isIn || isTa) {
    const o = old as HTMLInputElement, v = isIn ? next.getAttribute('value') : next.textContent
    if (v && o.value !== v) o.value = v
    if (isIn) o.checked = (next as HTMLInputElement).checked
    return
  }
  if (!next.children.length && !old.children.length) {
    if (old.textContent !== next.textContent) old.textContent = next.textContent
    return
  }
  morphChildren(old, next)
}

// Client-side navigation to a server-provided URL (H-Location): fetch HTML, swap
// the <body>, and record a re-derivable history entry. Any failure (network,
// non-2xx) falls back to a real navigation.
const navigate = async (url: string): Promise<void> => {
  try {
    const [html, title] = await fetchHtml(url, 'body')
    doSwap(document.body, selectFragment(html, 'body'), 'inner')
    if (title) document.title = title
    history.pushState(hstate(url, 'body', 'inner', 'body', true), '', url)
  } catch { location.href = url }
}

// The mutating HTTP verbs, lowercased to match their `h-{method}` attribute names.
const MUT_METHODS = ['post', 'put', 'patch', 'delete'] as const
const upper = (m: string) => m.toUpperCase() as HttpMethod

const findMethod = (el: Element): { method: HttpMethod; action: string } | null => {
  const tag = el.tagName, isA = tag === 'A', isForm = tag === 'FORM'
  const boost = boosted(el)
  // Boosted links and forms stay native when the browser should handle them:
  // a new tab or window, a download, an in-page anchor, or another origin. An
  // h-copy element's click belongs to h-copy; its link is only the fallback.
  // An h-back link that can go back does, so it isn't fetched either.
  const native = (u: string) =>
    has(el, 'target') || has(el, 'download') || has(el, 'h-copy') || u[0] === '#' || !sameOrigin(u) ||
    (has(el, 'h-back') && canGoBack())
  if (has(el, 'h-get') || (boost && isA)) {
    // URL source: href (links) / action (forms), both of which degrade with JS off,
    // or h-get's own value on any other element (JS-only; e.g. polling live regions).
    const url = el.getAttribute(isA ? 'href' : isForm ? 'action' : 'h-get')
    if (!url || (boost && isA && !has(el, 'h-get') && native(url))) return null
    return { method: 'GET', action: url }
  }
  if (isForm) {
    const action = el.getAttribute('action')
    if (!action) return null
    for (const m of MUT_METHODS) if (has(el, `h-${m}`)) return { method: upper(m), action }
    // Boosted form: derive the method from the native form (GET or POST only).
    if (boost && !native(action)) return { method: postOrGet(attr(el, 'method')), action }
    return null
  }
  // Mutating methods on a non-form element (bare <button>/<div>/...): the URL is
  // the h-{method} value, mirroring h-get on any element. Data rides the URL.
  for (const m of MUT_METHODS) {
    const url = el.getAttribute(`h-${m}`)
    if (url) return { method: upper(m), action: url }
  }
  return null
}

// Triggers that fire without a user gesture (polling, lazy hydration, scroll
// sentinels). Their synthetic events carry these type names, which the busy
// counter uses to keep background work out of the global data-h-busy flag.
const BACKGROUND_TRIGGERS = ['every', 'load', 'intersect']
const FIELDS = 'input,select,textarea'

// Serialize one control the way a native form submission would: skip unnamed,
// disabled and button controls and unchecked boxes; send every selected option
// and every chosen file.
const addField = (fd: FormData, f: Field): void => {
  const { name, type } = f
  if (!name || f.matches(':disabled') || /^(submit|button|reset|image)$/.test(type) ||
    (/^(checkbox|radio)$/.test(type) && !(f as HTMLInputElement).checked)) return
  if (f instanceof HTMLSelectElement) for (const o of f.selectedOptions) fd.append(name, o.value)
  else if (type === 'file') for (const file of (f as HTMLInputElement).files!) fd.append(name, file)
  else fd.append(name, f.value)
}

interface PrefetchEntry { got_: Promise<Fetched>; exp_: number }
// Keyed by URL and H-Target, so a response fetched for one target is never
// reused for another. Capped: hovering past many links without clicking would
// otherwise grow it without bound; expired entries are swept, oldest evicted.
const prefetchCache = new Map<string, PrefetchEntry>()
const PREFETCH_MAX = 50

const init = (el: Element): void => {
  if (ignore(el) || marked(el, 'i') || !findMethod(el)) return
  claim(el, 'i')
  if (!emit(el, 'init')) return

  const defaultTrigger = el.tagName === 'FORM' ? 'submit' : 'click'
  const triggers = attr(el, 'h-trigger', defaultTrigger).split(',').map(t => t.trim()).filter(Boolean)

  // Polling defaults to aborting an in-flight request so slow responses can't
  // stack or apply out of order; override with an explicit h-sync.
  const sync = attr(el, 'h-sync') || (triggers.some(t => t.split(/\s+/)[0] === 'every') ? 'abort' : '')

  const baseHandler = async (evt: Event): Promise<void> => {
    // A debounced trigger can fire after its element left the page, and a morph
    // can strip the element's method: both mean there's nothing left to do.
    const mi = attached(el) && findMethod(el)
    if (!mi) return
    const form = el instanceof HTMLFormElement ? el : null
    // A submit button overrides the form's request config: any h-* attribute it
    // carries (and native formaction/formmethod) wins over the form's. Reads via
    // src() pick the submitter, then the element. A submitter inside [h-ignore]
    // is user content and never overrides anything.
    const sub = form && evt instanceof SubmitEvent && evt.submitter instanceof HTMLElement && !ignore(evt.submitter)
      ? evt.submitter : null
    const src = (name: string): string | null => (sub && has(sub, name) ? sub : el).getAttribute(name)

    const confirmMsg = src('h-confirm')
    if (confirmMsg && !confirm(confirmMsg)) return

    const st = state(el)
    if (sync === 'drop' && st.ctl_) return
    // Each request bumps the element's sequence, so a deferred (re-entered)
    // swap from a superseded request can tell it is stale and step aside.
    const seq = st.seq_ = (st.seq_ || 0) + 1
    let controller: AbortController | undefined, cfg: HConfig | undefined
    let disEls: Element[] = [], ind: Element[] = [], busy = false

    try {
      if (sync === 'abort') st.ctl_?.abort()
      if (sync) st.ctl_ = controller = new AbortController()

      let body = form ? new FormData(form) : null
      const subName = sub?.getAttribute('name')
      if (subName) body!.append(subName, (sub as HTMLButtonElement).value)
      const incSel = src('h-include')
      if (incSel) {
        body ||= new FormData()
        for (const inc of document.querySelectorAll(incSel))
          for (const f of inc.matches(FIELDS) ? [inc] : inc.querySelectorAll(FIELDS)) addField(body, f as Field)
      }

      const tgtSel = targetOf(el, src('h-target'))
      const target = tgtSel ? $(tgtSel) ?? el : el
      // h-swap is "<strategy> [transition]"; the optional `transition` modifier (or
      // a standalone h-transition attribute) opts this swap into a View Transition.
      const [swap, ...swapMods] = (src('h-swap') || 'inner').split(/\s+/)
      const transition = swapMods.includes('transition') || has(el, 'h-transition')
      const selDefault = targetOf(el, src('h-select'))

      // Resolve the request line, letting the submitter override the form: native
      // formaction/formmethod first (standard HTML), then h-* method attributes,
      // whose non-empty value also sets the URL.
      let { method, action } = mi
      if (sub) {
        action = sub.getAttribute('formaction') || action
        const fm = sub.getAttribute('formmethod')
        if (fm) method = postOrGet(fm)
        for (const m of ['get', ...MUT_METHODS]) if (has(sub, `h-${m}`)) {
          method = upper(m)
          action = sub.getAttribute(`h-${m}`) || action
          break
        }
      }
      const isGet = method === 'GET'

      // Helm's own headers go to same-origin URLs only.
      const same = sameOrigin(action)
      const headers = mergeHeaders(same ? hdrs(tgtSel) : {}, src('h-headers'))
      // h-selection: send a field's caret as H-Selection-Start/End so the server can
      // detect the active token exactly instead of assuming it's at the end of the
      // value. Absent => off; "" => the requesting element itself; a selector => that field.
      const selnAttr = src('h-selection')
      if (same && selnAttr !== null) {
        const field = selnAttr ? $(selnAttr) : el
        if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.selectionStart != null) {
          headers['H-Selection-Start'] = String(field.selectionStart)
          headers['H-Selection-End'] = String(field.selectionEnd ?? field.selectionStart)
        }
      }

      // Auto-push the URL only for a genuine boosted navigation: the trigger is the
      // element's default interaction (a click/submit, not every/load/intersect or
      // a custom/from: event) AND the swap targets the boost default (the whole
      // body), not a sub-region. In-place GET loaders must not rewrite the address
      // bar and break reload; authors force history either way with h-push-url.
      const autoPush = boosted(el) && isGet && evt.type === defaultTrigger && tgtSel === 'body'

      cfg = {
        trigger: evt, action, method, target, swap: isSwap(swap) ? swap : 'inner', transition,
        body: isGet || method === 'DELETE' ? null : body, headers, signal: controller?.signal,
      }
      if (!emit(el, 'before-request', { cfg })) return

      // h-disable: absent => auto-disable submit controls during mutations only;
      // "" (present) or a selector => disable on any method; "false" => opt out.
      // A selector value also disables the matched elements. Controls the author
      // already disabled are left alone, so they stay disabled afterwards.
      const disVal = src('h-disable')
      const dis: Element[] = []
      if (disVal !== 'false' && (!isGet || disVal !== null))
        dis.push(...(form ? form.querySelectorAll('button, input[type="submit"]') : [el]))
      if (disVal && disVal !== 'false') dis.push(...document.querySelectorAll(disVal))
      const indSel = src('h-indicator'), indEl = indSel && $(indSel)
      // Background triggers and prefetch stay out of data-h-busy by default; h-busy
      // overrides ("false" opts a foreground request out, "true" a background one in).
      const busyAttr = src('h-busy')
      bump(offs, disEls = dis.filter(e => offs.get(e) || !isOff(e)), 1, setOff)
      bump(loads, ind = indEl ? [indEl] : [], 1, setLoad)
      busy = busyAttr === 'false' ? false : busyAttr === 'true' || !BACKGROUND_TRIGGERS.includes(evt.type)
      if (busy) bump(busies, [root], 1, setBusy)

      // h-optimistic="class:NAME": flip a local class instantly so the control
      // reflects its new state before the round-trip completes. The optimistic
      // element is h-optimistic-target, else the resolved swap target, else el.
      // The pre-toggle state is kept until a real swap reconciles it or h:error
      // reverts it; a repeat click while pending keeps the original state.
      const optSpec = src('h-optimistic')
      const cls = optSpec?.startsWith('class:') && optSpec.slice(6)
      if (cls) {
        const optSel = src('h-optimistic-target')
        const optEl = (optSel ? $(optSel) : cfg.target) ?? el
        st.opt_ ||= { el_: optEl, cls_: cls, had_: optEl.classList.contains(cls) }
        optEl.classList.toggle(cls)
      }

      // GET and DELETE carry their data in the query string. A GET form replaces
      // its action's query, as a native submission does.
      const inQuery = cfg.method === 'GET' || cfg.method === 'DELETE'
      let url = form && cfg.method === 'GET' ? cfg.action.split(/[?#]/)[0] : cfg.action
      if (body && inQuery) {
        const p = new URLSearchParams()
        for (const [k, v] of body) p.append(k, typeof v === 'string' ? v : v.name)
        const q = p + ''
        if (q) url += (url.includes('?') ? '&' : '?') + q
      }

      // A prefetched response is used once; a failed prefetch falls through to a
      // live request instead of failing the click.
      const key = url + ' ' + tgtSel, cached = cfg.method === 'GET' && prefetchCache.get(key)
      if (cached) prefetchCache.delete(key)
      const got = (cached && cached.exp_ > Date.now() && await cached.got_.catch(() => null)) || await (async () => {
        const response = await fetch(url, { method: cfg!.method, headers: cfg!.headers, body: cfg!.body, signal: controller?.signal })
        return { res_: response, text_: await response.text() }
      })()
      const res = got.res_
      const H = (n: string) => res.headers.get(n)

      // Server-driven navigation (works on any status). Response-driven navigation
      // is same-origin by default to avoid being an open-redirect surface; a
      // cross-origin H-Redirect needs <html h-allow-cross-origin>, and even then
      // only to http(s), never a script URL.
      if (H('H-Refresh') === 'true') return location.reload()
      const redirect = H('H-Redirect')
      if (redirect) {
        if (sameOrigin(redirect) || (has(root, 'h-allow-cross-origin') && /^https?:$/.test(new URL(redirect, location.href).protocol)))
          location.href = redirect
        else fail(el, { cfg, error: Error('cross-origin H-Redirect blocked') })
        return
      }
      const loc = H('H-Location')
      if (loc) {
        if (sameOrigin(loc)) await navigate(loc)
        else fail(el, { cfg, error: Error('cross-origin H-Location blocked') })
        return
      }

      // Apply a response: honor its placement headers, then place 4xx/5xx errors or
      // run the swap pipeline (OOB, view-transition-wrapped swap, h:swapped,
      // scroll/focus, push/replace URL). `gate` true emits the cancelable
      // h:before-swap; a canceled listener re-enters via detail.swap with gate
      // false, so the default swap never double-fires.
      const c = cfg
      const apply = async (res: Response, raw: string, url: string, gate: boolean, title0 = ''): Promise<void> => {
        const H = (n: string) => res.headers.get(n)
        let [html, title] = splitTitle(raw)
        title ||= title0
        // H-Trigger fires on receive (pre-swap, htmx parity); H-Trigger-After-Swap
        // fires once the swap is applied so handlers can see the new DOM.
        const trig = H('H-Trigger')
        if (trig) fireTriggers(el, trig)

        // The response may override the client's placement and selection, so the
        // requesting element needn't carry out-of-band layout knowledge.
        const selSel = H('H-Reselect') ?? selDefault
        if (selSel) html = selectFragment(html, selSel)
        // H-Retarget: relative keywords (this/closest/find) resolve against the
        // trigger; any other value is a document-wide querySelector. A relative
        // retarget that can't resolve (the trigger's row is already gone) skips the
        // swap; a plain selector miss keeps the original target.
        const reTarget = H('H-Retarget')?.trim()
        const t = reTarget && resolveTarget(reTarget, el)
        if (t) c.target = t
        const miss = !!reTarget && !t && isRelTarget(reTarget)
        const reSwap = H('H-Reswap')
        if (isSwap(reSwap)) c.swap = reSwap
        // A trigger-relative retarget isn't a document selector, so it is never
        // stored as the history target; popstate would fail to resolve it.
        const histTarget = (reTarget && !isRelTarget(reTarget) ? reTarget : null) || tgtSel || null

        if (res.status >= 400) {
          // Error placement: server-driven via H-Retarget, else a conventional
          // [h-error] region if the page provides one; h:error always fires.
          const errTgt = reTarget ? !miss && c.target : $('[h-error]')
          if (errTgt) doSwap(errTgt, html, isSwap(reSwap) ? reSwap : 'inner')
          return fail(el, { cfg: c, response: res, html })
        }
        if (miss) return

        let taken = false
        const detail: BeforeSwapDetail = {
          cfg: c, response: res, html,
          swap: async (h, r = res, u = url) => {
            taken = true
            if (st.seq_ === seq) await apply(r, h, u, false, title)
          },
        }
        // Invoking detail.swap suppresses the default swap even if the listener
        // forgot preventDefault(), so the two can't both run.
        if (gate && (!emit(el, 'before-swap', detail) || taken)) return

        if (title) document.title = title
        html = processOOB(html)
        // h-scroll value is "<target> [behavior]", e.g. "top instant" or "#anchor smooth".
        const [scrollTarget, scrollTok] = (src('h-scroll') || '').split(/\s+/)
        const scrollBeh = scrollBehavior(scrollTok)
        const scrollEl = c.target
        const doIt = () => doSwap(c.target, html, c.swap)
        // View Transitions are opt-in: per swap via cfg.transition, or globally
        // with <html h-view-transitions>.
        if (document.startViewTransition && (c.transition || has(root, 'h-view-transitions'))) {
          const vt = document.startViewTransition(doIt)
          // A near-simultaneous swap skips this transition; its ready/finished
          // reject with a benign "Skipped ViewTransition" although the DOM was
          // swapped. Swallow those and await updateCallbackDone, so a genuine error
          // thrown by the swap still surfaces as h:error.
          vt.ready?.catch(() => {})
          vt.finished?.catch(() => {})
          await vt.updateCallbackDone
        } else doIt()

        // The authoritative fragment is in, so pending optimistic state is settled.
        st.opt_ = undefined

        emitUp(el, 'swapped', { cfg: c, response: res, html })
        const trigAfter = H('H-Trigger-After-Swap')
        if (trigAfter) fireTriggers(el, trigAfter)

        if (scrollTarget) {
          if (scrollTarget === 'target' && c.swap === 'outer') {
            const newEl = scrollEl.id ? document.getElementById(scrollEl.id) : null
            newEl?.scrollIntoView({ behavior: scrollBeh, block: 'start' })
          } else doScroll(c.target, scrollTarget, scrollBeh)
        }

        // h-reset: clear the originating form after a successful swap (opt-in).
        if (src('h-reset') !== null) (form || el.closest('form'))?.reset()

        const focusSel = src('h-focus')
        if (focusSel) ($(focusSel) as HTMLElement | null)?.focus?.()

        // URL changes: server headers (H-Push-Url / H-Replace-Url) win over
        // attributes; a genuine boosted GET navigation pushes by default. A value
        // of "false" suppresses; any other value is the URL to write. Only
        // same-origin URLs can enter history, so others are ignored.
        const pick = (hdr: string | null, a: string | null, auto: boolean) =>
          hdr ? hdr !== 'false' && hdr : a !== 'false' && (a !== null || auto) && url
        const pushUrl = pick(H('H-Push-Url'), src('h-push-url'), autoPush)
        const navUrl = pushUrl || pick(H('H-Replace-Url'), src('h-replace-url'), false)
        if (navUrl && sameOrigin(navUrl))
          history[pushUrl ? 'pushState' : 'replaceState'](hstate(navUrl, histTarget, c.swap, selSel || null, !!pushUrl), '', navUrl)
      }
      await apply(res, got.text_, url, true)
    } catch (error) {
      if ((error as Error).name !== 'AbortError') fail(el, { cfg, error })
    } finally {
      // Only clear the abort slot if it still points at THIS request's controller,
      // so a superseded request can't wipe its successor's.
      if (st.ctl_ === controller) st.ctl_ = undefined
      bump(offs, disEls, -1, setOff)
      bump(loads, ind, -1, setLoad)
      if (busy) bump(busies, [root], -1, setBusy)
    }
  }

  // Every trigger runs through `run`: once helmjs claims an event, the browser's
  // default (native submit or navigation) is prevented at once, before any
  // debounce or throttle delay, so it can never slip through.
  for (const triggerSpec of triggers) {
    const [event, mods] = parseTrigger(triggerSpec)
    let handler: (evt: Event) => void = baseHandler
    if (mods.has('debounce')) handler = debounce(handler, parseTTL(mods.get('debounce')) || 300)
    if (mods.has('throttle')) handler = throttle(handler, parseTTL(mods.get('throttle')) || 300)
    const run = (e: Event) => {
      if (!attached(el) || !findMethod(el)) return
      if (e.cancelable) e.preventDefault()
      handler(e)
    }

    const fromSel = mods.get('from')
    const listenTarget = fromSel ? $(fromSel) : el

    if (event === 'intersect') {
      const obs = new IntersectionObserver((entries) => {
        for (const entry of entries) if (entry.isIntersecting) {
          run(new CustomEvent('intersect', { detail: entry }))
          if (mods.has('once')) obs.disconnect()
        }
      }, { threshold: parseFloat(mods.get('threshold') ?? '0'), rootMargin: mods.get('root-margin') ?? '0px' })
      obs.observe(el)
      onGone(el, () => obs.disconnect())
    } else if (event === 'every') {
      // Polling. The `visible` modifier pauses ticks while the tab is hidden and
      // fires once on return.
      let ms = 0
      for (const k of mods.keys()) if ((ms = parseTTL(k))) break
      const hidden = () => mods.has('visible') && document.hidden
      const tick = () => hidden() || run(new CustomEvent('every'))
      const id = setInterval(tick, ms || 30000)
      onGone(el, () => clearInterval(id))
      if (mods.has('visible')) {
        document.addEventListener('visibilitychange', tick)
        onGone(el, () => document.removeEventListener('visibilitychange', tick))
      }
    } else if (event === 'load') {
      // Fire once as soon as the element is wired into the DOM (htmx parity): the
      // lazy-hydration trigger. A microtask lets the surrounding DOM settle first;
      // delay:N staggers it.
      const ms = parseTTL(mods.get('delay'))
      const go = () => run(new CustomEvent('load'))
      ms ? setTimeout(go, ms) : queueMicrotask(go)
    } else if (listenTarget) {
      const capture = mods.has('capture')
      listenTarget.addEventListener(event, run, { once: mods.has('once'), capture, passive: mods.has('passive') })
      if (listenTarget !== el) onGone(el, () => listenTarget.removeEventListener(event, run, capture))
    }
  }
  emit(el, 'ready')
}

const initSSE = (el: Element): void => {
  const url = attr(el, 'h-sse')
  if (!url || !claim(el, 's')) return

  const routes = new Map<string, [string, SwapStrategy]>()
  el.querySelectorAll('template[h-sse-on]').forEach(tmpl => {
    const ev = attr(tmpl, 'h-sse-on'), tgt = attr(tmpl, 'h-target')
    if (ev && tgt) routes.set(ev, [tgt, attr(tmpl, 'h-swap', 'append') as SwapStrategy])
  })

  const defTarget = attr(el, 'h-target'), defSwap = attr(el, 'h-swap', 'append') as SwapStrategy
  const es = new EventSource(url)
  // The connection lives exactly as long as its element.
  onGone(el, () => es.close())
  es.onopen = () => emit(el, 'sse-connect', { url })

  // Resolve the target, swap the (OOB-processed) event data, and fire sse-message.
  const swapMsg = (targetSel: string, swap: SwapStrategy, data: string, extra: object) => {
    const target = $(targetSel)
    if (target) { doSwap(target, processOOB(data), swap); emit(el, 'sse-message', { ...extra, data }) }
  }

  routes.forEach(([t, sw], ev) => es.addEventListener(ev, (e: MessageEvent) => swapMsg(t, sw, e.data, { event: ev })))
  es.onmessage = (e: MessageEvent) => { if (defTarget) swapMsg(defTarget, defSwap, e.data, {}) }
  es.onerror = () => emit(el, 'sse-error', { url })
}

const initPrefetch = (el: Element): void => {
  const url = el.getAttribute('href')
  // Prefetch only same-origin URLs: a speculative hover/scroll fetch should never
  // hit a third party before the user commits.
  if (el.tagName !== 'A' || !has(el, 'h-get') || !url || !sameOrigin(url) || !claim(el, 'p')) return

  const [trigger, ttlTok] = attr(el, 'h-prefetch').trim().split(/\s+/)
  const ttl = parseTTL(ttlTok) || 30000

  const doPrefetch = () => {
    const tgt = targetOf(el, el.getAttribute('h-target')), key = url + ' ' + tgt, now = Date.now()
    if (prefetchCache.get(key)?.exp_! > now) return
    const promise = fetch(url, { headers: mergeHeaders(hdrs(tgt), el.getAttribute('h-headers')) })
      .then(async response => ({ res_: response, text_: await response.text() }))
    promise.catch(() => {}) // a failure surfaces (if at all) when a click falls back
    for (const [k, v] of prefetchCache) if (v.exp_ <= now) prefetchCache.delete(k)
    prefetchCache.set(key, { got_: promise, exp_: now + ttl })
    while (prefetchCache.size > PREFETCH_MAX) prefetchCache.delete(prefetchCache.keys().next().value!)
  }

  if (trigger === 'intersect') {
    const obs = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) { doPrefetch(); obs.disconnect() }
    })
    obs.observe(el)
    onGone(el, () => obs.disconnect())
  } else {
    // Not `once`: after the entry expires, the next hover prefetches again.
    el.addEventListener('mouseenter', doPrefetch)
    el.addEventListener('focus', doPrefetch)
  }
}

// Client-side text insertion: the one swap-less primitive, since caret editing
// can't be expressed as a DOM swap. On click, splice h-insert's text into the
// h-insert-target input/textarea at the live caret, optionally replacing a
// trailing token (h-insert-replace, a regex matched against the value up to the
// caret), then restore caret + focus and fire a bubbling `input` so anything
// bound to the field re-runs.
const initInsert = (el: Element): void => {
  if (!claim(el, 'n')) return
  el.addEventListener('click', (evt) => {
    const sel = attr(el, 'h-insert-target')
    const tgt = sel ? $(sel) : null
    if (!(tgt instanceof HTMLInputElement || tgt instanceof HTMLTextAreaElement)) return
    evt.preventDefault()
    const text = attr(el, 'h-insert'), val = tgt.value
    const caret = tgt.selectionStart ?? val.length, end = tgt.selectionEnd ?? caret
    // Plain insert replaces any selection at [caret, end); replace mode extends
    // the start back to the regex match (its match is anchored to the caret).
    let from = caret
    const reSrc = el.getAttribute('h-insert-replace')
    if (reSrc) try { const m = new RegExp(reSrc).exec(val.slice(0, caret)); if (m) from = m.index } catch {}
    tgt.value = val.slice(0, from) + text + val.slice(end)
    const pos = from + text.length
    try { tgt.setSelectionRange(pos, pos) } catch {}
    tgt.focus()
    tgt.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

// Keyboard navigation for a suggestion dropdown (the combobox half of typeahead).
// h-combobox on the field points at the popup container; its `[role=option]`
// children are the items (server-rendered, so they re-render freely). The active
// item lives in the DOM as the `h-active` class, so this stays stateless across
// re-renders. Arrow keys move the highlight, Enter clicks the active item, Escape
// closes. Keys are only intercepted while the popup has options.
const initCombobox = (el: Element): void => {
  if (!claim(el, 'c')) return
  const setActive = (opts: Element[], i: number) => {
    el.removeAttribute('aria-activedescendant')
    opts.forEach((o, j) => {
      const on = j === i
      o.classList.toggle('h-active', on)
      o.setAttribute('aria-selected', String(on))
      if (on) { o.scrollIntoView?.({ block: 'nearest' }); if (o.id) el.setAttribute('aria-activedescendant', o.id) }
    })
  }
  el.addEventListener('keydown', (evt) => {
    const e = evt as KeyboardEvent
    const sel = attr(el, 'h-combobox')
    const popup = sel ? $(sel) : null
    if (!popup) return
    const opts = [...popup.querySelectorAll('[role="option"]')]
    if (!opts.length) return
    if (e.key === 'Escape') { popup.innerHTML = ''; el.removeAttribute('aria-activedescendant'); e.preventDefault(); return }
    const idx = opts.findIndex(o => o.classList.contains('h-active')), last = opts.length - 1
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(opts, idx < 0 || idx === last ? 0 : idx + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(opts, idx <= 0 ? last : idx - 1) }
    else if (e.key === 'Enter' && idx >= 0) { e.preventDefault(); (opts[idx] as HTMLElement).click() }
  })
}

const initEl = (el: Element): void => {
  init(el)
  if (has(el, 'h-sse')) initSSE(el)
  if (has(el, 'h-prefetch')) initPrefetch(el)
  if (has(el, 'h-insert')) initInsert(el)
  if (has(el, 'h-combobox')) initCombobox(el)
  if (has(el, 'h-scroll-up')) scrollUp(el)
  if (has(el, 'h-key') && !has(el, 'aria-keyshortcuts')) el.setAttribute('aria-keyshortcuts', attr(el, 'h-key'))
}

// Everything helmjs wires. `[h-boost] a[href]` also matches links whose h-boost
// ancestor sits outside the processed node, so swapped-in boosted content works.
const SELECTOR = [...MUT_METHODS, 'get', 'sse', 'prefetch', 'insert', 'combobox', 'scroll-up', 'key'].map(a => `[h-${a}]`) +
  ',[h-boost] a[href],[h-boost] form[action]'

const process = (node: Node): void => {
  if (node instanceof Element && !ignore(node)) [node, ...node.querySelectorAll(SELECTOR)].forEach(initEl)
}

const observer = new MutationObserver(recs => {
  for (const r of recs) r.addedNodes.forEach(process)
  if (recs.some(r => r.removedNodes.length)) sweep()
})

const start = () => { observer.observe(root, { childList: true, subtree: true }); process(document.body) }

document.addEventListener('h:process', (e) => process(e.target as Node))
document.addEventListener('h:error', (e) => revert(e.target as Element))

// h-dismiss: opt a <details> dropdown into "light dismiss" (close on an outside
// click or Escape), which browsers implement for the Popover API but not for
// <details>. Two delegated document listeners cover every current and future
// [h-dismiss] element. A click inside an open dropdown (its <summary>, a label,
// a nested form's field) leaves it open, except on a menu item: choosing one
// closes the menu, as the ARIA menu pattern does, so the choice reads as made
// at once while its request runs. The close waits for the click's own
// handling to finish, so the item's form still submits and its h-optimistic
// class still lands.
const dismissOpen = (): Element[] => [...document.querySelectorAll('details[h-dismiss][open]')]
const MENU_ITEM = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'
document.addEventListener('click', (e) => {
  const item = (e.target as Element).closest?.(MENU_ITEM)
  for (const d of dismissOpen()) {
    if (!d.contains(e.target as Node)) d.removeAttribute('open')
    else if (item && d.contains(item) && !e.defaultPrevented) setTimeout(() => d.removeAttribute('open'))
  }
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  const open = dismissOpen()
  // Prefer closing the dropdown holding focus; if focus is elsewhere, close all.
  const focused = open.filter(d => d.contains(e.target as Node))
  for (const d of (focused.length ? focused : open)) d.removeAttribute('open')
})

// h-scroll-up: a class (the attribute's value, else `h-scroll-up`) that is set
// while the page is scrolled away from the top and the last scroll went up, the
// moment a "back to top" pill is useful. One passive window listener; classes
// change only when that state flips. Elements swapped in later pick up the
// current state when they are wired (initEl).
let lastY = scrollY, up = false
const scrollUp = (el: Element) => el.classList.toggle(attr(el, 'h-scroll-up') || 'h-scroll-up', up)
addEventListener('scroll', () => {
  const y = scrollY, now = y > 0 && y < lastY
  if (y === lastY) return
  lastY = y
  if (now !== up) { up = now; document.querySelectorAll('[h-scroll-up]').forEach(scrollUp) }
}, { passive: true })

// h-contextmenu="<popover id>": right-click opens that popover at the pointer
// instead of the browser's menu (Shift+right-click still gets the native menu).
// With JS off, or a browser without the Popover API, the native menu stays. A
// keyboard-opened context menu (Menu key, Shift+F10) has no pointer position, so
// the popover opens under the element. Popover light-dismiss closes it.
document.addEventListener('contextmenu', (e) => {
  const t = (e.target as Element).closest?.('[h-contextmenu]')
  const menu = t && !e.shiftKey && !ignore(t) && document.getElementById(attr(t, 'h-contextmenu'))
  if (!menu || !menu.showPopover) return
  e.preventDefault()
  const open = () => {
    const r = t.getBoundingClientRect(), s = menu.style
    s.margin = '0'
    s.inset = 'auto'
    menu.showPopover()
    s.left = Math.max(0, Math.min(e.clientX || r.left, innerWidth - menu.offsetWidth)) + 'px'
    s.top = Math.max(0, Math.min(e.clientY || r.bottom, innerHeight - menu.offsetHeight)) + 'px'
  }
  // Linux and macOS fire contextmenu while the button is still down. A popover
  // opened then is light-dismissed by the release, since the press began
  // outside it, so wait for the release (Windows fires after it, and a
  // keyboard-opened menu has no button).
  if (e.buttons) document.addEventListener('pointerup', () => setTimeout(open), { once: true, capture: true })
  else open()
})

// h-key="<shortcuts>": keyboard shortcuts for links and buttons, in the
// aria-keyshortcuts syntax: space-separated alternatives, each a key with
// optional `Control+`/`Alt+`/`Meta+`/`Shift+` prefixes (`n`, `/`, `Control+k`,
// `Escape`, `Space`). The first visible match is clicked, or focused if it is a
// form field. A single-character shortcut without Control/Alt/Meta is ignored
// while typing in a field, so it never eats text. HelmJS mirrors the value into
// aria-keyshortcuts (initEl) so assistive technology announces it.
const EDITABLE = 'input,textarea,select,[contenteditable]'
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.repeat || e.isComposing) return
  const typing = (e.target as Element).closest?.(EDITABLE)
  for (const el of document.querySelectorAll<HTMLElement>('[h-key]')) {
    if (ignore(el) || el.checkVisibility?.() === false) continue
    for (const combo of attr(el, 'h-key').split(/\s+/)) {
      const mods = combo.split('+'), key = mods.pop()!, on = (m: string) => mods.includes(m)
      if ((key === 'Space' ? ' ' : key).toLowerCase() !== e.key.toLowerCase() || on('Control') !== e.ctrlKey ||
        on('Alt') !== e.altKey || on('Meta') !== e.metaKey || (on('Shift') && !e.shiftKey) ||
        (typing && key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey)) continue
      e.preventDefault()
      el.matches(EDITABLE) ? el.focus() : el.click()
      return
    }
  }
})

// h-copy="<text>": a click copies the text to the clipboard instead of following
// the element's link or submitting its form, so a link to a page that shows the
// text ready to select is the JS-off fallback. The async clipboard needs a
// secure context; elsewhere (http on a LAN address) the older copy command is
// tried. If neither works the click goes ahead as normal, to that fallback. On
// success the element gets `h-copied` for two seconds and fires `h:copied`
// (bubbling, detail: { text }), for a "Copied" note.
const copied = (el: Element, text: string) => {
  // A copy from a menu item is a choice made: close its menu, as other items do.
  if (el.matches(MENU_ITEM)) {
    el.closest('details[h-dismiss]')?.removeAttribute('open')
    const pop = el.closest<HTMLElement>('[popover]')
    if (pop?.matches(':popover-open')) pop.hidePopover()
  }
  el.classList.add('h-copied')
  setTimeout(() => el.classList.remove('h-copied'), 2000)
  el.dispatchEvent(new CustomEvent('h:copied', { bubbles: true, detail: { text } }))
}
const execCopy = (text: string): boolean => {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  const was = document.activeElement as HTMLElement | null
  document.body.append(ta)
  ta.focus()
  ta.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { ok = false }
  ta.remove()
  was?.focus?.()
  return ok
}
document.addEventListener('click', (e) => {
  const el = (e.target as Element).closest?.('[h-copy]')
  if (!el || ignore(el) || e.defaultPrevented || e.button !== 0) return
  const text = attr(el, 'h-copy')
  const href = el.matches('a[href]') ? (el as HTMLAnchorElement).href : null
  if (navigator.clipboard?.writeText && isSecureContext) {
    e.preventDefault()
    navigator.clipboard.writeText(text).then(() => copied(el, text), () => {
      if (execCopy(text)) copied(el, text)
      else if (href) location.href = href
    })
  } else if (execCopy(text)) {
    e.preventDefault()
    copied(el, text)
  }
}, true)

// h-back: a link that goes back a page, as the browser's Back button does, when
// that page is this app's: one helmjs navigated from, or one that linked here.
// Otherwise (a shared link, a new tab, JS off) it follows its href, which names
// the page to go up to. A click with a modifier key stays the browser's.
document.addEventListener('click', (e) => {
  const el = (e.target as Element).closest?.('a[h-back]')
  if (!el || ignore(el) || e.defaultPrevented || e.button !== 0) return
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !canGoBack()) return
  e.preventDefault()
  history.back()
})

// Seed the first history entry so going back to it reloads; keep any state an
// app (or an earlier helmjs entry, after a reload) already put there. A page
// another page of this app linked to can go back to it.
const cameFromHere = () => {
  try { return document.referrer !== '' && sameOrigin(document.referrer) && new URL(document.referrer).href !== location.href } catch { return false }
}
if (!history.state) history.replaceState(hstate(location.href, null, 'inner', null, cameFromHere()), '')

// Restore a helmjs history entry by re-fetching it from the server. Only
// idempotent swaps (inner/outer/morph) can be replayed; anything else, a missing
// target, or a failed fetch falls back to a full reload. A newer popstate wins
// over a slower earlier one.
let pops = 0
addEventListener('popstate', async (e) => {
  const s = e.state as HState | null
  if (!s?.h) return
  const n = ++pops
  if (s.title) document.title = s.title
  try {
    const target = s.target && /^(inner|outer|morph)$/.test(s.swap) && $(s.target)
    if (!target) throw 0
    let [html] = await fetchHtml(s.url, s.target!)
    if (n !== pops) return
    if (s.select) html = selectFragment(html, s.select)
    doSwap(target, html, s.swap)
  } catch { location.reload() }
})

// Wire the page last, once everything above is defined: a deferred script runs
// after parsing, so the first HTML is wired at once, and every attribute's code
// (h-scroll-up's, h-key's) must exist by then.
document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start()
