import { button, el, icon } from '../ui.js';
import { i18n, t } from '../i18n.js';
import { getHostBridge } from '../platform/hostBridge.js';

let activeUpdateOverlay: HTMLElement | null = null;
let autoCheckScheduled = false;

export function openUpdateAvailableDialog(res: any): void {
  if (!res || !res.hasUpdate) return;
  if (activeUpdateOverlay && document.body.contains(activeUpdateOverlay)) {
    return;
  }

  const host = getHostBridge();
  const overlay = el('div', 'tok-overlay tok-open tok-update-overlay');
  overlay.dir = i18n.getDirection();
  activeUpdateOverlay = overlay;

  const closeDialog = () => {
    document.removeEventListener('keydown', onEscape, true);
    if (activeUpdateOverlay === overlay) {
      activeUpdateOverlay = null;
    }
    overlay.remove();
  };

  const onEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeDialog();
    }
  };
  document.addEventListener('keydown', onEscape, true);

  const dialog = el('section', 'tok-dialog tok-update-dialog', { role: 'dialog', 'aria-modal': 'true' });
  const header = el('div', 'tok-update-dialog-head');
  header.appendChild(icon('download', 24));
  const titleWrap = el('div', 'tok-update-dialog-title-wrap');
  titleWrap.appendChild(el('div', 'tok-update-dialog-title', undefined, 'יש גרסה חדשה'));
  titleWrap.appendChild(
    el(
      'div',
      'tok-update-dialog-subtitle',
      undefined,
      `גרסה ${String(res.latestVersion ?? '')} · מותקנת ${String(res.currentVersion ?? '')}`
    )
  );
  header.appendChild(titleWrap);
  const closeBtn = button('×', { className: 'tok-btn tok-btn-ghost tok-btn-sm', onClick: closeDialog });
  closeBtn.setAttribute('aria-label', 'סגירה');
  header.appendChild(closeBtn);

  const body = el('div', 'tok-update-dialog-body');
  if (res.licenseChanged) {
    const licenseBox = el('div', 'tok-update-license-box');
    licenseBox.appendChild(el('div', 'tok-update-license-title', undefined, 'קיימים שינויים ברישיון התוכנה בגרסה החדשה.'));
    const targetLicenseUrl = String(res.licenseUrl || 'https://github.com/TypesetOK/typesetok/blob/main/LICENSE.md');
    const licenseLink = button('צפייה ברישיון ב-GitHub', {
      className: 'tok-btn tok-btn-secondary tok-btn-sm',
      onClick: () => host.openReleaseUrl(targetLicenseUrl)
    });
    licenseLink.style.alignSelf = 'flex-start';
    licenseBox.appendChild(licenseLink);
    body.appendChild(licenseBox);
  }

  const fileName = String(res.downloadFileName || 'קובץ העדכון');
  const fileSize = Number(res.downloadSize || 0);
  const sizeLabel = fileSize > 0 ? `${(fileSize / (1024 * 1024)).toFixed(1)} MB` : 'הגודל לא ידוע';
  const kindLabel = res.downloadKind === 'portable' ? 'גרסה ניידת · ZIP' : 'מתקין רגיל · Windows';
  const fileMeta = el('div', 'tok-update-file-meta');
  fileMeta.appendChild(el('div', 'tok-update-file-name', undefined, fileName));
  fileMeta.appendChild(el('div', 'tok-update-file-info', undefined, `${kindLabel} · ${sizeLabel}`));
  body.appendChild(fileMeta);

  if (res.downloadUrl && !res.downloadSha256) {
    body.appendChild(
      el(
        'div',
        'tok-update-checksum-note',
        undefined,
        'GitHub לא סיפק checksum לקובץ הזה. לכן ההורדה הישירה מתוך התוכנה מושבתת; אפשר לפתוח את עמוד השחרור ולהוריד ידנית.'
      )
    );
  }

  const footer = el('div', 'tok-update-dialog-foot');
  footer.appendChild(button('מאוחר יותר', { className: 'tok-btn tok-btn-secondary', onClick: closeDialog }));

  if (host.has('downloadUpdate') && res.downloadUrl && res.downloadSha256) {
    const downloadBtn = button('הורדה והתקנה', {
      className: 'tok-btn tok-btn-primary',
      icon: 'download',
      onClick: async () => {
        downloadBtn.disabled = true;
        closeDialog();

        if (host.has('startUpdaterWindow')) {
          try {
            const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
            await host.startUpdaterWindow({
              downloadUrl: String(res.downloadUrl),
              expectedSha256: String(res.downloadSha256),
              fileName,
              fileSize: fileSize > 0 ? fileSize : undefined,
              latestVersion: res.latestVersion ? String(res.latestVersion) : undefined,
              theme,
              direction: i18n.getDirection(),
            });
            return;
          } catch (err) {
            console.error('[TOK] Failed to launch updater window:', err);
          }
        }

        // Fallback if startUpdaterWindow is unavailable
        const floating = el('div', 'tok-update-floating');
        floating.dir = i18n.getDirection();
        const status = el('div', 'tok-update-floating-status', undefined, 'מוריד עדכון…');
        const name = el('div', 'tok-update-floating-name', undefined, fileName);
        const percent = el('div', 'tok-update-floating-percent', undefined, '0%');
        const barBg = el('div', 'tok-update-floating-bar-bg');
        const bar = el('div', 'tok-update-floating-bar');
        barBg.appendChild(bar);
        const metrics = el('div', 'tok-update-floating-metrics');
        const transferred = el('span', undefined, undefined, `0 MB / ${fileSize ? (fileSize / 1048576).toFixed(1) + ' MB' : '? MB'}`);
        const speed = el('span');
        metrics.append(transferred, speed);
        floating.append(status, name, percent, barBg, metrics);
        document.body.appendChild(floating);

        let unsub: (() => void) | undefined;
        if (host.has('onUpdateDownloadProgress')) {
          unsub = host.onUpdateDownloadProgress((p: any) => {
            const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
            bar.style.width = `${pct}%`;
            percent.textContent = `${pct}%`;
            transferred.textContent = `${(Number(p.transferredBytes || 0) / 1048576).toFixed(1)} MB / ${p.totalBytes > 0 ? (p.totalBytes / 1048576).toFixed(1) + ' MB' : '? MB'}`;
            speed.textContent = p.speedBytesPerSec > 0 ? `${(p.speedBytesPerSec / 1048576).toFixed(1)} MB/s` : '';
          });
        }
        try {
          const dlRes = await host.downloadUpdate(res.downloadUrl, res.downloadSha256);
          if (unsub) unsub();
          if (!dlRes?.success || !dlRes.filePath) throw new Error(dlRes?.error || t('actionFailed'));
          bar.style.width = '100%';
          percent.textContent = '100%';
          status.textContent = 'מתקין עדכון ומפעיל מחדש…';
          const apply = await host.applyUpdate(dlRes.filePath, true);
          if (!apply?.success) {
            throw new Error(apply?.error || t('actionFailed'));
          }
        } catch (err: any) {
          if (unsub) unsub();
          status.textContent = 'העדכון נכשל';
          floating.appendChild(el('div', 'tok-update-floating-error', undefined, err?.message || String(err)));
          floating.appendChild(button('סגור', { className: 'tok-btn tok-btn-secondary tok-btn-sm', onClick: () => floating.remove() }));
        }
      }
    });
    footer.appendChild(downloadBtn);
  } else {
    footer.appendChild(button('פתיחת עמוד ההורדות', { className: 'tok-btn tok-btn-primary', onClick: () => host.openReleaseUrl(res.releaseUrl) }));
  }

  dialog.append(header, body, footer);
  overlay.appendChild(dialog);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeDialog();
  });
  document.body.appendChild(overlay);
}

export function scheduleAutoUpdateCheck(delayMs = 60_000): void {
  if (autoCheckScheduled) return;
  const host = getHostBridge();
  if (!host.has('checkForUpdates')) return;
  autoCheckScheduled = true;

  setTimeout(() => {
    void (async () => {
      try {
        const res = await host.checkForUpdates();
        if (res && !res.error && res.hasUpdate) {
          openUpdateAvailableDialog(res);
        }
      } catch {
        // Silent background check; ignore transient network/offline errors.
      }
    })();
  }, delayMs);
}
