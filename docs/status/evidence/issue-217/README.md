# Issue #217 screen evidence

The screenshots show the shared tutorial with the existing editor visible. Web captures use Chromium. VS Code captures use the Extension Development Host.

| Host | Light | Dark | Narrow |
|---|---|---|---|
| Web | [Light](web-tutorial-en-light.png) | [Dark](web-tutorial-en-dark.png) | [Narrow](web-tutorial-en-narrow.png) |
| VS Code | [Light](vscode-tutorial-en-light.png) | [Dark](vscode-tutorial-en-dark.png) | [Narrow](vscode-tutorial-en-narrow.png) |

Web capture uses `GUITARDSL_E2E_CAPTURE_217=1 npm run test:e2e --workspace web -- --project=chromium --grep 'Issue #217 tutorial visual evidence'`.

VS Code capture uses `GUITARDSL_E2E_CAPTURE_SCREENSHOTS=1 GUITARDSL_E2E_CAPTURE_217=1 GUITARDSL_E2E_GREP='Issue #217' npm run test:e2e` outside the command sandbox with Electron and Node overrides cleared. Captures use an isolated test profile.
