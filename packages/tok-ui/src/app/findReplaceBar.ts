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
  let useRegex = false;
  let matchCase = false;
  let wholeWord = false;
  const currentFindOpts = () => ({ query: findInput.value || '', ignoreNiqqud, useRegex, matchCase, wholeWord });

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
    const matches = deps.getStoryEditor().findAll(currentFindOpts());
    if (matches.length === 0) {
      matchBadge.textContent = tf('findMatchesCount', { n: 0 });
      matchBadge.style.color = 'var(--tok-status-error, #ef4444)';
    } else {
      matchBadge.textContent = tf('findMatchesCount', { n: matches.length });
      matchBadge.style.color = 'var(--tok-text-muted)';
    }
  };

  const makeToggle = (label: string, title: string, initial: boolean, onToggle: (next: boolean) => void) => {
    let active = initial;
    const btn = el('button', `tok-btn tok-btn-xs ${active ? 'tok-btn-primary' : 'tok-btn-ghost'}`, {
      type: 'button',
      title,
      'aria-pressed': String(active),
      style: 'height:24px;padding:0 6px;font-family:monospace;'
    }, label);
    btn.addEventListener('click', () => {
      active = !active;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('tok-btn-primary', active);
      btn.classList.toggle('tok-btn-ghost', !active);
      onToggle(active);
      updateMatchBadge();
    });
    return btn;
  };

  const niqqudBtn = el('button', 'tok-btn tok-btn-xs tok-btn-primary', {
    type: 'button',
    title: t('findIgnoreNiqqudTitle'),
    style: 'height:24px;padding:0 6px;'
  }, t('findIgnoreNiqqud'));
  niqqudBtn.addEventListener('click', () => {
    ignoreNiqqud = !ignoreNiqqud;
    niqqudBtn.classList.toggle('tok-btn-primary', ignoreNiqqud);
    niqqudBtn.classList.toggle('tok-btn-ghost', !ignoreNiqqud);
    updateMatchBadge();
  });

  const caseBtn = makeToggle('Aa', t('findMatchCaseTitle'), matchCase, (v) => { matchCase = v; });
  const wordBtn = makeToggle('W', t('findWholeWordTitle'), wholeWord, (v) => { wholeWord = v; });
  const regexBtn = makeToggle('.*', t('findRegexTitle'), useRegex, (v) => { useRegex = v; });

  const prevBtn = el('button', 'tok-btn tok-btn-ghost tok-btn-xs', {
    type: 'button',
    title: t('findPrevTitle'),
    style: 'height:24px;padding:0 6px;'
  }, t('findPrev'));
  prevBtn.addEventListener('click', () => {
    if (findInput.value) {
      deps.getStoryEditor().findPrev(currentFindOpts());
      updateMatchBadge();
    }
  });

  const nextBtn = el('button', 'tok-btn tok-btn-ghost tok-btn-xs', {
    type: 'button',
    title: t('findNextTitle'),
    style: 'height:24px;padding:0 6px;'
  }, t('findNext'));
  nextBtn.addEventListener('click', () => {
    if (findInput.value) {
      deps.getStoryEditor().findNext(currentFindOpts());
      updateMatchBadge();
    }
  });

  findInput.addEventListener('input', updateMatchBadge);
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!findInput.value) return;
      if (e.shiftKey) {
        deps.getStoryEditor().findPrev(currentFindOpts());
      } else {
        deps.getStoryEditor().findNext(currentFindOpts());
      }
      updateMatchBadge();
    } else if (e.key === 'Escape') {
      deps.onClose();
    }
  });

  replaceInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (findInput.value) {
        deps.getStoryEditor().replaceNext(replaceInput.value, currentFindOpts());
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
    if (findInput.value) {
      const replaced = deps.getStoryEditor().replaceNext(replaceInput.value, currentFindOpts());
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
    if (findInput.value) {
      const count = deps.getStoryEditor().replaceAll(replaceInput.value, currentFindOpts());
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
  bar.appendChild(caseBtn);
  bar.appendChild(wordBtn);
  bar.appendChild(regexBtn);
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
