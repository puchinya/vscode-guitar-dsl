import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const GUITAR_PHYS_RELEASE = {
  repo: 'puchinya/guitar-phys',
  tag: '0.0.1',
  asset: 'guitar-phys.wasm',
  url: 'https://github.com/puchinya/guitar-phys/releases/download/0.0.1/guitar-phys.wasm',
  sha256: 'a54667bd7c266301f8d47a9b9dac09465352cb3871ad726e126c9dc68c18f1af',
  bytes: 539771
};

const targetPath = resolve('media/ui/guitar-phys.wasm');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function verifyLocal() {
  const bytes = await readFile(targetPath);
  const actualSha = sha256(bytes);
  if (bytes.byteLength !== GUITAR_PHYS_RELEASE.bytes || actualSha !== GUITAR_PHYS_RELEASE.sha256) {
    throw new Error(
      `guitar-phys.wasm integrity mismatch at ${targetPath}: expected ${GUITAR_PHYS_RELEASE.bytes} bytes / ${GUITAR_PHYS_RELEASE.sha256}, got ${bytes.byteLength} bytes / ${actualSha}`
    );
  }
  const module = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(module);
  if (imports.length !== 0) {
    throw new Error(`guitar-phys.wasm must have 0 host imports, got ${imports.length}`);
  }
  console.log(`OK: ${targetPath} (${bytes.byteLength} bytes, sha256=${actualSha})`);
}

async function fetchRelease() {
  const response = await fetch(GUITAR_PHYS_RELEASE.url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Failed to download ${GUITAR_PHYS_RELEASE.url}: HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actualSha = sha256(bytes);
  if (bytes.byteLength !== GUITAR_PHYS_RELEASE.bytes || actualSha !== GUITAR_PHYS_RELEASE.sha256) {
    throw new Error(
      `Downloaded guitar-phys.wasm mismatch: expected ${GUITAR_PHYS_RELEASE.bytes} bytes / ${GUITAR_PHYS_RELEASE.sha256}, got ${bytes.byteLength} bytes / ${actualSha}`
    );
  }
  await mkdir(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp`;
  await writeFile(tempPath, bytes);
  await rename(tempPath, targetPath);
  await verifyLocal();
}

const checkOnly = process.argv.includes('--check');
if (checkOnly) {
  await verifyLocal();
} else {
  await fetchRelease();
}
