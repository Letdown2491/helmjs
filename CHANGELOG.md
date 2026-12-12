# Changelog

All notable changes to HelmJS are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) (pre-1.0: minor
versions may include breaking changes).

Entries for 0.1.0 to 0.6.0 are reconstructed from commit history and are approximate.

## [0.18.0] - Unreleased

A Back link that goes back. The bundle grows to 7,504 B gzipped. Nothing changes for pages that don't use `h-back`.

### Added
- **`h-back`: a Back link inside the page.** When the page before is this app's, a click goes back to it as the browser's Back button does, keeping its place. On a first page, a shared link or a new tab it follows its `href`, which names the page to go up to, and with JS off it is a plain link. Each history entry records whether the page before it is this app's, in the new `HState.back`.

## [0.17.3] - 2026-12-12

### Fixed
- **Start-up with `h-scroll-up` in the first HTML.** A deferred script wires the page as soon as it runs, and it did so before `h-scroll-up`'s code was defined, so an `h-scroll-up` element in the page's first HTML threw. Everything set up after that point was lost: Escape closing `h-dismiss` menus, `h-contextmenu`, `h-key` and `h-copy`. HelmJS now wires the page only after all of its code is defined. The bundle is 7,391 B gzipped.

## [0.17.2] - 2026-12-12

### Fixed
- **`h-contextmenu` on Linux and macOS.** There, `contextmenu` fires while the right button is still down, so the popover opened and the button's release light-dismissed it at once. The menu now opens when the button is released. Windows, which fires after the release, and menus opened from the keyboard open at once as before. The bundle is 7,386 B gzipped.

## [0.17.1] - 2026-12-12

### Fixed
- **`h-copy` on a boosted page.** Under `h-boost`, a copy link copied its text and then also loaded its fallback page. Boost now leaves an `h-copy` link or form to `h-copy`, so the copy stands, and a copy that fails still reaches the fallback page. The bundle is 7,350 B gzipped.

## [0.17.0] - 2026-12-11

Copy to the clipboard without app script, and menus that close the moment you choose. The bundle grows to 7,348 B gzipped. Nothing changes for pages that don't use `h-copy` or menu roles.

### Added
- **`h-copy="<text>"`: copy to the clipboard.** A click copies the value instead of following the element's link or submitting, so a link to a page showing the text is the JS-off fallback. It uses the async clipboard in a secure context and the copy command elsewhere, and follows the link when neither works. A successful copy adds `h-copied` for two seconds, fires `h:copied`, and closes the menu when it came from a menu item.

### Changed
- **Choosing a menu item closes its `h-dismiss` menu.** A click on an element with `role="menuitem"`, `menuitemcheckbox` or `menuitemradio` inside an open `h-dismiss` `<details>` now closes it, as the ARIA menu pattern does, so a choice reads as made the moment it's clicked instead of when its request returns. The close waits until the click has been handled, so the item's form still submits and its `h-optimistic` class still lands; a click whose default is prevented leaves the menu open. Other clicks inside the menu still leave it open.

## [0.16.0] - 2026-12-07

Three opt-in interaction attributes that let a shared design work without app-specific script. Each needs no request and falls back to plain HTML with JS off. The bundle grows to 6,985 B gzipped.

### Added
- **`h-scroll-up`: back-to-top pills.** Sets a class (the value, else `h-scroll-up`) while the page is scrolled away from the top and the last scroll went up. One passive scroll listener; content swapped in later picks up the current state. (#1)
- **`h-contextmenu="<popover id>"`: context menus.** Right-click opens the named popover at the pointer instead of the browser's menu, kept inside the viewport; a keyboard-opened context menu opens under the element; Shift+right-click keeps the native menu. (#2)
- **`h-key`: keyboard shortcuts.** Binds keys to links, buttons and fields in `aria-keyshortcuts` syntax (`n`, `/ Control+k`, `Escape`). Single-character shortcuts never fire while typing; the value is mirrored into `aria-keyshortcuts` for assistive technology. (#3)

## [0.15.0] - 2026-12-07

This release comes out of the first full audit of HelmJS. It fixes leaks, races and places where the browser's native action slipped through, closes a few security gaps, and fixes packaging. The bundle is still smaller than 0.14.4: 6,455 B gzipped, against 6,494.

### Changed (action needed)
- **New package name: `@letdown2491/helmjs`.** The unscoped `helmjs` on npm belongs to an unrelated project, so the old install lines installed someone else's code. Install with `npm install @letdown2491/helmjs`, or load `https://unpkg.com/@letdown2491/helmjs`.
- **The bundle is an IIFE.** Loaded with a plain `<script>`, the old ESM build put about 50 minified names on `window` (overwriting jQuery's `$`, and breaking whenever a later script declared one of them). It now defines no globals and works as a classic script, a module script, or an import.
- **A bare number in a duration is now milliseconds everywhere.** `every 500` used to mean 500 seconds and `debounce:1s` meant 1 ms. Now `debounce`, `throttle`, `delay`, `every` and the `h-prefetch` TTL all read `300` as 300 ms and accept `ms`, `s` and `m`. Durations written with units behave as before.
- **HelmJS's request headers go to same-origin URLs only.** `H-Request`, `H-Current-URL`, `H-Target` and `H-Selection-*` no longer leak the page URL to other origins or force a CORS preflight there. Your `h-headers` are still sent everywhere.
- **`<form h-delete>` sends its fields.** They used to be dropped entirely (a CSRF token included); they now go in the query string, as for GET.
- **A submit button overrides any request attribute of its form,** including `h-confirm`, `h-disable`, `h-indicator`, `h-include`, `h-push-url` and the rest, and a non-empty `h-post`/`h-put`/`h-patch`/`h-delete` value on it sets the URL, as `h-get`'s already did.
- **Cancelling `h:init` now leaves the element unenhanced for good,** rather than retrying each time its subtree is processed again.

### Fixed
- **`debounce` and `throttle` no longer let the native submit or navigation through.** The browser default is now prevented the moment HelmJS handles the event, before the delay, so a debounced form can't submit natively and `h-confirm` can't be bypassed by a fast second click.
- **`h-sse` connections close when their element leaves the page.** Before, every boosted navigation to a page with `h-sse` opened another connection; over HTTP/1.1, about six of them exhausted the browser's per-origin limit and every later request to the site hung.
- **`from:` listeners, intersect observers and polling are released when their element leaves the page,** including a sentinel that never intersected. Detached elements no longer keep sending requests.
- **`h-sync="drop"` can no longer stop an element firing for good** after a cancelled `h:before-request` or a setup error.
- **A failed prefetch no longer breaks its link for the TTL;** the click makes a fresh request. Prefetched responses are also keyed by target, so one fetched for `#a` is never swapped into `#b`.
- **Morph keeps mixed text and elements** (it used to keep only the first element), removes every stale attribute (it skipped every other one), and re-wires the target, so a morphed `h-post="/unlike"` posts to `/unlike` and elements that gain `h-*` attributes bind.
- **An inline SVG `<title>` no longer becomes the page title.** The page title is applied only when a swap goes ahead, not on an error or a cancelled swap.
- **Setup errors such as an invalid selector now raise `h:error`** instead of an unhandled rejection.
- **A relative `H-Retarget` that misses on a 4xx/5xx still fires `h:error`** (and reverts `h-optimistic`).
- **`h:error` and `h:swapped` reach the document when the requesting element was removed mid-request,** so `h-optimistic` reverts and app listeners see them.
- **Indicators and disabled controls are reference-counted,** so overlapping requests don't clear them early, and controls you disabled yourself stay disabled.
- **One malformed `href` inside `h-boost` no longer stops later links being enhanced.**
- **Boosted forms with a `target` attribute or a cross-origin `action` stay native,** like boosted links.
- **`h-include` serializes like a form:** unchecked boxes, disabled fields and buttons are skipped, every selected option is sent, and a container contributes all its fields.
- **A GET form replaces its action's query string,** as a native submission does.
- **A deferred `h:before-swap` swap from a superseded request steps aside,** and `cfg.signal` lets listeners abort their own async work.
- **`h-optimistic`: a failed repeat click reverts to the original state.**
- **Back/forward:** entries pushed by `append`/`prepend`/`before`/`after` swaps reload instead of duplicating content, a slower earlier restore never lands over a newer one, and a non-2xx restore or `H-Location` falls back to a real navigation instead of swapping an error page into `<body>`.
- **`h-trigger` modifier values may contain `:`** (escaped selectors in `from:`).
- **A cross-origin `H-Push-Url` is ignored** instead of reporting `h:error` after a successful swap.
- **`h:sse-connect` fires when the connection opens,** not when it is created.
- **The first history entry keeps any state already there.**

### Security
- **`h-allow-cross-origin` no longer allows `javascript:` redirects.** With the opt-in, `H-Redirect` follows only `http:` and `https:` targets.
- **A submit button inside `[h-ignore]` can no longer override a form outside it.**
- **Documented cross-origin exfiltration** by injected markup and the CSP `connect-src` defense.

### Packaging and tooling
- **Smaller build:** terser runs a second pass after esbuild, internal property names are mangled, and zopfli writes the gzip. All reproducible.
- **TypeScript types ship with the package** (`HConfig`, `BeforeSwapDetail`, `HState`, `SwapStrategy`, `HttpMethod`) and no longer declare globals.
- **CI** runs the typecheck, the tests against both the source and the minified bundle, and the dist freshness check. The pre-commit hook now checks the staged source, and `npm publish` runs everything first.
- **49 new tests,** covering SSE, intersect, morph, `h-include`, `h-focus`, `h-replace-url`, `h-ignore`, `debounce`/`throttle`/`once`/`from:`, `h-sync="drop"`, titles, history restore and packaging. The manual demo page (`test/index.html`) gained sections for every feature since 0.8.
- **Dev dependencies updated** (esbuild 0.28, jsdom 31); `npm audit` is clean.

## [0.14.4] - 2026-07-03

### Fixed
- **`h-sync="abort"` no longer lets concurrent requests slip through.** The
  in-flight abort controller lives in a single per-element slot. When a request was
  superseded (a newer trigger aborted it under `h-sync="abort"`), the aborted
  request's `finally` unconditionally cleared that slot: but the slot now held the
  *successor's* controller, so a third trigger found it empty and failed to abort
  the second request. Two requests could then be in flight at once and their swaps
  land out of order: the exact race `abort` exists to prevent (search-as-you-type,
  fast polling). The `finally` now clears the slot only if it still points at its
  own controller. Confirmed with a regression test (A aborts, B supersedes, C must
  still abort B).

### Performance
- **`h-trigger="intersect"` no longer leaks when its sentinel is swapped away.** The
  `IntersectionObserver` was only disconnected on the `once` modifier, so an
  intersect trigger removed from the DOM kept the observer (and the detached
  element) alive. It now disconnects when the element leaves the document, matching
  the `every` poller's detach guard. Same fix applied to `h-prefetch="intersect"`.
- **Prefetch cache is now bounded.** Speculative `h-prefetch` entries were only
  evicted on consumption, so hovering or scrolling past many links without clicking
  grew the cache without limit (each entry pins a `Response` + its text). It now
  sweeps expired entries and caps at 50, evicting oldest-first.

### Security
- **Documented the untrusted-HTML hazard.** Since swaps use `innerHTML`/`outerHTML`
  and HelmJS auto-initializes `h-*` attributes in any inserted subtree, unescaped
  user-generated HTML can smuggle in directives (e.g. `h-trigger="load"`) that fire
  same-origin, cookie-bearing requests: HTML injection escalating to automatic CSRF.
  The README now spells this out and recommends wrapping raw-user-HTML regions in
  `[h-ignore]` in addition to normal server-side escaping.

### Changed
- **Internal refactor, no behavior change.** Consolidated duplicated logic
  alongside the fixes above: a single `MUT_METHODS` constant for the mutating verbs
  (was three inline literals), a `mergeHeaders` helper for the `h-headers`
  JSON-over-base merge (request + prefetch paths), a `fetchHtml` helper for the
  fetch-and-strip-title dance (client navigation + history restore), and a shared
  `swapMsg` for the SSE route/default handlers.

## [0.14.3] - 2026-07-02

### Fixed
- **Bare mutating-method elements (`h-post`/`h-put`/`h-patch`/`h-delete`) bind
  on any element again, not just `<form>`.** A form-less control like
  `<button h-post="/x?y=1" h-target="#z" h-swap="outer">` had gone inert: a click
  fired no request and bound no handler, even though `h-get` on the same bare
  button worked. It regressed in the 0.14.x line. The mutating verbs were gated
  behind two `<form>`-only checks: element discovery (`process`) only matched
  `form[h-post][action]` and never a bare `[h-post]`, and `findMethod` only
  resolved a method inside `if (tag === 'FORM')`. Both now mirror `h-get`: the
  discovery selector matches `[h-post], [h-put], [h-patch], [h-delete]` on any
  element, and `findMethod` falls back to the `h-{method}` attribute's own value
  as the URL when the element isn't a form. The request carries no body (data
  rides the URL query string, e.g. `?token=…`), and `click` is the default
  trigger, so `h-confirm`, `h-disable`, `h-target`/`h-swap`, and `h-sync` all
  apply as on any other requesting control. An element with both `h-get` and a
  mutating verb still resolves to GET (unchanged). The `<form>` path (submitter
  `formaction`/`formmethod`/`h-*` override, boosted-form method derivation) is
  untouched. This restores form-less mutations like favorite-toggle stars and
  Undo buttons, which legitimately shouldn't need a wrapping `<form>`.

## [0.14.2] - 2026-07-02

### Added
- **`h-dismiss`: opt-in light-dismiss for `<details>` dropdowns.** Native
  `<details>` don't close on an outside click or Escape (the browser only
  implements that "light dismiss" for the Popover API), so `<details>` used as
  dropdowns (a menu, a switcher, an inline confirm) stay open until you click
  their `<summary>` again. Add `h-dismiss` to a `<details>` and, while it's open,
  a click outside it or an Escape keypress closes it (`removeAttribute('open')`).
  Opt-in, so genuine disclosure `<details>` (FAQ expandos) are unaffected.
  Implemented as two delegated document listeners registered once, so it covers
  every current and future `h-dismiss` element (including server-rendered ones
  swapped in/out by helmjs) with no per-element wiring. Clicks inside the open
  panel never dismiss (a `details.contains(target)` check), so it composes with a
  nested `<form h-post>` (an inline delete-confirm): the submit inside still
  submits, an outside click just closes it. Multiple open dropdowns all close on
  one outside click. Enhancement-only: with JS off the `<details>` still toggles
  via its `<summary>` as before.

## [0.14.1] - 2026-07-01

### Fixed
- **`h-confirm`: a cancelled confirm no longer triggers the native submit.** On a
  `<form>` (or submit button), declining the `confirm()` dialog returned from the
  handler *before* `evt.preventDefault()` ran, so the browser performed the native
  form submission anyway: a cancelled destructive action (a delete form) still
  POSTed and the page navigated/reloaded (data loss). The default is now claimed
  at the top of the trigger handler (guarded by `evt.cancelable`) the moment
  helmjs commits to handling the event, so every early return (a declined
  `h-confirm` and a dropped concurrent request (`h-sync="drop"`) alike) can no
  longer fall through to a native submit/navigation. Graceful degradation is
  unchanged: it's the JS-off path (the listener never binds), not a mid-handler
  bail-out.

## [0.14.0] - 2026-07-01

### Added
- **`H-Current-URL` request header.** Every helmjs-initiated request (boosted
  nav, `h-get`/`h-post` and other triggers, prefetch, and history restore) now
  carries the document's current location as `H-Current-URL:
  location.pathname + location.search`. This lets the server give one shared,
  unmodified control page-dependent behavior based on where it was activated,
  without the page threading a per-context flag onto the control. htmx parity:
  `HX-Current-URL`. Purely additive: a header alongside the existing `H-Request`.
- **Trigger-relative `H-Retarget`.** `H-Retarget` now understands htmx-style
  keywords resolved against the element that made the request (the trigger)
  rather than the document: `this` (the trigger itself), `closest <selector>`
  (`trigger.closest(...)`), and `find <selector>` (`trigger.querySelector(...)`).
  Any other value keeps the existing document-wide `querySelector` behavior. The
  trigger is remembered for the request's duration, so relative resolution still
  works after the async round-trip; if it can't resolve when the response lands
  (e.g. the trigger's row was already removed), the swap is skipped gracefully
  (no throw, no mis-target) instead of falling back to the original target. This
  composes with `H-Reswap` and an empty body: `H-Retarget: closest .note` +
  `H-Reswap: outer` removes (empty body) or replaces (fragment body) that whole
  card. Together with `H-Current-URL`, a single generic list-item button can be
  dismissed/replaced in-place on one page and left alone on another, driven
  entirely by response headers with no per-page markup and no `id` bookkeeping.

## [0.13.0] - 2026-06-26

### Added
- **`h-reset`: clear a form after a successful swap.** A boolean opt-in on a
  `<form>`. After a real swap, HelmJS calls `.reset()` on the form that *triggered*
  the request (not the swap target), so a compose form that appends its result
  elsewhere (a sent DM landing in `#dm-messages`) still clears its own fields. It
  runs only on a successful swap, never on `h:error` or a 4xx/5xx placement, so a
  draft survives a failed submit. Runs before `h-focus`, so a cleared field is what
  gets refocused: clear → refocus → ready to type. Opt-in by design: absent, forms
  keep their values (what search/filter forms want). Replaces the OOB-re-emit-an-
  empty-field boilerplate apps used to clear compose forms.
- **`visible` modifier on `every`.** `h-trigger="every 30s visible"` pauses polling
  while the tab is hidden (`document.hidden`) and fires once immediately on return
  to catch up, then resumes the interval: no wasted relay/Tor round-trips on a
  backgrounded tab, and fresh state the instant you come back instead of at the next
  interval boundary. The catch-up fire inherits `every`'s default `h-sync="abort"`,
  so returning can't stack requests; the `visibilitychange` listener is removed when
  the element detaches. Purely additive: bare `every` polls regardless of visibility
  exactly as before.

## [0.12.0] - 2026-06-21

### Added
- **Configurable `h-scroll` animation.** `h-scroll` now accepts an optional
  behavior modifier after the target: `h-scroll="top instant"`,
  `h-scroll="#anchor smooth"`, etc. (`instant`/`auto`/`smooth`). This gives
  per-element control over the post-swap scroll, so a boosted full-page
  navigation can jump to the top the way a native navigation does instead of
  animating from a deep scroll position. Behavior defaults to `smooth` as before,
  and `prefers-reduced-motion: reduce` now downgrades the default to an instant
  jump (an explicit `smooth` still wins). Purely additive: bare `h-scroll="top"`
  and friends are unchanged.

## [0.11.0] - 2026-06-19

### Added
- **Global busy state (`data-h-busy`).** While one or more HelmJS requests are in
  flight, HelmJS sets a boolean `data-h-busy` attribute on `<html>` and removes it
  when the last one settles, so a site-wide loader (progress bar, busy cursor, dimmed
  shell) is pure CSS with no per-element plumbing, even across boosted links inside
  user-generated content. It is reference-counted (toggled only on the `0`↔`1` edge,
  covering success, error, and abort), so overlapping requests never clear it early.
  Background work is quiet by default: background triggers (`every`, `load`,
  `intersect`) and `h-prefetch` fetches are excluded so polling and lazy-loading don't
  flash the loader. `h-busy` overrides per element: `h-busy="false"` keeps a foreground
  request out of the count, `h-busy="true"` opts a background one in. Document-level
  `h:busy` / `h:idle` events fire on the same edges for JS reactors. Purely additive:
  existing apps see no behavior change, and `h-indicator` / `.h-loading` are unaffected.

### Security
- **Prefetch is now same-origin only.** `h-prefetch` no longer speculatively fetches a
  cross-origin `href` on hover/focus/intersect (such a GET can't be read back under
  CORS anyway, but would still hit a third party with the `H-Request` headers before
  the user commits).
- **Request-setup affordances can't be stranded.** The in-flight UI side effects
  (`h-disable`, the `h-indicator` `.h-loading` class, and the `data-h-busy` counter)
  are now activated inside the request `try`, so a throw during setup (e.g. an invalid
  `h-optimistic-target` selector) reverts them via the `finally` instead of leaving
  controls disabled or the loader stuck.

## [0.10.0] - 2026-06-19

### Added
- **`h-optimistic` optimistic UI.** `h-optimistic="class:NAME"` toggles `NAME` on a
  local element the instant the request is triggered, so an action control reflects
  its new state without waiting a full round-trip. The element is resolved from
  `h-optimistic-target` (selector), else the resolved swap target, else the triggering
  element. The normal response swap reconciles the guess (server truth wins; if the
  optimistic element *is* the swap target, the swap replaces it outright), and an
  `h:error` reverts the class to its pre-toggle value. The class persists through a
  deferred swap (e.g. a sign-and-resubmit `before-swap` seam) until its continuation
  swaps or errors, so it never clears merely because a request finished without an
  immediate swap. Enhancement-only: the zero-JS baseline is unchanged. Only the
  `class:` op exists today; the value grammar is left open to extend.

## [0.9.0] - 2026-06-19

### Changed
- **View Transitions are now opt-in (BREAKING).** Previously every swap was wrapped
  in `document.startViewTransition` whenever the browser supported it. Because the
  API runs one transition at a time and cross-fades the whole viewport, rapid or
  concurrent partial swaps (infinite scroll, `intersect`/`load` lazy-loaders, polling,
  OOB) ghosted, and whole-page cross-fades are wrong for most partial updates. Swaps
  now apply **instantly by default**. Opt in per-swap with `h-swap="… transition"` or
  the `h-transition` attribute, or globally with `<html h-view-transitions>` (which
  restores the old behavior). The skipped-transition handling from 0.8.2 still applies
  to the opted-in path. `HConfig` gains a `transition` boolean a `before-request`
  listener can toggle.

## [0.8.2] - 2026-06-19

### Fixed
- **Skipped View Transitions no longer throw.** Only one View Transition runs at a
  time, so near-simultaneous swaps (multiple `intersect once` loaders, OOB, polling)
  skip each other's transitions, rejecting `ready`/`finished` with a benign "Skipped
  ViewTransition" `DOMException`. That awaited rejection surfaced as an uncaught
  promise rejection, filling the console. HelmJS now awaits `updateCallbackDone`
  (the swap still applies) and swallows the skip rejection, while a genuine error in
  the swap callback still propagates as `h:error`.

## [0.8.1] - 2026-06-19

### Added
- **`h-trigger="load"` fires once on init** (lazy hydration), instead of silently
  doing nothing on elements that never emit a native DOM `load` event. Fires as soon
  as the element is wired into the DOM (including swapped-in markup), regardless of
  visibility; an optional `delay:<n>` staggers it. On an `<img>` it fires on init,
  not on the image's network load (htmx parity).

## [0.8.0] - 2026-06-19

### Added
- **Submit-button overrides.** When a form is submitted via a specific button, that
  button overrides the form's request config: native `formaction`/`formmethod`, and
  `h-get`/`h-post`/`h-put`/`h-patch`/`h-delete`/`h-target`/`h-swap`/`h-select`/`h-headers`,
  each falling back to the form's value when the button doesn't set it.
- **`h-insert` text insertion.** A click action that splices `h-insert`'s text into
  the `h-insert-target` input/textarea at the live caret, optionally replacing a
  caret-anchored token (`h-insert-replace` regex), then refocuses and fires a
  bubbling `input`. The one swap-less primitive (caret editing isn't a DOM swap).
- **`h-selection` caret headers.** Opt in to sending a field's caret as
  `H-Selection-Start`/`H-Selection-End` request headers so the server can detect the
  active token exactly when editing mid-text.
- **`h-combobox` keyboard navigation.** Arrow/Enter/Escape navigation of a
  `[role=option]` suggestion dropdown; the highlighted item carries the `h-active`
  class and ARIA state. Active state lives in the DOM, so it survives the server
  re-rendering the list, and a server-rendered `h-active` option makes Enter pick it.
- **Re-enterable `h:before-swap` seam.** A canceling listener can call
  `detail.swap(html, response?, url?)` to do async work and feed content back through
  the normal swap pipeline; hardened with a double-swap guard and a URL override.
- **Reproducible build artifacts.** A committed `dist/helm.js.gz` (gzip `-9 -n`, no
  embedded timestamp) plus a pre-commit hook that blocks commits when `dist/` is stale
  relative to `src/`.

### Changed
- **Boosted-GET auto-push is now scoped to real navigations** (default trigger +
  whole-`body` target). In-place/background GETs (pollers, lazy hydration,
  infinite-scroll sentinels, sub-region updates) no longer rewrite the address bar;
  `h-push-url` is the explicit override in both directions.
- **Polling folded into `h-trigger="every Ns"`** and the `h-get` URL source
  generalized so any element can drive a request from its own `h-get` value. Polling
  now defaults to `h-sync="abort"`.
- **Intersection modifier renamed `rootMargin` → `root-margin`** for consistency with
  every other kebab-case modifier.
- **Event renames:** `h:before` → `h:before-request`, `h:after` → `h:before-swap`,
  `h:inited` → `h:ready`.

### Fixed
- An unknown `h-swap` value now falls back to `inner` instead of silently performing
  no swap.

## [0.7.0] - 2026-06-18

### Added
- Server-driven response headers (`H-Retarget`, `H-Reswap`, `H-Reselect`,
  `H-Push-Url`, `H-Replace-Url`, `H-Trigger`, `H-Redirect`, `H-Location`, `H-Refresh`).
- `h-boost` progressive enhancement of plain `<a href>`/`<form action>`.
- Same-origin hardening for response-driven navigation (cross-origin opt-in via
  `h-allow-cross-origin`).
- `[h-error]` convention for placing error responses; `h-disable` for request-time
  disabling.
- A jsdom-based automated test suite.

### Changed
- Default swap is now `inner`.
- API slim-down: removed the OOB `value`/`replace`/`merge` input-manipulation
  strategies (OOB is for DOM updates).
- Collapsed the disable attributes into a single `h-disable`.

## [0.6.0] - 2025-12-20

### Added
- `h-include` to pull additional fields into a request.

### Changed
- Expanded swap and out-of-band handling.

## [0.5.0] - 2025-12-19

### Added
- `h-prefetch`: prefetch on hover/focus/intersect.

## [0.4.1] - 2025-12-15

### Added
- `<title>` handling in out-of-band updates.

## [0.4.0] - 2025-12-12

### Added
- `h-focus` to focus an element after a swap.

### Changed
- Improved type safety.

## [0.3.1] - 2025-12-12

### Fixed
- Send `H-Target` request headers.

## [0.3.0] - 2025-12-11

### Added
- Live-query features (polling).

## [0.2.0] - 2025-12-11

### Added
- Additional API functionality over the initial release.

## [0.1.0] - 2025-12-11

- Initial release: `h-get`/`h-post`/`h-put`/`h-patch`/`h-delete`, `h-target`,
  `h-swap`, `h-trigger`.
