/**
 * Modal for selecting an Otzaria source match or embedding a canonical deep link.
 */

import { el, button } from '../ui';
import { i18n, t, tf } from '../i18n';
import type { OtzariaResolvedMatch } from '../platform/hostBridge.js';
import {
  isValidOtzariaUri,
  otzariaService,
  type OtzariaResolutionResult,
} from '../services/otzariaService.js';

export interface OtzariaMatchSelection {
  canonicalDeepLink: string;
  match: OtzariaResolvedMatch;
}

export function showOtzariaMatchModal(
  originalText: string,
  resolution: OtzariaResolutionResult
): Promise<OtzariaMatchSelection | null> {
  return new Promise((resolve) => {
    const previousFocus =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;

    const overlay = el('div', 'tok-overlay tok-open', {
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': t('otzariaMatchModalTitle'),
    });
    overlay.dir = i18n.getDirection();

    const modal = el('div', 'tok-modal tok-otzaria-modal', {
      style: 'max-width:560px;width:92vw;display:flex;flex-direction:column;gap:14px;padding:20px;',
    });

    const header = el('div', undefined, {
      style: 'display:flex;align-items:center;justify-content:space-between;gap:12px;',
    });
    const titleEl = el('h3', undefined, { style: 'margin:0;font-size:16px;' }, t('otzariaMatchModalTitle'));
    const closeBtn = button(t('aboutClose'), {
      className: 'tok-btn tok-btn-ghost',
      onClick: () => finish(null),
    });
    header.append(titleEl, closeBtn);
    modal.appendChild(header);

    const summary = el(
      'div',
      'tok-muted',
      { style: 'font-size:13px;' },
      tf('otzariaMatchQuerySummary', { text: originalText, query: resolution.query })
    );
    modal.appendChild(summary);

    const listEl = el('div', undefined, {
      style: 'display:flex;flex-direction:column;gap:8px;max-height:260px;overflow-y:auto;',
    });

    if (resolution.matches.length > 0) {
      for (const match of resolution.matches) {
        const card = el('button', 'tok-btn tok-btn-secondary', {
          type: 'button',
          style:
            'text-align:start;display:flex;flex-direction:column;gap:4px;padding:10px 12px;border-radius:8px;width:100%;',
        });
        const topRow = el('div', undefined, {
          style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;',
        });
        topRow.appendChild(el('strong', undefined, undefined, match.bookTitle));
        topRow.appendChild(
          el(
            'span',
            'tok-badge',
            { style: 'font-size:11px;' },
            match.isPdf ? `PDF ${match.pdfPage ?? ''}` : match.sourceType
          )
        );
        card.appendChild(topRow);
        card.appendChild(el('span', 'tok-muted', { style: 'font-size:12px;' }, match.matchedRef));
        if (match.snippet) {
          card.appendChild(
            el('span', 'tok-muted', { style: 'font-size:12px;opacity:0.85;' }, match.snippet)
          );
        }
        card.addEventListener('click', () => {
          finish({ canonicalDeepLink: match.canonicalDeepLink, match });
        });
        listEl.appendChild(card);
      }
    } else {
      const infoBox = el('div', 'tok-card', {
        style: 'padding:12px;font-size:13px;line-height:1.5;background:var(--tok-surface-2);border-radius:8px;',
      });
      infoBox.textContent = resolution.bridgeAvailable
        ? t('otzariaNoExactMatches')
        : t('otzariaBridgeNotConnectedHint');
      listEl.appendChild(infoBox);
    }

    modal.appendChild(listEl);

    // Manual / pasted canonical deep-link input (e.g., copied from Otzaria's "Copy link")
    const manualWrap = el('div', undefined, {
      style: 'display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--tok-border-subtle);padding-top:12px;',
    });
    manualWrap.appendChild(
      el('label', 'tok-muted', { style: 'font-size:12px;' }, t('otzariaManualUriLabel'))
    );
    const manualInput = el('input', 'tok-input', {
      type: 'text',
      dir: 'ltr',
      placeholder: 'otzaria://open/book/123?index=45',
      style: 'width:100%;font-family:monospace;font-size:12px;',
    }) as HTMLInputElement;
    manualWrap.appendChild(manualInput);

    const errorEl = el('div', undefined, {
      style: 'color:var(--tok-danger,#dc2626);font-size:12px;min-height:16px;',
    });
    manualWrap.appendChild(errorEl);
    modal.appendChild(manualWrap);

    const footer = el('div', undefined, {
      style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;',
    });

    const openSearchBtn = button(t('otzariaActionSearch'), {
      className: 'tok-btn tok-btn-ghost',
      onClick: () => {
        void otzariaService.openDeepLink(resolution.fallbackDetectionUri).catch(() => {});
      },
    });

    const rightActions = el('div', undefined, { style: 'display:flex;gap:8px;' });
    const useDetectionBtn = button(t('otzariaUseDetectionLink'), {
      className: 'tok-btn tok-btn-secondary',
      onClick: () => {
        finish({
          canonicalDeepLink: resolution.fallbackDetectionUri,
          match: {
            bookId: null,
            bookTitle: resolution.detectedCandidates[0]?.bookName || originalText,
            sourceType: 'detection',
            index: null,
            pdfPage: null,
            isPdf: false,
            canonicalDeepLink: resolution.fallbackDetectionUri,
            matchedRef: resolution.query,
          },
        });
      },
    });

    const applyManualBtn = button(t('otzariaApplyManualLink'), {
      className: 'tok-btn tok-btn-primary',
      onClick: () => {
        const val = manualInput.value.trim();
        if (!val) {
          errorEl.textContent = t('otzariaManualUriEmpty');
          return;
        }
        if (!isValidOtzariaUri(val)) {
          errorEl.textContent = t('otzariaManualUriInvalid');
          return;
        }
        finish({
          canonicalDeepLink: val,
          match: {
            bookId: null,
            bookTitle: resolution.detectedCandidates[0]?.bookName || originalText,
            sourceType: 'manual',
            index: null,
            pdfPage: null,
            isPdf: val.toLowerCase().includes('open/pdf/'),
            canonicalDeepLink: val,
            matchedRef: resolution.query,
          },
        });
      },
    });

    rightActions.append(useDetectionBtn, applyManualBtn);
    footer.append(openSearchBtn, rightActions);
    modal.appendChild(footer);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) finish(null);
    });

    function finish(result: OtzariaMatchSelection | null): void {
      document.removeEventListener('keydown', onKeyDown, true);
      overlay.remove();
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
      resolve(result);
    }
  });
}
