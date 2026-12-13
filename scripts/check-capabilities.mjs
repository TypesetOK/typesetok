import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rustPath = path.join(root, 'crates/tok-desktop/src/state.rs');
const tsPath = path.join(root, 'packages/tok-ui/src/platform/tauriHostAdapter.ts');

const rustSrc = fs.readFileSync(rustPath, 'utf8');
const tsSrc = fs.readFileSync(tsPath, 'utf8');

const rustBlock = rustSrc.match(/pub const SUPPORTED_CAPABILITIES:[^=]*=\s*&\[([\s\S]*?)\];/);
const tsBlock = tsSrc.match(/const ALL_TAURI_HOST_METHODS:[\s\S]*?new Set<keyof TokHostMethods>\(\[([\s\S]*?)\]\);/);

if (!rustBlock || !tsBlock) {
  console.error('Failed to locate capability lists in state.rs or tauriHostAdapter.ts');
  process.exit(1);
}

const parseStrings = (block) =>
  Array.from(block.matchAll(/["']([A-Za-z0-9_]+)["']/g), (m) => m[1]);

const rustCaps = new Set(parseStrings(rustBlock[1]));
const tsCaps = new Set(parseStrings(tsBlock[1]));

const missingInRust = [...tsCaps].filter((c) => !rustCaps.has(c));
const missingInTs = [...rustCaps].filter((c) => !tsCaps.has(c));

if (missingInRust.length > 0 || missingInTs.length > 0) {
  if (missingInRust.length > 0) {
    console.error('Missing in SUPPORTED_CAPABILITIES (state.rs):', missingInRust.join(', '));
  }
  if (missingInTs.length > 0) {
    console.error('Missing in ALL_TAURI_HOST_METHODS (tauriHostAdapter.ts):', missingInTs.join(', '));
  }
  process.exit(1);
}

console.log(`Capabilities in sync (${rustCaps.size} entries).`);
