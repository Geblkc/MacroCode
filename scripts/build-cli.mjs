#!/usr/bin/env node
/**
 * Headless CLI paketleyici: `src/cli/main.ts` → `dist-cli/macrocode.js`.
 *
 * React, Tauri API'leri ve masaüstü eklentileri pakete GİRMEZ:
 * `@tauri-apps/api/core` → `src/cli/tauriStub.ts` alias'lanır.
 * Diğer `@tauri-apps/*` modülleri tree-shaking ile düşer (CLI yolunda import
 * edilmez).
 */
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';
import { mkdir } from 'node:fs/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const target = path.join(root, 'dist-cli', 'macrocode.js');

await mkdir(path.dirname(target), { recursive: true });

await build({
  entryPoints: [path.join(root, 'src/cli/main.ts')],
  outfile: target,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
  banner: {
    js: '#!/usr/bin/env node',
  },
  alias: {
    '@tauri-apps/api/core': path.join(root, 'src/cli/tauriStub.ts'),
    react: path.join(root, 'src/cli/tauriStub.ts'),
  },
  // Masaüstü eklentileri pakete gömülmez; CLI yolunda hiç çağrılmazlar
  // (dinamik import'lar yalnızca Tauri'de çalışır).
  external: ['node:*', 'fsevents', '@tauri-apps/plugin-*', '@tauri-apps/api/*'],
});

process.stdout.write(`✓ CLI paketi: ${path.relative(root, target)}\n`);
