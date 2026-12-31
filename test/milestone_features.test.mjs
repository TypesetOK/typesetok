import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

describe('Installer Localization & File Association', () => {
  test('Inno Setup script auto-detects OS language without dialog, defaults non-Hebrew to English, and keeps .tok association', () => {
    const issPath = path.join(rootDir, 'scripts/installer.iss');
    assert.equal(fs.existsSync(issPath), true);
    const content = fs.readFileSync(issPath, 'utf-8');
    assert.equal(content.includes('hebrew'), true);
    assert.equal(content.includes('english'), true);
    assert.equal(content.includes('ShowLanguageDialog=no'), true);
    assert.equal(content.includes('LanguageDetectionMethod=uilanguage'), true);
    assert.ok(
      content.indexOf('Name: "english"') < content.indexOf('Name: "hebrew"'),
      'English must be listed first so non-Hebrew OS languages fall back to English'
    );
    assert.equal(content.includes("RegWriteStringValue(HKEY_CURRENT_USER, 'Software\\TypesetOK', 'Language'"), false);
    assert.equal(content.includes('.tok'), true);
    assert.equal(content.includes('TypesetOK.exe'), true);
  });

  test('NSIS installer script auto-detects OS language without dialog and defaults non-Hebrew to English', () => {
    const nsiPath = path.join(rootDir, 'scripts/installer.nsi');
    assert.equal(fs.existsSync(nsiPath), true);
    const content = fs.readFileSync(nsiPath, 'utf-8');
    assert.equal(content.includes('Hebrew'), true);
    assert.equal(content.includes('English'), true);
    assert.equal(content.includes('MUI_LANGDLL_DISPLAY'), false);
    assert.equal(content.includes('GetUserDefaultUILanguage'), true);
    assert.ok(
      content.indexOf('!insertmacro MUI_LANGUAGE "English"') < content.indexOf('!insertmacro MUI_LANGUAGE "Hebrew"'),
      'English must be listed first in NSIS so non-Hebrew OS languages fall back to English'
    );
    assert.equal(content.includes('WriteRegStr HKCU "Software\\TypesetOK" "Language"'), false);
  });
});
