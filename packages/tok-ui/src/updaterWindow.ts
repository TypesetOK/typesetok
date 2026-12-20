import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

interface UpdaterTaskPayload {
  downloadUrl?: string;
  expectedSha256?: string;
  fileName?: string;
  fileSize?: number;
  latestVersion?: string;
  theme?: string;
  direction?: string;
}

interface DownloadProgressPayload {
  transferredBytes?: number;
  totalBytes?: number;
  percent?: number;
  speedBytesPerSec?: number;
}

interface DownloadResultPayload {
  success: boolean;
  filePath?: string;
  error?: string;
}

interface ApplyResultPayload {
  success: boolean;
  error?: string;
}

function formatMb(bytes: number): string {
  return `${(Math.max(0, bytes) / 1048576).toFixed(1)} MB`;
}

function simplifyUpdaterError(raw: string, isEn: boolean): string {
  const s = (raw || '').trim();
  if (/timeout|timed out/i.test(s)) {
    return isEn ? 'The download timed out. Please try again.' : 'זמן ההורדה פג. נסה שוב בעוד רגע.';
  }
  if (/network|fetch|dns|econn|reqwest|offline|socket/i.test(s)) {
    return isEn
      ? 'Could not connect to the update server. Check your internet connection.'
      : 'לא ניתן להתחבר לשרת העדכונים. בדוק את חיבור האינטרנט.';
  }
  if (/sha-?256|checksum|signature|integrity|verify/i.test(s)) {
    return isEn
      ? 'Update file verification failed. For safety, the update was cancelled.'
      : 'אימות האבטחה של קובץ העדכון נכשל. מטעמי בטיחות העדכון בוטל.';
  }
  if (/permission|access is denied|os error 5/i.test(s)) {
    return isEn
      ? 'Permission denied while saving or installing the update.'
      : 'אין הרשאת גישה לשמירת או התקנת העדכון.';
  }
  if (/space|disk full|os error 112/i.test(s)) {
    return isEn
      ? 'Not enough free disk space to download the update.'
      : 'אין מספיק מקום פנוי בכונן להורדת העדכון.';
  }
  if (s.length > 160 || /os error \d+|::|serde|tokio|0x[0-9a-f]{6,}/i.test(s)) {
    return isEn
      ? 'An unexpected error occurred during the update.'
      : 'אירעה תקלה בלתי צפויה במהלך העדכון.';
  }
  return s || (isEn ? 'Update failed.' : 'העדכון נכשל.');
}

async function runUpdaterWindow(): Promise<void> {
  const task: UpdaterTaskPayload = (window as any).__TOK_UPDATE_TASK__ || {};
  const isEn = task.direction === 'ltr';

  if (task.theme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  if (task.direction === 'ltr' || task.direction === 'rtl') {
    document.documentElement.dir = task.direction;
    document.documentElement.lang = isEn ? 'en' : 'he';
  }
  document.title = isEn ? 'TypesetOK - Software Update' : 'TypesetOK - עדכון תוכנה';

  const statusEl = document.getElementById('updater-status');
  const metaEl = document.getElementById('updater-meta');
  const stageEl = document.getElementById('updater-stage');
  const percentEl = document.getElementById('updater-percent');
  const barEl = document.getElementById('updater-bar') as HTMLElement | null;
  const transferredEl = document.getElementById('updater-transferred');
  const speedEl = document.getElementById('updater-speed');
  const errorBox = document.getElementById('updater-error-box') as HTMLElement | null;
  const errorText = document.getElementById('updater-error-text');
  const closeBtn = document.getElementById('updater-close-btn') as HTMLButtonElement | null;

  if (statusEl) statusEl.textContent = isEn ? 'Downloading update…' : 'מוריד עדכון…';
  if (stageEl) stageEl.textContent = isEn ? 'Preparing download…' : 'מתכונן להורדה…';
  if (closeBtn) closeBtn.textContent = isEn ? 'Close' : 'סגור';

  const fileName = task.fileName || 'TypesetOK-Setup.exe';
  const versionTag = task.latestVersion ? `v${task.latestVersion}` : '';
  if (metaEl) {
    metaEl.textContent = versionTag ? `${versionTag} · ${fileName}` : fileName;
  }
  const initialTotal = Number(task.fileSize || 0);
  if (transferredEl) {
    transferredEl.textContent = `0.0 MB / ${initialTotal > 0 ? formatMb(initialTotal) : '? MB'}`;
  }

  closeBtn?.addEventListener('click', () => {
    invoke('tok_quit_app').catch(() => window.close());
  });

  const showError = (msg: string) => {
    if (statusEl) statusEl.textContent = isEn ? 'Update failed' : 'העדכון נכשל';
    if (stageEl) stageEl.textContent = isEn ? 'Error' : 'שגיאה';
    if (errorText) errorText.textContent = simplifyUpdaterError(msg, isEn);
    if (errorBox) errorBox.style.display = 'flex';
  };

  if (!task.downloadUrl || !task.expectedSha256) {
    showError(isEn ? 'Missing valid download details' : 'חסרים פרטי הורדה תקינים');
    return;
  }

  let unlisten: UnlistenFn | undefined;
  try {
    unlisten = await listen<DownloadProgressPayload>('tok:update-download-progress', (event) => {
      const p = event.payload || {};
      const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
      if (barEl) barEl.style.width = `${pct}%`;
      if (percentEl) percentEl.textContent = `${pct}%`;
      if (stageEl) stageEl.textContent = isEn ? 'Downloading installer…' : 'מוריד קובץ התקנה…';
      if (transferredEl) {
        const total = Number(p.totalBytes || initialTotal || 0);
        transferredEl.textContent = `${formatMb(Number(p.transferredBytes || 0))} / ${total > 0 ? formatMb(total) : '? MB'}`;
      }
      if (speedEl) {
        const spd = Number(p.speedBytesPerSec || 0);
        speedEl.textContent = spd > 0 ? `${formatMb(spd)}/s` : '';
      }
    });

    const dlRes = await invoke<DownloadResultPayload>('tok_download_update', {
      downloadUrl: task.downloadUrl,
      expectedSha256: task.expectedSha256,
    });
    if (unlisten) {
      unlisten();
      unlisten = undefined;
    }

    if (!dlRes?.success || !dlRes.filePath) {
      throw new Error(dlRes?.error || (isEn ? 'Update download failed' : 'הורדת העדכון נכשלה'));
    }

    if (barEl) barEl.style.width = '100%';
    if (percentEl) percentEl.textContent = '100%';
    if (statusEl) statusEl.textContent = isEn ? 'Installing update and restarting…' : 'מתקין עדכון ומפעיל מחדש…';
    if (stageEl) stageEl.textContent = isEn ? 'Installing in background…' : 'מתקין ברקע…';
    if (speedEl) speedEl.textContent = '';

    const applyRes = await invoke<ApplyResultPayload>('tok_apply_update', {
      filePath: dlRes.filePath,
      silent: true,
    });
    if (!applyRes?.success) {
      throw new Error(applyRes?.error || (isEn ? 'Failed to launch installer' : 'הפעלת ההתקנה נכשלה'));
    }
  } catch (err: any) {
    if (unlisten) {
      unlisten();
      unlisten = undefined;
    }
    showError(err?.message || String(err));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  void runUpdaterWindow();
});
