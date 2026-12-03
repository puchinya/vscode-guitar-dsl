import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

await build({
  entryPoints: ['src/extension.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode', 'pdfkit', 'svg-to-pdfkit'],
  outfile: 'out/extension.js',
  sourcemap: false,
  logLevel: 'info'
});

await mkdir('media/ui', { recursive: true });
for (const name of ['ui.js', 'ui.css']) {
  const source = `packages/ui/dist/client/${name}`;
  const target = `media/ui/${name}`;
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}
