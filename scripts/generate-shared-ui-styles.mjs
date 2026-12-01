import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { compileGuitarDslToHtml, buildPreviewModel } = require('../packages/ui/dist/previewHtml.js');
const { renderChordEditorHtml } = require('../packages/ui/dist/chordEditorHtml.js');
const { renderInspectorHtml } = await import('../src/render/inspectorHtml.ts');

function extractStyle(html, name) {
  const match = html.match(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/iu);
  if (!match) throw new Error(`Could not find the original ${name} stylesheet.`);
  return match[1];
}

function scopeStyles(css, surface) {
  const rootSelector = `body[data-guitardsl-surface="${surface}"]`;
  const stylesheet = postcss.parse(css);
  stylesheet.walkRules(rule => {
    rule.selectors = rule.selectors.map(selector => {
      const trimmed = selector.trim();
      if (trimmed === '*') return `${rootSelector}, ${rootSelector} *`;
      if (trimmed === ':root' || trimmed === 'html' || trimmed === 'body') return rootSelector;
      if (/^(?:html|body)\b/iu.test(trimmed)) return trimmed.replace(/^(?:html|body)\b/iu, rootSelector);
      return `${rootSelector} ${trimmed}`;
    });
  });
  return stylesheet.toString();
}

const previewDsl = '[Verse]\nC | G | Am | F |\n';
const previewHtml = compileGuitarDslToHtml(previewDsl);
let previewCss = extractStyle(previewHtml, 'Preview');
const previewDimensions = buildPreviewModel(previewDsl).dimensions;
previewCss = previewCss
  .replace(`max-width: ${previewDimensions.sheetMaxWidthPx}px;`, `max-width: var(--preview-sheet-max-width, ${previewDimensions.sheetMaxWidthPx}px);`)
  .replace(`max-width: ${previewDimensions.continuousMaxWidthPx}px;`, `max-width: var(--preview-continuous-max-width, ${previewDimensions.continuousMaxWidthPx}px);`)
  .replace(`flex: 0 1 ${previewDimensions.sheetMaxWidthPx}px;`, `flex: 0 1 var(--preview-sheet-max-width, ${previewDimensions.sheetMaxWidthPx}px);`);

const emptyLabels = new Proxy({}, { get: () => '' });
const chordHtml = renderChordEditorHtml(emptyLabels, '', 'en');
const inspectorHtml = renderInspectorHtml('en', { kind: 'empty' }, 'vscode-resource:', 'shared-ui');
const scoped = [
  scopeStyles(previewCss, 'preview'),
  scopeStyles(extractStyle(inspectorHtml, 'Inspector'), 'inspector'),
  scopeStyles(extractStyle(chordHtml, 'Chord Editor'), 'chord')
].join('\n');
const output = resolve(root, 'packages/ui/.generated/shared-surfaces.css');
await mkdir(dirname(output), { recursive: true });
await writeFile(output, scoped, 'utf8');
