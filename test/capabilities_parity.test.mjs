import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function extractStringArray(source, anchor) {
  const start = source.indexOf(anchor);
  assert.notEqual(start, -1, `Anchor not found: ${anchor}`);
  const eq = source.indexOf('=', start);
  assert.notEqual(eq, -1, `Assignment not found after ${anchor}`);
  const open = source.indexOf('[', eq);
  const close = source.indexOf(']', open);
  assert.ok(open !== -1 && close !== -1, `Array bounds not found after ${anchor}`);
  const body = source.slice(open + 1, close);
  return [...body.matchAll(/["']([A-Za-z0-9_]+)["']/g)].map((m) => m[1]);
}

test('SUPPORTED_CAPABILITIES matches ALL_TAURI_HOST_METHODS', () => {
  const stateRs = fs.readFileSync(path.join(rootDir, 'crates/tok-desktop/src/state.rs'), 'utf8');
  const adapterTs = fs.readFileSync(
    path.join(rootDir, 'packages/tok-ui/src/platform/tauriHostAdapter.ts'),
    'utf8'
  );

  const rustCaps = new Set(extractStringArray(stateRs, 'pub const SUPPORTED_CAPABILITIES'));
  const tsMethods = new Set(extractStringArray(adapterTs, 'ALL_TAURI_HOST_METHODS'));

  const missingInRust = [...tsMethods].filter((m) => !rustCaps.has(m)).sort();
  const missingInTs = [...rustCaps].filter((m) => !tsMethods.has(m)).sort();

  assert.deepEqual(
    missingInRust,
    [],
    `Methods in ALL_TAURI_HOST_METHODS missing from Rust SUPPORTED_CAPABILITIES: ${missingInRust.join(', ')}`
  );
  assert.deepEqual(
    missingInTs,
    [],
    `Capabilities in Rust SUPPORTED_CAPABILITIES missing from ALL_TAURI_HOST_METHODS: ${missingInTs.join(', ')}`
  );
});
