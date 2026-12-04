# Issue #208 Preview evidence

This directory records the approved baseline (`8815ffec81c861b05ba35e3712a01c87519c67de`) and production Vue Preview behavior for Web and the VS Code Extension Host.

## Playback overlay

- `preview-web-chromium-frame-viewport.png` and `preview-web-legacy-baseline-frame-viewport.png` compare the production Vue and pinned legacy renderer with the same eight-measure DSL (`title: Issue 208 Preview compatibility`, `[Verse]`, eight repetitions of `C | G | Am | F |`), English locale, Light theme, Web display mode, seek at 0.75 seconds, and 589 × 594 CSS viewport. The Vue capture is one raster pixel wider because of iframe screenshot framing; the comparison crops that rightmost pixel before computing image differences. `preview-web-baseline-comparison.json` records these conditions.
- `preview-web-overlay-geometry.json` and `preview-web-legacy-baseline-frame-geometry.json` record the active SVG attributes and transformed screen bounds. Both use the same `viewBox`, measure anchor, playhead x coordinate, highlight bounds, fill `#3794ff` at opacity `0.13`, and line `#0078d4` at width `1.5`. SVG attributes match exactly. The score viewport CSS box differs by 1 px, so transformed bounds differ by less than 0.24 CSS px; see `preview-web-baseline-comparison.json` for the measured values and pixel-difference limits.
- `preview-vscode-webview-playing.png` is a 423 × 699 px capture of the real VS Code 1.149.0 Webview with Practice enabled and the Compact guide visible. The test advances a deterministic AudioContext clock before capturing.
- `preview-vscode-current-baseline-webview.png` and `preview-vscode-legacy-baseline-webview.png` compare the Vue and pinned legacy renderer in the same real VS Code Webview at the same DSL (`| C | G | Am | F |` and `mel: | c4/1 d4/1 e4/1 f4/1 |`), Web layout, English locale, Default Dark Modern theme, 0.75-second seek, and 423 × 699 CSS viewport. Their SVG attributes and transformed bounds match exactly in the corresponding `*-geometry.json` files. The screenshot pixel difference is recorded in `preview-web-baseline-comparison.json`.
- `preview-web-overlay-frames.json` and `preview-vscode-overlay-frames.json` record successive requestAnimationFrame samples from the production Vue Web and VS Code surfaces. The traces contain 34 / 6 and 89 / 68 samples / distinct playhead positions, respectively; the tests assert movement across more than two positions.

## Practice Guide and settings

- `preview-web-practice-guide-playing.png` and `preview-web-practice-guide-geometry.json` record the live Practice Guide range, compact grid, active measure, playhead, and panel bounds in Chromium.
- `preview-web-practice-guide-natural-end.png` and `preview-web-practice-guide-natural-end-geometry.json` record the final `29–32/32` Guide page after natural end, including occurrence 31 and its visible final-beat cursor. The production E2E also checks stopped seek across Guide pages, exact-onset visibility, paused page/display changes, and Stop clearing the cursor and score overlay.
- A matching VS Code natural-end screenshot/geometry was **NOT RUN**: the current-head full E2E run stopped at the Issue #164 Workbench focus setup, before PM04. The current-head PM04 runtime assertions are therefore also **NOT RUN**.
- `preview-vscode-overlay-geometry.json` records the active overlay SVG attributes in the VS Code Webview. The Issue #164 guide E2E covers Compact layout, range browsing, grid, melody/diagram visibility, collapse, and unchanged source text.
- The Issue #208 Web and VS Code tests reload or reopen Preview and verify persisted display mode, count-in, metronome, speed, Follow, and Guide preferences. They also verify that transport position, Practice UI mode, loop range, and transient overlay state reset.

## Limits and interpretation

The Web full-frame raster comparison reports 20.15% non-identical pixels (mean absolute RGB difference 9.56/255) after cropping to 589 × 594. Its two host templates rasterize score content at slightly different CSS widths. The VS Code full-frame raster comparison reports 13.23% non-identical pixels (mean absolute RGB difference 2.45/255) at matching 423 × 699 dimensions. Neither raster comparison is a pixel-equality pass; the exact SVG attributes and measured bounds are the geometry evidence. Audio uses a deterministic fake clock for rendering and scheduling assertions. Physical audio output, speaker latency, and device behavior are not verified.
