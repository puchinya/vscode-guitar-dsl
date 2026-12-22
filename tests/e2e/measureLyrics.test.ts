import * as assert from 'assert';
import * as vscode from 'vscode';
import { capturePreviewWebviewScreenshot, evaluatePreviewWebview, waitForPreviewDocument, waitForPreviewIdentity } from './screenshotCapture';
import { showAndFocusDocument } from './workbenchFocus';

suite('Issue 232 measure lyrics', () => {
  test('renders rhythm, TAB and mixed lyrics in the VS Code Preview', async function () {
    this.timeout(90000);
    const examples = [
      ['rhythm', '| C 4.d 4.d 4.d 4.d "Morning light" | G "Open sky" |', 'Morning light'],
      ['tab', '| C | G |\ntab: | 6f0/1 "Morning light" | 1f3/1 "Open sky" |', 'Morning light'],
      ['mixed', 'show_rhythm: true\n| C 4.d 4.d 4.d 4.d "Rhythm" |\ntab: | 6f0/1 "Tab" |', 'Tab'],
      ['syllables', '| C | G |\ntab: | 6f0/1 "Hidden" | 1f3/1 "Open sky" |\nlyr: la', 'Open sky']
    ] as const;
    for (const [name, source, expected] of examples) {
      const doc = await vscode.workspace.openTextDocument({ language: 'guitardsl', content: 'title: Measure lyrics\nkey: C\n' + source });
      await showAndFocusDocument(doc);
      await vscode.commands.executeCommand('guitardsl.showPreview', doc.uri);
      await waitForPreviewDocument();
      const probe = require('../../previewCapo').previewLifecycleProbe as { currentDocumentUri?: string; generation: number };
      for (let i = 0; i < 100 && probe.currentDocumentUri !== doc.uri.toString(); i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      await waitForPreviewIdentity({ documentUri: doc.uri.toString(), documentVersion: doc.version, previewGeneration: probe.generation });
      const rendered = await evaluatePreviewWebview<string>(`document.querySelector('.spread-sheet')?.textContent ?? ''`);
      assert.ok(rendered.includes(expected), `${name} lyric is visible`);
      if (name === 'syllables') assert.ok(!rendered.includes('Hidden'));
      await capturePreviewWebviewScreenshot(`vscode-${name}.png`, 232);
    }
  });
});
