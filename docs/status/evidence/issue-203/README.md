# Issue #203 Preview evidence

Both files were captured by the Playwright Chromium test `sandboxed Preview keeps one Vue root and stops old playback before the next snapshot can play` at 1280 × 720 px, in English, on the Light workspace theme.

- `preview-web-chromium.png` shows the workspace after a same-document Preview redraw. The score is visible in the retained Preview pane; the screenshot is evidence of appearance, not by itself proof of uninterrupted rendering.
- `preview-frame-trace.json` samples the score SVG on every animation frame while the source changes from a C/G/Am/F score to D/A/Bm/G during playback. It records `sameRoot: true`, `documentOpenCount: 0`, and 76 sampled frames, all with the score SVG present. The test asserts each of these conditions.

The test uses fake audio and a local workspace; it does not contact Google Drive or test physical audio output. The final `npm test` run passed all 354 Chromium/WebKit browser tests, including this case in both browsers. The Firefox suite completed with 176 passed and one flaky retry on the BFCache audio-lock case; the retry passed and the command exited successfully. Production PWA E2E passed 3/3. Safari 26.6.2 smoke passed 7/7 on the final two runs; the first two attempts had a Drive-row click miss, so the smoke now captures row attributes, click delivery, and open tabs on failure.

## Matched-size layout comparison

- `preview-web-chromium-matched-1600x900.png` is a Chromium capture at 1600 × 900 px, matching the viewport and score content of the existing Issue #174 workspace reference. Its Preview iframe was 510 px wide. The Play/Pause/Stop buttons measured 24.5625/20.671875/20.515625 × 30 px, respectively. Their icons used the same 12 px font and had 14 px glyph height; glyph widths were 10.5625/6.671875/6.515625 px.
- The actual Issue #174 reference and this Issue #203 image were compared as pixels. After shifting the current image left by 3 px to align the slightly different splitter position, the 83 × 36 px region containing all three buttons was identical: 2,988/2,988 pixels. The wider 90 × 36 px strip was 3,235/3,240 pixels identical; its five differing pixels are beyond Stop at the seek control. This directly compares the rendered Play/Pause/Stop sizes and glyphs before and after.
- The 1280 × 720 evidence above has a narrower Preview iframe and crosses the existing 440 px responsive breakpoint, so all three buttons use the original fixed 30 px width and 11 px icon font. Comparing those two captures directly made the responsive size change look like a regression.
- The Web Preview shell now also injects the existing `WEB_PREVIEW_STYLE` palette. A focused browser assertion checks the Light toolbar and button colors, 30 px button height, breakpoint-dependent font size, and play glyph. This fixes the actual mismatch introduced by moving the Preview into its shared Vue shell.
