import { hostSettings } from '../platform/hostSettings.js';

const KEY = 'tok_writing_goal';
const DEFAULT_GOAL = 500;
/** A larger jump between two counts is an import, paste or bulk tool, not writing. */
const MAX_TYPED_DELTA = 60;

interface GoalState {
  goal: number;
  day: string;
  written: number;
}

function localDay(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Counts the net words typed today, across documents, against a daily goal. */
export class WritingGoalTracker {
  private state: GoalState;
  private lastTotal: number | null = null;

  constructor(private readonly now: () => Date = () => new Date()) {
    this.state = { goal: DEFAULT_GOAL, day: localDay(now()), written: 0 };
    try {
      const saved = JSON.parse(hostSettings.get(KEY) || 'null') as Partial<GoalState> | null;
      if (saved && Number.isFinite(saved.goal)) this.state.goal = Math.max(1, saved.goal!);
      if (saved?.day === this.state.day && Number.isFinite(saved.written)) this.state.written = Math.max(0, saved.written!);
    } catch (err) {
      console.warn('[GOAL] Ignoring unreadable writing goal:', err);
    }
  }

  /** Forget the last count, so switching or loading a document is never counted as writing. */
  public rebase(): void {
    this.lastTotal = null;
  }

  public observe(totalWords: number): void {
    const previous = this.lastTotal;
    this.lastTotal = totalWords;
    this.rollDay();
    if (previous === null || previous === totalWords) return;
    const delta = totalWords - previous;
    if (Math.abs(delta) > MAX_TYPED_DELTA) return;
    this.state.written = Math.max(0, this.state.written + delta);
    this.save();
  }

  public setGoal(goal: number): void {
    if (!Number.isFinite(goal) || goal < 1) return;
    this.state.goal = Math.min(100_000, Math.round(goal));
    this.save();
  }

  public getProgress(): { goal: number; written: number; fraction: number } {
    this.rollDay();
    const { goal, written } = this.state;
    return { goal, written, fraction: Math.min(1, written / goal) };
  }

  private rollDay(): void {
    const today = localDay(this.now());
    if (this.state.day === today) return;
    this.state.day = today;
    this.state.written = 0;
  }

  private save(): void {
    hostSettings.set(KEY, JSON.stringify(this.state));
  }
}
