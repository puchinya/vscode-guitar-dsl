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
