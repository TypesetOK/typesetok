import test from 'node:test';
import assert from 'node:assert/strict';
import { i18n, t } from '../packages/tok-ui/dist/i18n.js';

test('Offline & In-App Updater: required i18n keys resolve in Hebrew and English', () => {
  const requiredKeys = [
    'updatesDownloadInApp',
    'updatesDownloading',
    'updatesDownloadSuccess',
    'updatesApplyNow',
    'updatesSpeed',
    'updatesEta',
    'updatesSha256',
    'updatesOfflineTitle',
    'updatesOfflineDesc',
    'updatesOfflineSelectFile',
    'updatesOfflineScanUsb',
    'updatesOfflineFoundOnUsb',
    'updatesOfflineNoFilesFound',
    'updatesOfflineSelected',
    'updatesOfflineApply',
    'updatesOfflineFileInvalid',
    'updatesOfflineRecommended'
  ];

  const prev = i18n.getLanguage();
  try {
    for (const key of requiredKeys) {
      i18n.setLanguage('he');
      const heVal = t(key);
      assert.ok(heVal && heVal !== key, `Missing Hebrew translation for: ${key}`);

      i18n.setLanguage('en');
      const enVal = t(key);
      assert.ok(enVal && enVal !== key, `Missing English translation for: ${key}`);
    }
  } finally {
    i18n.setLanguage(prev);
  }
});
