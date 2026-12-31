import { i18n, t, tf } from '../i18n';
import { el, button } from '../ui';
import type { WritingGoalTracker } from '../services/writingGoal.js';

/** Quiet pill shown in focus mode: today's words against the daily goal, and the way out. */
export class FocusModeBar {
  public readonly element = el('div', 'tok-focus-bar', { hidden: true });
  private readonly text = el('span', undefined, { 'aria-live': 'off' });
  private readonly fill = el('span', 'tok-focus-fill');
  private readonly goalInput = el('input', 'tok-input tok-focus-goal', { type: 'number', min: 1, max: 100000, step: 50 });

  constructor(private readonly goal: WritingGoalTracker, private readonly onExit: () => void) {
    this.goalInput.addEventListener('change', () => {
      this.goal.setGoal(Number(this.goalInput.value));
      this.update();
      this.goalInput.value = String(this.goal.getProgress().goal);
    });
    i18n.onChange(() => {
      if (!this.element.hidden) this.show();
    });
  }

  public show(): void {
    this.element.dir = i18n.getDirection();
    this.goalInput.value = String(this.goal.getProgress().goal);
    this.goalInput.setAttribute('aria-label', t('focusGoal'));
    const track = el('span', 'tok-focus-track', { 'aria-hidden': 'true' });
    track.appendChild(this.fill);
    const goalLabel = el('label', 'tok-focus-goal-label');
    goalLabel.append(el('span', undefined, undefined, t('focusGoal')), this.goalInput);
    this.element.replaceChildren(this.text, track, goalLabel, button(t('focusExit'), { className: 'tok-btn', onClick: () => this.onExit() }));
    this.element.hidden = false;
    this.update();
  }

  public hide(): void {
    this.element.hidden = true;
  }

  public update(): void {
    if (this.element.hidden) return;
    const { goal, written, fraction } = this.goal.getProgress();
    this.text.textContent = tf(written >= goal ? 'focusGoalReached' : 'focusToday', { n: written.toLocaleString() });
    this.fill.style.width = `${Math.round(fraction * 100)}%`;
    this.element.classList.toggle('is-done', written >= goal);
  }
}
