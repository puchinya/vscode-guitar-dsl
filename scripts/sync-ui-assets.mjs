import { copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const output = resolve('media/ui');
await mkdir(output, { recursive: true });
await copyFile(resolve('packages/ui/dist/client/ui.js'), resolve(output, 'ui.js'));
await copyFile(resolve('packages/ui/dist/client/ui.css'), resolve(output, 'ui.css'));
