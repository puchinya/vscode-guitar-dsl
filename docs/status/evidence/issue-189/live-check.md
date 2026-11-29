# Issue #189 live HTTP and browser evidence

Checked on 2026-11-29 (UTC), from macOS arm64 with Playwright Chromium 158.0.8127.18. The browser used a fresh context with service workers blocked. No Cloudflare configuration, Worker deployment, tag, or DNS record was changed.

## HTTP responses

- `https://dev.guitardsl.app/`: HTTP/2 200, `Content-Security-Policy: frame-ancestors 'none'`; no `Access-Control-Allow-Origin` on the HTML response.
- `http://dev.guitardsl.app/`: HTTP 301 to `https://dev.guitardsl.app/`.
- `https://guitardsl.app/`: HTTP/2 200, `Content-Security-Policy: frame-ancestors 'none'`; no `Access-Control-Allow-Origin` on the HTML response.
- `http://guitardsl.app/`: HTTP 301 to `https://guitardsl.app/`.
- A non-font dev asset (`/assets/index-CavfGNku.js`) returned HTTP/2 200 without `Access-Control-Allow-Origin`, including when requested with `Origin: null`.
- Dev Regular `/assets/NotoSansJP-Regular-D-EiiPEO.ttf` returned HTTP/2 200, `Content-Type: font/ttf`, 5,324,144 bytes, `Access-Control-Allow-Origin: *`, and no `Access-Control-Allow-Credentials`.
- Dev Bold `/assets/NotoSansJP-Bold-Da5JtPdP.ttf` returned HTTP/2 200, `Content-Type: font/ttf`, 5,319,680 bytes, `Access-Control-Allow-Origin: *`, and no `Access-Control-Allow-Credentials`.
- The production app root returned HTTP/2 200 with `Content-Type: text/html` but a zero-byte body. The two current dev font URLs return HTTP 404 on production (the response has the rule's ACAO header, but no font body); therefore production font acceptance is **blocked by the currently served production content** and is not counted as a pass.

### Reviewer follow-up readback (2026-11-29 04:23 UTC)

Read-only GETs via `curl -sS -D <headers-file> -o <body-file>` on macOS arm64 confirmed the production blocker and checked the requested host boundaries. The production response remains HTTP/2 200 (`text/html`, 0-byte body, `cf-cache-status: HIT`, CSP `frame-ancestors 'none'`). Production `/favicon.ico` and `/manifest.webmanifest` both return HTTP/2 404 with 0-byte bodies, so the production asset manifest and expected font paths cannot be established from the live site. `www.guitardsl.app` returns HTTP/2 404 with `x-preview-user-error: true`; `wwwdev.guitardsl.app` returns HTTP/2 200. These readbacks do not imply that either marketing hostname should serve the app.

The separate [production content and asset delivery investigation #205](https://github.com/puchinya/vscode-guitar-dsl/issues/205) is open and assigned to `puchinya`, identified from the existing production release Issue #169 / PR #170 ownership. It tracks production deployment/version, asset manifest, and marketing-host routing diagnosis. No deployment, Cloudflare configuration, tag, or DNS change was made. Issue #189 production acceptance remains outstanding.

## Browser observations

- The live dev Preview reported `document.fonts.status === "loaded"`; both Regular and Bold `FontFace` entries were loaded, `document.fonts.check('16px "GuitarDSL Noto Sans JP"')` was true, and no font request failed. The actual font responses above were HTTP 200 with wildcard CORS.
- A synthetic `https://embedder.example/` page attempted to embed `https://dev.guitardsl.app/`. Chromium refused it with `frame-ancestors 'none'`; the child frame became `chrome-error://chromewebdata/` and did not load the app.
- The deployed dev HTML still emits the known warning that `frame-ancestors` is ignored when delivered via a meta element, and its Cloudflare Insights script is blocked by the deployed HTML CSP. These are observations of the currently deployed build; this PR has not been deployed. The local CSP regression test verifies the meta directive is removed while the other directives and `sandbox="allow-scripts"` remain. No unload-related browser message was captured.

![Live dev app and loaded score Preview](dev-preview.png)

![External app framing refused by the browser](external-frame-blocked.png)

## Local verification

Environment: macOS arm64, Node 26.7.0.

- `npm ci`: PASS.
- `npm run build:web`: PASS; existing Vite warning for the ~1.14 MB `workspaceRuntime` chunk.
- Focused Chromium E2E (`frame-ancestors`, sandboxed document replacement/audio cleanup, top-level Back/Forward, Preview close): 4/4 PASS.
- Focused WebKit Preview audio lifecycle regression repeated 10 times: 10/10 PASS. Final tree focused regression repeated three times per engine: Chromium/WebKit 6/6 PASS after waiting for the current document revision and generation across the source render debounce.
- `npm run test:web`: unit 87/87 PASS; Playwright 321/322 PASS. All Issue #189 browser cases passed in Chromium and WebKit. The sole full-suite failure was an unrelated WebKit Drive menu test timing out while waiting for “Connect to Google Drive” during parallel execution; the same test passed alone with `--workers=1 --project=webkit` (1/1).
- `npm run check:help`, `npm run check:ai`: PASS.
- The focused history test records a `back_forward` navigation, zero beforeunload dialogs, and zero `Session History Item Has Been Marked Skippable` warnings after the fix.

## Reviewer remediation verification (2026-11-29)

Environment: macOS arm64, Node 26.7.0. The code under test was unchanged after these runs; later edits updated only this evidence/status text.

- `npm run compile`: PASS.
- `npm run build:web`: PASS; generated the production manifest, JS/CSS, and both font assets. The existing Vite warning for the ~1.14 MB `workspaceRuntime` chunk remains.
- New Lease ordering and delayed-Ready browser regressions in `npm run test:web`: PASS in both Chromium and WebKit (4/4 combined). They cover both Inspector lease orderings, disabled Preview audio until the matching identity/revision ACK, overlapping audio-context prevention, one bounded Ready request, stale Ready rejection, latest queued document delivery, close, and unchanged iframe history.
- `npm test`: the verification chain passed Help, AI, legal, package build, unit tests, and 130 Extension E2Es; 6 Extension E2Es were pending. It then failed the unrelated Issue #162 crossfade-coordinate assertion. The one permitted isolated diagnostic passed 1/1; the Web suite was run separately afterward.
- `npm run test:web`: Web unit tests passed; Playwright finished 324/326. The two WebKit failures were the Issue #178 notification timing assertion and `applies Preview edits to source and rerenders the edited score` observing an already-cleared transient status after the source edit had taken effect. A single isolated run of the latter passed 1/1. No product change was made for these load-sensitive, out-of-scope failures.
- `npm run vscode:prepublish`: PASS (WASM build, compile, and extension bundle). `wasm-pack` used its documented Cargo fallback for `wasm-bindgen`; it exited successfully.
- `npm run check:help`, `npm run check:ai`, `npm run check:legal`, `python3 -m agent_workflow validate-docs --issue 189`, `git diff --check`, and `npx @vscode/vsce ls`: PASS. The VSIX list includes all five curated scores, both Help pages, and the AI instruction/skill/syntax reference, with no docs/tests/src/agent-state/TypeScript-source entries.

These local runs do not replace the current-HEAD GitHub required checks. Production acceptance remains blocked on live content delivery and is tracked separately by Issue #205.

## Follow-up lifecycle review verification (2026-11-29 05:56 UTC)

The follow-up review fixes were verified locally on macOS arm64 with Node 26.7.0. A fresh read-only GET was also made against the live hosts; no deployment or Cloudflare change was made.

- `npm run compile`: PASS; `npm run test:unit`: 1,138 passing; `npm run test:unit --workspace web`: 87 passing; `npm run build:web`: PASS.
- `npm run test:e2e --workspace web -- --grep 'keeps BFCache audio locks independent|recovers a lost lease-state ACK|retries after permanent Ready loss|invalidates an in-flight Preview owner|keeps unsupported frame-ancestors|sandboxed Preview document replacement|synchronizes queued Preview generations|recovers a delayed Preview Ready|closing a Preview owner|Preview redraws preserve top-level Back and Forward'`: **20/20 PASS** across Chromium and WebKit. The tests cover independent Inspector and workspace audio locks, lost state ACK recovery, bounded Ready failure and explicit retry, stale attempt rejection, closing an in-flight owner in Source-only mode, and history entries caused by exceptional bootstrap resets. The reset test measured exactly one history entry per reset in each browser; routine Preview redraws still preserve top-level Back/Forward.
- `npm run check:help`, `npm run check:ai`, `npm run check:legal`, and `git diff --check`: PASS.
- `npm run vscode:prepublish` and `npx --registry=https://registry.npmjs.org --yes @vscode/vsce ls`: PASS. The extension bundle builds with the shared renderer changes; curated samples, Help, and AI assets remain in the package.
- `python3 -m agent_workflow validate-docs --issue 189`: PASS (`valid: true`, no errors).
- At 05:56 UTC, GET `https://dev.guitardsl.app/` returned HTTP/2 200 with CSP `frame-ancestors 'none'`. The dev Regular font returned HTTP/2 200, `Content-Type: font/ttf`, 5,324,144 bytes, and `Access-Control-Allow-Origin: *`; no credentials header was present.
- The same read-only check found production `/` HTTP/2 200 with `text/html` and a 0-byte body, `/manifest.webmanifest` HTTP/2 404 with a 0-byte body, and the current dev Regular font URL on production HTTP/2 404 with a 0-byte body. `www.guitardsl.app/` returned HTTP/2 404 with `x-preview-user-error: true`. Production CSP remained `frame-ancestors 'none'`; the font path response still carries the existing wildcard CORS rule header, but the missing font asset prevents production font acceptance.
- Production content/font acceptance remains blocked and tracked by Issue #205. This follow-up did not alter Cloudflare rules, the Preview iframe sandbox, or security boundaries.

### Lifecycle close-ACK CI follow-up (2026-11-29 06:14 UTC)

- The first current-HEAD GitHub run on `d106fba` reported 162 passing and 5 failing tests in each browser project. All five failures were existing close/IME tests waiting on the legacy `progressionAudioPreviewStopped` signal for a workspace lifecycle lock. The Web protocol now acknowledges the effective combined state instead; the test hook had not been moved to that acknowledgement yet.
- Updated the DEV-only stop-ACK gate and close assertion to hold and observe `progressionAudioLeaseStateAcknowledged` with the workspace lock ID. Runtime close still waits for the effective state ACK; production message validation and security boundaries are unchanged.
- After that update, `npm run compile` passed and the focused Chromium/WebKit command covering the lifecycle, close/IME persistence, CSP, sandbox, audio cleanup, and history cases passed **30/30**. The failed `d106fba` workflow is superseded by the follow-up commit; its replacement required checks must pass before handoff.

### Committed-frame ACK loss and history review follow-up (2026-11-29)

The earlier exceptional `srcdoc` bootstrap reset behavior described above has been removed. The following results apply to HEAD `099fcbfe59db407989bfeb7be27adef3efea9bfe`; they supersede the reset-based recovery and history-entry measurements, while the older entries remain as historical results for their respective commits.

- `npm run build:web`, `npm run compile`, `npm run test:unit --workspace web` (87/87), `npm run check:help`, `npm run check:ai`, and `git diff --check`: PASS.
- Focused browser command: `npm run test:e2e --workspace web -- --grep 'recovers a lost lease-state ACK|retries after permanent Ready loss|bounds a missing committed-frame lease ACK|Preview redraws preserve top-level Back and Forward'`: **6/6 PASS** across Chromium and WebKit. The permanent Ready-loss case begins on an external page, opens the app, forces failure and explicit retry, then verifies one Back reaches the external page and one Forward restores the app source and Preview. The committed-frame ACK case settles document A, drops a lifecycle release ACK, edits B, confirms bounded visible failure with B retained, restores the ACK, invokes safe reload, and confirms B is displayed with audio unlocked.
- The safe-reload regression also clicks the failure action while the Preview stop ACK remains dropped: it reports that playback could not be stopped, keeps the current URL/history and edited source, and does not navigate. After restoring the ACK, the same action reloads and restores the retained draft. Chromium/WebKit: **2/2 PASS**.
- The recovery path does not assign `scoreFrame.srcdoc`. The explicit failure action calls `prepareForReload()` and reloads only if draft persistence, Drive/appData work, editor/workspace activity, Inspector playback, and Preview stop acknowledgement pass their safety checks. A missing bridge can prevent that acknowledgement; the UI reports the block and leaves the page loaded. Lease revision advances at terminal failure, so late ACKs cannot clear the failure state.
- At documentation-only HEAD `4e1230b`, all required GitHub checks (`agent-required-check`, `web-spa-chromium`, `web-spa-webkit`, `safari-smoke`) and marketing validation passed. Both deploy jobs were skipped. No deployment or Cloudflare write occurred.
- Existing live HTTP and production delivery observations remain as recorded above; production font acceptance is still blocked by the zero-byte production app and missing assets in Issue #205. Cloudflare response-header rules, iframe sandbox, and security boundaries were not changed.

### BFCache bootstrap restoration recheck (2026-11-29)

- Focused Chromium/WebKit E2E: **2/2 PASS** for `reconciles a settled Preview when BFCache restores the bootstrap while Source view is hidden`.
- The test settles score A with no Inspector lease, starts Preview playback, enters Source-only mode, and applies a persisted pagehide lock. It then clears the child document body and sends the bootstrap identity through the existing frame-to-parent channel to exercise the bootstrap restoration branch without assigning iframe `srcdoc` or changing navigation history.
- While Source-only mode remains active, obsolete desired/pending/render fingerprints are absent and Preview remains empty. After the page resumes and Score mode becomes visible, the latest unchanged score is rendered and acknowledged in exactly one new attempt at the same document revision. Playback remains stopped, the Inspector lease remains absent, the iframe `srcdoc` attribute is unchanged, and top-level URL/history and frame navigation counts remain unchanged.
- This is a deterministic protocol-branch regression; it does not claim that either browser naturally restored an iframe to bootstrap during a real BFCache traversal.
