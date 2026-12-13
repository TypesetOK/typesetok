import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

describe('Installer Localization & File Association', () => {
  test('Inno Setup script contains bilingual Hebrew & English messages and .tok file association', () => {
    const issPath = path.join(rootDir, 'scripts/installer.iss');
    assert.equal(fs.existsSync(issPath), true);
    const content = fs.readFileSync(issPath, 'utf-8');
    assert.equal(content.includes('hebrew'), true);
    assert.equal(content.includes('english'), true);
    assert.equal(content.includes('.tok'), true);
    assert.equal(content.includes('TypesetOK.exe'), true);
  });

  test('NSIS installer script includes Hebrew and English MUI languages', () => {
    const nsiPath = path.join(rootDir, 'scripts/installer.nsi');
    assert.equal(fs.existsSync(nsiPath), true);
    const content = fs.readFileSync(nsiPath, 'utf-8');
    assert.equal(content.includes('Hebrew'), true);
    assert.equal(content.includes('English'), true);
  });
});
