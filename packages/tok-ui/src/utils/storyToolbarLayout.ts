/**
 * Pure responsive layout, popover placement, and font-size parsing helpers
 * for the Story Editor toolbar and its sub-bar.
 */

export type StoryToolbarTier = 'wide' | 'medium' | 'compact' | 'narrow';

export interface StoryToolbarRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StoryPopoverPosition {
  left: number;
  top: number;
  maxWidth: number;
  maxHeight: number;
}

export const STORY_FONT_SIZE_MIN_PT = 6;
export const STORY_FONT_SIZE_MAX_PT = 96;

export const STORY_FONT_SIZE_PRESETS: readonly number[] = [
  8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 36, 48, 60, 72
];

export interface EditorColorPreset {
  hex: string;
  labelKey:
    | 'storyColorInkBlack'
    | 'storyColorDarkSepia'
    | 'storyColorParchmentBrown'
    | 'storyColorDeepBurgundy'
    | 'storyColorEmphasisRed'
    | 'storyColorBookNavy'
    | 'storyColorForestGreen'
    | 'storyColorQuoteGray'
    | 'storyColorDarkOchre'
    | 'storyColorAmber'
    | 'storyColorWhite'
    | 'storyColorLightGold';
}

export const EDITOR_TEXT_COLOR_PRESETS: readonly EditorColorPreset[] = [
  { hex: '#1B1A17', labelKey: 'storyColorInkBlack' },
  { hex: '#3D352E', labelKey: 'storyColorDarkSepia' },
  { hex: '#5C3A21', labelKey: 'storyColorParchmentBrown' },
  { hex: '#7A1C1C', labelKey: 'storyColorDeepBurgundy' },
  { hex: '#B91C1C', labelKey: 'storyColorEmphasisRed' },
  { hex: '#1E3A5F', labelKey: 'storyColorBookNavy' },
  { hex: '#1F5E3B', labelKey: 'storyColorForestGreen' },
  { hex: '#4B5563', labelKey: 'storyColorQuoteGray' },
  { hex: '#9A6700', labelKey: 'storyColorDarkOchre' },
  { hex: '#D97706', labelKey: 'storyColorAmber' },
  { hex: '#FFFFFF', labelKey: 'storyColorWhite' },
  { hex: '#F6E8C3', labelKey: 'storyColorLightGold' }
];

/**
 * Determines toolbar density tier from the actual Story Editor pane width
 * (not viewport width), so Split view divider drags collapse smoothly
 * without ever wrapping onto a second row.
 */
export function getStoryToolbarTier(paneWidth: number): StoryToolbarTier {
  if (!Number.isFinite(paneWidth) || paneWidth <= 0) return 'wide';
  if (paneWidth >= 1080) return 'wide';
  if (paneWidth >= 700) return 'medium';
  if (paneWidth >= 480) return 'compact';
  return 'narrow';
}

/**
 * Parses a user-entered font size string (e.g. "14", "13.5pt", " 18 ")
 * and clamps it to [6, 96] rounded to 0.5pt precision. Returns null if invalid.
 */
export function parseFontSizeInput(raw: string): number | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/pt$/i, '').replace(/,/g, '.').trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  const clamped = Math.max(STORY_FONT_SIZE_MIN_PT, Math.min(STORY_FONT_SIZE_MAX_PT, parsed));
  return Math.round(clamped * 2) / 2;
}

/**
 * Formats a point size compactly (e.g. 15 -> "15", 10.5 -> "10.5").
 */
export function formatFontSizePt(pt: number): string {
  const rounded = Math.round(pt * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Computes floating popover coordinates relative to the viewport, aligning to
 * the trigger's inline-start edge (right in RTL, left in LTR) while clamping
 * cleanly inside viewport bounds.
 */
export function computeToolbarPopoverPosition(input: {
  anchor: StoryToolbarRect;
  popoverWidth: number;
  popoverHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  isRtl: boolean;
  margin?: number;
  gap?: number;
}): StoryPopoverPosition {
  const {
    anchor,
    popoverWidth,
    popoverHeight,
    viewportWidth,
    viewportHeight,
    isRtl,
    margin = 8,
    gap = 6
  } = input;

  const maxWidth = Math.max(180, viewportWidth - margin * 2);
  const w = Math.min(popoverWidth, maxWidth);

  const rawLeft = isRtl
    ? anchor.left + anchor.width - w
    : anchor.left;
  const maxLeft = Math.max(margin, viewportWidth - w - margin);
  const left = Math.round(Math.max(margin, Math.min(maxLeft, rawLeft)));

  const spaceBelow = viewportHeight - (anchor.top + anchor.height + gap + margin);
  const spaceAbove = anchor.top - gap - margin;

  let top: number;
  let maxHeight: number;
  if (spaceBelow >= Math.min(popoverHeight, 220) || spaceBelow >= spaceAbove) {
    top = Math.round(anchor.top + anchor.height + gap);
    maxHeight = Math.max(120, Math.floor(spaceBelow));
  } else {
    const h = Math.min(popoverHeight, Math.max(120, spaceAbove));
    top = Math.round(Math.max(margin, anchor.top - h - gap));
    maxHeight = Math.max(120, Math.floor(spaceAbove));
  }

  return { left, top, maxWidth, maxHeight };
}
