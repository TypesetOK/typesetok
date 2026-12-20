import type { StoryEditor } from 'tok-story-editor';
import { t, tf } from '../i18n';
import { el, iconButton } from '../ui';

export interface FindReplaceBarDeps {
  getStoryEditor: () => StoryEditor;
  onClose: () => void;
  onAfterReplace: () => void;
  showToast: (msg: string) => void;
}

export interface FindReplaceBarRefs {
  bar: HTMLElement;
  findInput: HTMLInputElement;
  replaceInput: HTMLInputElement;
}

export function createFindReplaceBar(deps: FindReplaceBarDeps): FindReplaceBarRefs {
  const bar = el('div', 'tok-story-find-bar', {
    style: 'display:none;padding:6px 10px;background:var(--tok-bg-surface-2);border-bottom:1px solid var(--tok-border-subtle);flex-wrap:wrap;gap:6px;align-items:center;font-size:12px;'
  });

  const findInput = el('input', 'tok-input', {
    type: 'text',
    'aria-label': t('findAriaLabel'),
    placeholder: t('findPlaceholder'),
    style: 'width:140px;height:24px;font-size:12px;padding:0 6px;'
  }) as HTMLInputElement;

  const replaceInput = el('input', 'tok-input', {
    type: 'text',
    'aria-label': t('replaceAriaLabel'),
    placeholder: t('replacePlaceholder'),
    style: 'width:130px;height:24px;font-size:12px;padding:0 6px;'
  }) as HTMLInputElement;

  let ignoreNiqqud = true;
  const matchBadge = el('span', 'tok-find-badge', {
    role: 'status',
    'aria-live': 'polite',
    style: 'font-size:11px;color:var(--tok-text-muted);padding:0 4px;min-width:60px;'
  });

  const updateMatchBadge = () => {
    const q = findInput.value || '';
    if (!q) {
      matchBadge.textContent = '';
      return;
    }
    const matches = deps.getStoryEditor().findAll({ query: q, ignoreNiqqud });
    if (matches.length === 0) {
      matchBadge.textContent = tf('findMatchesCount', { n: 0 });
      matchBadge.style.color = 'var(--tok-status-error, #ef4444)';
    } else {
      matchBadge.textContent = tf('findMatchesCount', { n: matches.length });
      matchBadge.style.color = 'var(--tok-text-muted)';
    }
  };

  const niqqudBtn = el('button', 'tok-btn tok-btn-xs tok-btn-primary', {
    type: 'button',
    title: t('findIgnoreNiqqudTitle'),
    style: 'height:24px;padding:0 6px;'
  }, t('findIgnoreNiqqud'));
  niqqudBtn.addEventListener('click', () => {
    ignoreNiqqud = !ignoreNiqqud;
    if (ignoreNiqqud) {
      niqqudBtn.classList.add('tok-btn-primary');
      niqqudBtn.classList.remove('tok-btn-ghost');
    } else {
      niqqudBtn.classList.remove('tok-btn-primary');
      niqqudBtn.classList.add('tok-btn-ghost');
    }
    updateMatchBadge();
  });

  const prevBtn = el('button', 'tok-btn tok-btn-ghost tok-btn-xs', {
    type: 'button',
    title: t('findPrevTitle'),
    style: 'height:24px;padding:0 6px;'
  }, t('findPrev'));
  prevBtn.addEventListener('click', () => {
    const q = findInput.value;
    if (q) {
      deps.getStoryEditor().findPrev({ query: q, ignoreNiqqud });
      updateMatchBadge();
    }
  });

  const nextBtn = el('button', 'tok-btn tok-btn-ghost tok-btn-xs', {
    type: 'button',
    title: t('findNextTitle'),
    style: 'height:24px;padding:0 6px;'
  }, t('findNext'));
  nextBtn.addEventListener('click', () => {
    const q = findInput.value;
    if (q) {
      deps.getStoryEditor().findNext({ query: q, ignoreNiqqud });
      updateMatchBadge();
    }
  });

  findInput.addEventListener('input', updateMatchBadge);
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = findInput.value;
      if (!q) return;
      if (e.shiftKey) {
        deps.getStoryEditor().findPrev({ query: q, ignoreNiqqud });
      } else {
        deps.getStoryEditor().findNext({ query: q, ignoreNiqqud });
      }
      updateMatchBadge();
    } else if (e.key === 'Escape') {
      deps.onClose();
    }
  });

  replaceInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = findInput.value;
      if (q) {
        deps.getStoryEditor().replaceNext(replaceInput.value, { query: q, ignoreNiqqud });
        deps.onAfterReplace();
        updateMatchBadge();
      }
    }
  });

  const replaceBtn = el('button', 'tok-btn tok-btn-ghost tok-btn-xs', {
    type: 'button',
    title: t('findReplaceTitle'),
    style: 'height:24px;padding:0 6px;'
  }, t('findReplaceBtn'));
  replaceBtn.addEventListener('click', () => {
    const q = findInput.value;
    if (q) {
      const replaced = deps.getStoryEditor().replaceNext(replaceInput.value, { query: q, ignoreNiqqud });
      deps.onAfterReplace();
      updateMatchBadge();
      if (replaced) deps.showToast(t('findReplacedOne'));
    }
  });

  const replaceAllBtn = el('button', 'tok-btn tok-btn-ghost tok-btn-xs', {
    type: 'button',
    title: t('findReplaceAllTitle'),
    style: 'height:24px;padding:0 6px;'
  }, t('findReplaceAllBtn'));
  replaceAllBtn.addEventListener('click', () => {
    const q = findInput.value;
    if (q) {
      const count = deps.getStoryEditor().replaceAll(replaceInput.value, { query: q, ignoreNiqqud });
      deps.onAfterReplace();
      updateMatchBadge();
      deps.showToast(tf('findReplacedMany', { n: count }));
    }
  });

  const closeBtn = iconButton('close', t('findCloseEsc'), () => {
    deps.onClose();
  }, { size: 12, className: 'tok-btn tok-btn-ghost tok-btn-xs' });

  bar.appendChild(findInput);
  bar.appendChild(matchBadge);
  bar.appendChild(niqqudBtn);
  bar.appendChild(prevBtn);
  bar.appendChild(nextBtn);
  bar.appendChild(el('span', 'tok-divider-v', { 'aria-hidden': 'true', style: 'height:16px' }));
  bar.appendChild(replaceInput);
  bar.appendChild(replaceBtn);
  bar.appendChild(replaceAllBtn);
  bar.appendChild(el('span', 'tok-grow'));
  bar.appendChild(closeBtn);

  return { bar, findInput, replaceInput };
}
