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

async function runUpdaterWindow(): Promise<void> {
  const task: UpdaterTaskPayload = (window as any).__TOK_UPDATE_TASK__ || {};

  if (task.theme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  if (task.direction === 'ltr' || task.direction === 'rtl') {
    document.documentElement.dir = task.direction;
  }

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
    if (statusEl) statusEl.textContent = 'העדכון נכשל';
    if (stageEl) stageEl.textContent = 'שגיאה';
    if (errorText) errorText.textContent = msg;
    if (errorBox) errorBox.style.display = 'flex';
  };

  if (!task.downloadUrl || !task.expectedSha256) {
    showError('חסרים פרטי הורדה תקינים');
    return;
  }

  let unlisten: UnlistenFn | undefined;
  try {
    unlisten = await listen<DownloadProgressPayload>('tok:update-download-progress', (event) => {
      const p = event.payload || {};
      const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
      if (barEl) barEl.style.width = `${pct}%`;
      if (percentEl) percentEl.textContent = `${pct}%`;
      if (stageEl) stageEl.textContent = 'מוריד קובץ התקנה…';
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
      throw new Error(dlRes?.error || 'הורדת העדכון נכשלה');
    }

    if (barEl) barEl.style.width = '100%';
    if (percentEl) percentEl.textContent = '100%';
    if (statusEl) statusEl.textContent = 'מתקין עדכון ומפעיל מחדש…';
    if (stageEl) stageEl.textContent = 'מתקין ברקע…';
    if (speedEl) speedEl.textContent = '';

    const applyRes = await invoke<ApplyResultPayload>('tok_apply_update', {
      filePath: dlRes.filePath,
      silent: true,
    });
    if (!applyRes?.success) {
      throw new Error(applyRes?.error || 'הפעלת ההתקנה נכשלה');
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
