# Issue #212 Inspector evidence

The implementation follows the approved GUI sources from [Issue #212 comment 7646695048](https://github.com/puchinya/vscode-guitar-dsl/issues/212#issuecomment-7646695048). Their exact source hashes are:

| Approved source | SHA-256 |
|---|---|
| [Dark SVG](../../../specs/gui_design/proposals/issue-212/inspector-212-gui-dark.svg) | `cffaa8998151901d06f85ab9f3bf59f36b22ab833a7530a49f2542d167ba3b9c` |
| [Light SVG](../../../specs/gui_design/proposals/issue-212/inspector-212-gui-light.svg) | `53b0a61c13f2f9ab3573a08dce52b6a059ee6416461b8f3019d7d1695d388005` |

The SVG files are the downloaded originals. They are references only; each PNG below was captured from the running product UI.

## Capture matrix

Both hosts were captured at 260, 300, 360, and 480 CSS px in English and Japanese, using Light and Dark themes. This produced 16 Properties screenshots and 24 additional state screenshots per host (80 PNGs total across Web and VS Code). At each 300 px condition the capture also covers Patterns, Transform, Progression, Analysis, an invalid BPM value, and empty Analysis. A current Web-only empty-document capture adds the visible status/description state at 300 px in Japanese Dark, bringing the set to 81 PNGs.

| Host | Capture run | Geometry and SHA-256 records | Representative screenshots |
|---|---|---|---|
| Web | Chromium E2E against the production web bundle | [web-geometry.json](web-geometry.json) | [300 px EN Dark](web-inspector-properties-300-en-dark.png), [260 px JA Light](web-inspector-properties-260-ja-light.png), [empty document](web-inspector-empty-300-ja-dark.png) |
| VS Code | Extension Development Host 1.150.0 on macOS arm64 | [EN Dark](vscode-geometry-en-dark.json), [EN Light](vscode-geometry-en-light.json), [JA Dark](vscode-geometry-ja-dark.json), [JA Light](vscode-geometry-ja-light.json) | [300 px EN Dark](vscode-inspector-properties-300-en-dark.png), [260 px JA Light](vscode-inspector-properties-260-ja-light.png) |

The VS Code images contain the actual Inspector view body at device scale 2 and omit the outer macOS window frame. Geometry records retain CSS viewport widths, tab-strip widths, selected tab, property row bounds, image dimensions, and each PNG's SHA-256. The capture checks verified exact target widths, no horizontal document or tab overflow, and no label/control/reset overlap.

All 81 PNG hashes and dimensions were rechecked against their geometry records after capture. The empty-document image shows the visible “文書がありません” status and creation guidance with all content panels unmounted. Native VoiceOver and physical audio-device behavior were not exercised in this evidence run.
