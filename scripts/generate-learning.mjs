import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from '../packages/core/src/index.ts';
import { buildLearningCatalog, renderLearningModule } from './learning-sync-lib.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(repoRoot, 'packages/learning/src/generated/catalog.ts');
const { catalog, errors } = buildLearningCatalog(repoRoot, core);
if (errors.length) {
  console.error(`Learning catalog validation failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  const content = renderLearningModule(catalog);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, content, 'utf8');
  console.log(`Generated ${output.replace(`${repoRoot}/`, '')}`);
}
