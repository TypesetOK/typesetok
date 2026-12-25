import { t, i18n } from '../i18n';
import { el, iconButton, button, appIcon } from '../ui';
import { ModalController } from './ModalController';
import { fillAppVersion } from '../appInfo';
import { getHostBridge } from '../platform/hostBridge.js';
import { MAIN_DEVELOPER, CONTRIBUTORS } from '../contributors.generated';

export interface AboutModalCallbacks {
  onClose: () => void;
  onCheckUpdates?: () => void;
  onOpenWhatsNew?: () => void;
}

const REPO_URL = 'https://github.com/TypesetOK/typesetok';

/** Only https GitHub profile links are ever opened from this screen. */
function safeProfileUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'github.com' ? u.href : null;
  } catch {
    return null;
  }
}

function openExternalUrl(url: string): void {
  const host = getHostBridge();
  Promise.resolve(host.openExternal(url)).catch((e: any) => {
    console.warn('[ABOUT] openExternal failed:', e?.message ?? e);
  });
}

export class AboutModal {
  public element: HTMLElement;
  private callbacks: AboutModalCallbacks;
  private isVisible = false;
  private hasRendered = false;
  private modal: ModalController;

  constructor(callbacks: AboutModalCallbacks) {
    this.callbacks = callbacks;
    this.element = el('div', 'tok-overlay tok-about-overlay');

    this.modal = new ModalController(this.element, () => this.hide(), { closeOnBackdrop: true });

    i18n.onChange(() => {
      this.hasRendered = false;
      if (this.isVisible) this.render();
    });
  }

  public show(): void {
    this.isVisible = true;
    this.element.classList.add('tok-open');
    if (!this.hasRendered) {
      this.render();
    }
    this.modal.opened();
  }

  public hide(): void {
    if (!this.isVisible) return;
    this.isVisible = false;
    this.element.classList.remove('tok-open');
    this.modal.closed();
    this.callbacks.onClose();
  }

  private render(): void {
    const focusKey = this.modal.captureFocus();
    this.renderContent();
    this.modal.afterRender(focusKey);
  }

  private renderContent(): void {
    this.hasRendered = true;
    this.element.innerHTML = '';
    this.element.dir = i18n.getDirection();

    const card = el('div', 'tok-dialog tok-about-card');

    // Header
    const head = el('div', 'tok-dialog-head');
    head.appendChild(appIcon(24, 15));
    const headText = el('div', 'tok-dialog-head-text');
    headText.appendChild(el('h2', undefined, { 'data-modal-title': '' }, t('aboutTitle')));
    head.appendChild(headText);
    head.appendChild(iconButton('close', t('aboutClose'), () => this.hide(), { attrs: { 'data-focus-key': 'x' } }));
    card.appendChild(head);

    // Scrollable Body
    const body = el('div', 'tok-about-body');

    // 1. Hero brand banner
    const hero = el('div', 'tok-card tok-about-hero');
    const brandMark = appIcon(56, 32);
    brandMark.classList.add('tok-about-brand-icon');
    hero.appendChild(brandMark);

    const heroDetails = el('div', 'tok-about-hero-details');
    const titleRow = el('div', 'tok-about-title-row');
    titleRow.appendChild(el('h1', 'tok-about-title', undefined, 'TypesetOK (TOK)'));
    const verBadge = el('span', 'tok-badge tok-badge-success', { dir: 'ltr' }, 'Stable');
    verBadge.setAttribute('data-app-version', '');
    fillAppVersion(verBadge, (v) => `v${v} Stable`);
    titleRow.appendChild(verBadge);
    heroDetails.appendChild(titleRow);
    heroDetails.appendChild(el('p', 'tok-about-desc', undefined, t('aboutAppDesc')));
    hero.appendChild(heroDetails);
    body.appendChild(hero);

    // 2. Software details & mission
    const infoCard = el('div', 'tok-card tok-about-info');
    infoCard.appendChild(el('h2', undefined, undefined, t('aboutSoftwareTitle')));
    infoCard.appendChild(el('p', undefined, undefined, t('aboutSoftwareDetails')));
    const standBox = el('div', 'tok-about-stand', undefined, t('aboutYeshivaStand'));
    infoCard.appendChild(standBox);
    body.appendChild(infoCard);

    // 3. Credits: developer (modest, no avatar) & contributors
    const credits = el('div', 'tok-card tok-about-credits');

    const devRow = el('div', 'tok-about-dev');
    devRow.appendChild(el('span', 'tok-about-dev-label', undefined, `${t('aboutDevelopedBy')}: `));
    const devUrl = safeProfileUrl(MAIN_DEVELOPER.url);
    if (devUrl) {
      const devLink = el('a', 'tok-about-link', {
        href: devUrl,
        title: `${t('aboutMainDevName')} (@${MAIN_DEVELOPER.login})`,
        'data-focus-key': 'main-dev'
      }, t('aboutMainDevName'));
      devLink.addEventListener('click', (e) => {
        e.preventDefault();
        openExternalUrl(devUrl);
      });
      devRow.appendChild(devLink);
    } else {
      devRow.appendChild(el('span', 'tok-about-dev-name', undefined, t('aboutMainDevName')));
    }
    credits.appendChild(devRow);

    const people = CONTRIBUTORS.filter((c) => safeProfileUrl(c.url));
    if (people.length > 0) {
      const thanks = el('div', 'tok-about-thanks');
      thanks.appendChild(el('span', 'tok-about-thanks-title', undefined, t('aboutThanksTitle')));
      thanks.appendChild(el('span', 'tok-about-thanks-sub', undefined, t('aboutThanksSub')));
      const list = el('div', 'tok-about-contrib-list');
      for (const c of people) {
        const url = safeProfileUrl(c.url)!;
        const displayName = (i18n.getLanguage() === 'en' && c.nameEn) ? c.nameEn : (c.name || c.login);
        const link = el('a', 'tok-about-link', {
          href: url,
          title: `${displayName} (@${c.login})`,
          'data-focus-key': `contrib-${c.login}`
        }, displayName);
        link.addEventListener('click', (e) => {
          e.preventDefault();
          openExternalUrl(url);
        });
        list.appendChild(link);
      }
      thanks.appendChild(list);
      credits.appendChild(thanks);
    }
    body.appendChild(credits);

    card.appendChild(body);

    // Footer with buttons
    const foot = el('div', 'tok-dialog-foot');

    foot.appendChild(button(t('aboutGithubBtn'), {
      className: 'tok-btn',
      icon: 'brand',
      attrs: { 'data-focus-key': 'github' },
      onClick: () => openExternalUrl(REPO_URL)
    }));

    foot.appendChild(el('span', 'tok-grow'));

    foot.appendChild(button(t('aboutClose'), {
      className: 'tok-btn tok-btn-primary',
      attrs: { 'data-focus-key': 'close' },
      onClick: () => this.hide()
    }));
    card.appendChild(foot);

    this.element.appendChild(card);
  }
}
