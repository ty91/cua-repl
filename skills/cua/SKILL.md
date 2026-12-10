---
name: cua
description: Drive macOS native GUI apps and Chromium browser tabs through the cua-repl MCP server's persistent JavaScript REPL (cua_driver_repl, cua_driver_repl_reset). Reuse app, browser, and tab handles across cells, batch actions with state checks in one call, observe accessibility trees or semantic_v2 page state, and verify outcomes cleanly. Use instead of calling raw cua-driver tools when operating, automating, or testing a real GUI app or browser page on macOS.
---

# cua

Operate macOS native apps and Chromium browser tabs through `cua-repl` instead of making one-off raw `cua-driver` calls. Keep `app`, `browser`, and `tab` handles alive across cells, batch deterministic steps with `waitFor` in one cell, and verify outcomes from observed UI state.

## MCP Tools

- `cua_driver_repl({ code, timeout_ms? })` — Run a JavaScript cell in a persistent, isolated worker. Top-level `await` and `let`/`const` bindings persist across cells in the same MCP connection. No filesystem, network, shell, or `process.env` access exists inside the worker.
- `cua_driver_repl_reset({})` — Terminate the worker and close the underlying Cua Driver session (including any driver-owned isolated browser). The next cell starts in a fresh context.

Call `await cua.help()` inside a cell whenever you want to re-check live driver capabilities and available methods, or `await cua.metrics()` to inspect session startup, cell duration, driver call timings, and connection reuse.

## Core Workflow

1. **Acquire handle and initial state in Cell 1.** If you know the app or tab, call `cua.getApp(target)` or `cua.getTab(target)` directly; a unique match returns the handle and emits its first AX or `semantic_v2` state in the same output. Otherwise call `cua.getState()`.
2. **Reuse handles and batch known steps.** Keep `app`, `browser`, and `tab` in `const` bindings and chain clicks, typing, `waitFor`, and verification in one cell. Return to the model only when you need to inspect the screen before deciding what to do next.
3. **Suppress intermediate noise with `{ emit: false }`.** Observation methods return structured JS data and emit formatted output by default. Pass `{ emit: false }` on polling or intermediate reads so only the proof you need is emitted.
4. **Use AX / `semantic_v2` first, screenshots when needed.** Use accessibility or semantic refs for buttons, fields, focus, and values. Request `getScreenshot()` only when the needed control is missing from the tree or requires visual verification.

## Native Apps

### Discovery & Handles

- `await cua.getState({ emit? })` — Running apps, windows, and Chromium browser attachment states (attached tabs or `needs_prepare`).
- `await cua.listApps({ runningOnly? })` — Running and installed macOS apps.
- `await cua.listWindows({ app?, pid?, onScreenOnly? })` — Window IDs, PIDs, titles, bounds, and Space flags (`window_sharing_indicator` omitted).
- `await cua.getApp(target)` — Select by app name, bundle ID, or `{ name?, bundleId?, pid?, windowId? }`. Returns `AppHandle` (and emits initial AX state) when unique, or `{ status: "ambiguous", candidates }` when multiple windows match.
- `await cua.launch(target, { bundleId?, name?, urls?, additionalArguments?, webkitInspectorPort?, newInstance?, timeoutMs? })` — Launch a permitted app in the background by bundle ID, display name, or `.app` path and return its `AppHandle` once a window is ready.

### Observation & Actions

- `await app.getAXState({ query?, full?, maxElements?, maxDepth?, timeoutMs?, emit? })` — Returns `{ elements, observations, diff, focusedRef, snapshotId, truncated }`. Within the same `query` scope, emits diffs (`+`, `~`, `-`) by default; pass `full: true` for a full re-read.
- `await app.waitFor(condition, { timeoutMs?, intervalMs?, query?, full?, emit? })` — Poll until `condition` matches: a substring, a declarative object `{ text?, role?, label?, value?, enabled?, focused?, ref? }`, or a JS predicate `(state) => boolean`.
- `await app.getScreenshot({ maxDimension?, emit? })` / `await app.getAXStateAndScreenshot(opts?)` — Emits an MCP PNG image and returns `{ captureId, width, height, scale, windowBounds }`.
- `await app.click(ref | { ref } | { captureId, x, y } | { fromZoom: true, x, y }, { button?, action?, count?, modifiers?, foreground?, postActionWait?, debugImageOut? })`
- `await app.doubleClick(ref | { ref } | { captureId, x, y }, { foreground?, postActionWait? })` · `await app.rightClick(ref | { ref } | { captureId, x, y }, { modifiers?, foreground?, postActionWait? })`
- `await app.typeText(text, { ref?, coordinate?, foreground?, delayMs?, lockedInput?, literal?, postActionWait? })` — Inserts Unicode text (including Korean) literally. Do not pass key names here; use `pressKey`.
- `await app.pressKey(key, { ref?, coordinate?, modifiers?, foreground?, lockedInput?, postActionWait? })` — Sends keys such as `"return"`, `"tab"`, `"escape"`, `"delete"`, arrows, or modified shortcuts (`modifiers: ["cmd"]`).
- `await app.hotkey(keys, { ref?, coordinate?, foreground?, postActionWait? })` — Sends key chords such as `["cmd", "c"]` or `["cmd", "s"]`.
- `await app.setValue(ref | { ref }, value, { postActionWait? })` — Sets popup/dropdown items, single-line native text fields, sliders/steppers, Calc cells, or Finder filenames via AX/scripting without stealing focus.
- `await app.invokeMenu(path, { foreground? })` — Invokes a native menu path such as `["File", "Save As..."]` via accessibility APIs.
- `await app.scroll([target,] { direction, amount?, by?, foreground?, postActionWait? })` — Scrolls the focused scroller (keystrokes) or a targeted `ref` / `{ captureId, x, y }` (wheel).
- `await app.drag(from, to, { button?, durationMs?, steps?, modifiers?, foreground?, postActionWait? })` — Drags between window capture (or zoom) coordinates.
- `await app.bringToFront()` · `await app.setFrame({ x, y, width, height })` · `await app.kill()` — Explicitly activate, move/resize (invalidates prior screenshots), or terminate the app process (closes the handle).
- `await app.verifyState(expect, { stableSamples?, timeoutMs?, includeScreenshot?, emit? })` — Deterministically evaluates 1-8 window/element predicates (`satisfied` / `unsatisfied` / `unknown`; `unknown` never implies `satisfied: true`).
- `await app.readPage({ action: "get_text" | "query_dom", cssSelector?, attributes?, emit? })` — Read-only legacy browser compatibility path for Safari, Firefox, WKWebView, Tauri, or Electron windows not covered by `browser_*`.
- `await app.moveCursor(x, y, { cursorId? })` — Moves the agent cursor overlay to window screenshot coordinates (and triggers background hover where supported).
- `await app.zoom({ x1, y1, x2, y2 }, { emit? })` — Captures a cropped zoom image of the window region and activates `{ fromZoom: true, x, y }` coordinates for `app.click`, `app.typeText`, and `app.drag` until the next screenshot or frame change.

```js
// Cell 1: acquire handle + initial AX state
const app = await cua.getApp("Rex");
```

```js
// Cell 2: reuse handle, act, wait, and verify in one call
await app.click(6);
await app.waitFor(
  (s) => s.observations.some((o) => o.role === "AXTextArea" && (o.value ?? "").includes("❯")),
  { timeoutMs: 8000, emit: false },
);
await app.typeText("안녕하세요");
await app.pressKey("return");
await app.getAXState();
```

## Browser Tabs

Use browser APIs for page content inside supported Chromium browsers; use native app APIs only for browser chrome (address bar, tab strip, native menus) when specifically required.

### Browser & Tab Selection

- `await cua.getBrowser(target)` — Read-only bind to a specific browser window (`name`, `bundleId`, or `{ windowId, pid }`). Returns `BrowserHandle` + tab list if attached, or `{ status: "needs_prepare", code, reason, supportedStrategies }` without side effects.
- `await cua.prepareBrowser({ mode: "isolated_new" | "isolated_named", name? })` — Start a driver-owned isolated Chromium profile and return its bound `BrowserHandle`.
- `await cua.prepareBrowser(target, { strategy: "existing_profile", foreground? })` — Explicitly attach to a specific running user browser window when permitted. Refuses with `BrowserPrepareRefusedError` without changing focus or profile if unauthorized.
- `await browser.listTabs()` — List `{ tabId, url, title, active }` for that browser window.
- `await browser.getTab(target?)` / `await cua.getTab(tabIdOrUrl)` — Select a tab by `tabId` or exact `url` (or omit `target` on a single-tab isolated browser). Returns `{ status: "ambiguous", candidates }` if multiple tabs share a URL; otherwise returns `TabHandle` and emits its initial `semantic_v2` page state.

### Page Observation & Actions

- `await tab.getState({ query?, scopeRef?, role?, name?, text?, continuation?, emit? })` — Reads `semantic_v2` state (`{ tabId, url, title, snapshotId, complete, outline, elements, contentElements }`), prioritizing `in_viewport` and actionable elements.
- `await tab.getScreenshot({ maxDimension?, clip?, emit? })` — Captures tab viewport PNG without invalidating current page refs. Returns `{ captureId, width, height, viewportCssWidth, viewportCssHeight, pixelToCssScaleX, pixelToCssScaleY }`.
- `await tab.goto(url)` — Navigates the selected tab (`http:`, `https:`, `about:`). Keeps `tab` usable and invalidates all previous page refs and captures.
- `await tab.waitFor(condition, { timeoutMs?, intervalMs?, query?, scopeRef?, emit? })` — Accepts a substring, `{ text?, role?, name?, value?, url?, title? }`, or JS predicate `(state) => boolean`.
- `await tab.getByRole(role, { name?, exact?, visibleOnly? })` — Resolves a unique locator from the current snapshot; throws `AmbiguousElementError` if multiple match or `ElementNotFoundError` if none match.
- `await tab.click(locator | ref | { captureId, x, y }, { foreground?, inputRoute? })` — Image pixels passed with `captureId` are automatically converted to viewport CSS pixels via `pixelToCssScaleX/Y`.
- `await tab.typeText(locator | ref, text, { replace?, mode? })` — Types into a verified editable element; pass `{ replace: true }` to replace or clear (`""`) existing text.
- `await tab.scroll("viewport" | locator | ref, { direction?, amount?, deltaX?, deltaY?, foreground?, inputRoute? })`
- `await tab.select(locator | ref, { label | value })` — Selects an option on a native HTML `<select>` without opening its popup.
- `await tab.dialog("inspect" | "accept" | "dismiss", { dialogId?, promptText?, foreground? })` — Inspects or resolves page-owned JS `alert`, `confirm`, `prompt`, or `beforeunload` dialogs (`tab.click()` also passes through open `dialog` metadata).
- `await tab.setInputFiles(locator | ref, files)` — Assigns 1-32 absolute local regular file paths to an `<input type="file">` ref via CDP.
- `await tab.download(locator | ref, { destinationRoot, timeoutMs? })` — Triggers a download through a live ref and saves it inside an explicitly approved directory.
- `await tab.hover(target, opts?)` · `await tab.rightClick(target, opts?)` · `await tab.doubleClick(target, opts?)` · `await tab.drag(from, to, opts?)` — Pointer gestures via `browser_pointer` (`locator | ref | { captureId, x, y }`, with `captureId` pixel coordinates converted to viewport CSS pixels).
- `await tab.setMotionPolicy("reduce" | "default")` — Emulates or clears `prefers-reduced-motion` on a driver-owned isolated browser tab.

```js
// Cell 1: launch isolated browser and open target page
const browser = await cua.prepareBrowser({ mode: "isolated_new" });
const tab = await browser.getTab();
await tab.goto("http://127.0.0.1:3000/search");
await tab.getState();
```

```js
// Cell 2: fill, submit, verify, and navigate on the same tab handle
const input = await tab.getByRole("textbox", { name: "Query" });
const submit = await tab.getByRole("button", { name: "Submit" });
await tab.typeText(input, "테스트", { replace: true });
await tab.click(submit);
await tab.waitFor("Result: 테스트", { timeoutMs: 5000 });
```

## Desktop, Displays, Vision & Clipboard

- `await cua.desktop.getState({ maxDimension?, emit? })` — Full-display PNG capture returning `{ captureId, width, height, originalWidth?, originalHeight?, screenWidth?, screenHeight?, scale }` (`dcap_*`, separate from window `cap_*`).
- `await cua.desktop.getScreenSize()` · `await cua.desktop.getCursorPosition()` — Logical screen size / scale and current OS cursor position in screen points.
- `await cua.desktop.moveCursor(x, y, { foreground?, cursorId?, overlayOnly? })` — Moves the real OS pointer in desktop coordinates (or only the agent cursor overlay with `{ overlayOnly: true }`).
- `await cua.desktop.click({ captureId, x, y }, opts?)` · `typeText(text, opts?)` · `pressKey(key, opts?)` · `hotkey(keys, opts?)` · `scroll({ captureId, x, y }, opts)` · `drag(from, to, opts?)` — Desktop-scoped input using `dcap_*` captures.
- `await cua.parseVisualRegions(captureId, { kinds?, maxRegions?, minConfidence?, emit? })` — Parses registered window (`cap_*`) or desktop (`dcap_*`) captures into text/icon regions.
- `await cua.displays.create({ width?, height?, name? })` · `list()` · `remove(displayId)` — Manages session-owned virtual displays (`1:1` non-Retina, auto-cleaned on session end/reset).
- `await cua.clipboard.read({ includeText? })` — Lists clipboard types (`includeText` defaults to `false` for privacy).
- `await cua.clipboard.write({ text | imagePath | filePath })` — Sets the system clipboard with exactly one payload.

## System, Recording, Cursor, Sessions & Dynamic Bridge

- `cua.system.*`: `checkPermissions({ prompt?, probeDirectCapture? })`, `healthReport({ include?, skip? })`, `getConfig()`, `setConfig(patch)`, `getGuide(topic?)`, `checkForUpdate()`, `installExtension(name, { confirm? })`
- `cua.recording.*`: `start({ outputDir, includeAccessibilityTree?, recordVideo?, redactValues?, stateTimeoutMs? })`, `stop()`, `state()`
- `cua.cursor.*`: `getState()`, `setEnabled(bool)`, `setMotion(opts)`, `setTheme(themeId, { reducedMotion? })`, `setBadge(bool)`
- `cua.sessions.*`: `start(opts?)`, `current(sessionLabel?)`, `list({ cursor?, limit? })`
- `cua.driver.*`: `list()`, `describe(toolName)`, `call(toolName, args?, { emit? })` — Universal escape hatch for any tool exposed by the connected `cua-driver` (including future releases), with automatic `session` injection, cell call limits, metrics, and MCP image/text output caps.
- Handle-bound escape hatches: `app.driverCall(toolName, args?, opts?)` (auto-injects `pid`/`window_id` and rejects closed windows) and `tab.driverCall(toolName, args?, opts?)` (auto-injects `target_id`/`tab_id` and rejects closed tabs).

## Rules & Recovery

- **Background first.** All input actions default to `background` delivery without stealing focus. Pass `{ foreground: true }` only when explicitly needed and allowed.
- **Respect ref and handle lifetimes.**
  - Native element numbers increase monotonically and are never reused after replacement. On `StaleElementRefError`, call `app.getAXState()`.
  - On `WindowClosedError`, re-select the window with `cua.getApp()`.
  - Navigating a tab (`tab.goto`) or taking a new `tab.getState()` expires prior page refs (`StalePageRefError`); navigation also expires prior tab captures (`StaleCaptureError`). Never pass a ref or `captureId` from one window/tab to another.
- **No silent browser fallback.** When `cua.getBrowser()` reports `needs_prepare` or `cua.getTab()` throws `BrowserPrepareRequiredError`, do not fall back to native clicks on browser chrome or another profile. Report the preparation requirement or call `cua.prepareBrowser()` only when authorized.
- **Never blindly retry after timeout.** On `TimeoutError`, the worker resets and earlier bindings are cleared, but inputs already sent may have landed in the app. Re-observe state first before sending any new input.
- **Verify postconditions.** `delivered: true` with `effect: "unverifiable"` confirms dispatch only. Read fresh AX state, `semantic_v2` state, or a screenshot to confirm the actual UI change before reporting completion.
