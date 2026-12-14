export type StageBarTier = 'full' | 'compact' | 'minimal';
export type CapsuleTier = 'full' | 'compact' | 'minimal';

export interface ContainerSize {
  width: number;
  height: number;
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PopoverPlacementInput {
  anchorInContainer: RectLike;
  capsuleInContainer: RectLike;
  popoverWidth: number;
  popoverHeight: number;
  container: ContainerSize;
  prefer?: 'down' | 'up';
  isRtl?: boolean;
  margin?: number;
  gap?: number;
}

export interface PopoverPlacementResult {
  left: number;
  top: number;
  direction: 'down' | 'up';
}

export interface ResponsiveSidebarInput {
  viewportWidth: number;
  hasStructure: boolean;
  hasInspector: boolean;
  structureCollapsed: boolean;
  inspectorCollapsed: boolean;
  isSplitView: boolean;
  desiredStructureWidth: number;
  desiredInspectorWidth: number;
  baseStructureRailWidth?: number;
  baseInspectorRailWidth?: number;
}

export interface ResponsiveSidebarOutput {
  structureWidth: number;
  inspectorWidth: number;
  structureRailWidth: number;
  inspectorRailWidth: number;
  minCenterWidth: number;
  maxStructureWidth: number;
  maxInspectorWidth: number;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * Determines the density tier of the bottom floating stage bar based on the
 * actual stage container width (not window width, so Split view / Split Book
 * panes adapt independently).
 */
export function getStageBarTier(containerWidth: number): StageBarTier {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 'full';
  if (containerWidth < 430) return 'minimal';
  if (containerWidth < 720) return 'compact';
  return 'full';
}

/**
 * Determines the density tier of the top floating editing capsule based on the
 * stage container width.
 */
export function getCapsuleTier(containerWidth: number): CapsuleTier {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 'full';
  if (containerWidth < 270) return 'minimal';
  if (containerWidth < 390) return 'compact';
  return 'full';
}

/**
 * Clamps a floating toolbar rect so it always stays inside its host container.
 */
export function clampFloatingRect(
  rect: RectLike,
  container: ContainerSize,
  margin = 8
): { left: number; top: number } {
  const safeMargin = Math.max(0, Math.min(margin, Math.floor(Math.min(container.width, container.height) / 4)));
  const maxLeft = Math.max(safeMargin, container.width - rect.width - safeMargin);
  const maxTop = Math.max(safeMargin, container.height - rect.height - safeMargin);

  // If the floating bar is somehow wider than the container minus margins, pin to 0..max
  const minLeft = rect.width + safeMargin * 2 > container.width ? Math.max(0, (container.width - rect.width) / 2) : safeMargin;
  const minTop = rect.height + safeMargin * 2 > container.height ? Math.max(0, (container.height - rect.height) / 2) : safeMargin;

  return {
    left: Math.round(clampNumber(rect.left, minLeft, Math.max(minLeft, maxLeft))),
    top: Math.round(clampNumber(rect.top, minTop, Math.max(minTop, maxTop)))
  };
}

/**
 * Computes popover coordinates relative to its host capsule/toolbar element,
 * picking vertical direction (down/up) based on available vertical clearance
 * and clamping horizontally inside the stage container bounds.
 */
export function computeCapsulePopoverPosition(input: PopoverPlacementInput): PopoverPlacementResult {
  const {
    anchorInContainer,
    capsuleInContainer,
    popoverWidth,
    popoverHeight,
    container,
    prefer = 'down',
    isRtl = true,
    margin = 8,
    gap = 8
  } = input;

  const spaceBelow = container.height - (anchorInContainer.top + anchorInContainer.height + gap + margin);
  const spaceAbove = anchorInContainer.top - gap - margin;

  let direction: 'down' | 'up' = prefer;
  if (prefer === 'down' && spaceBelow < popoverHeight && spaceAbove > spaceBelow) {
    direction = 'up';
  } else if (prefer === 'up' && spaceAbove < popoverHeight && spaceBelow > spaceAbove) {
    direction = 'down';
  }

  // Align inline-start edge of popover with anchor (right edge in RTL, left edge in LTR),
  // then clamp strictly inside [margin, container.width - popoverWidth - margin].
  const rawContainerLeft = isRtl
    ? anchorInContainer.left + anchorInContainer.width - popoverWidth
    : anchorInContainer.left;
  const maxContainerLeft = Math.max(margin, container.width - popoverWidth - margin);
  const clampedContainerLeft = clampNumber(rawContainerLeft, margin, maxContainerLeft);

  const rawContainerTop = direction === 'down'
    ? capsuleInContainer.top + capsuleInContainer.height + gap
    : capsuleInContainer.top - popoverHeight - gap;
  const maxContainerTop = Math.max(margin, container.height - popoverHeight - margin);
  const clampedContainerTop = clampNumber(rawContainerTop, margin, maxContainerTop);

  return {
    left: Math.round(clampedContainerLeft - capsuleInContainer.left),
    top: Math.round(clampedContainerTop - capsuleInContainer.top),
    direction
  };
}

/**
 * Computes responsive sidebar and rail widths so sidebars scale gracefully
 * on medium/narrow viewports without crushing the center stage or split editor.
 */
export function computeResponsiveSidebarWidths(input: ResponsiveSidebarInput): ResponsiveSidebarOutput {
  const {
    viewportWidth,
    hasStructure,
    hasInspector,
    structureCollapsed,
    inspectorCollapsed,
    isSplitView,
    desiredStructureWidth,
    desiredInspectorWidth,
    baseStructureRailWidth = 68,
    baseInspectorRailWidth = 60
  } = input;

  const vw = Math.max(320, viewportWidth || 1280);
  const structureRailWidth = hasStructure
    ? (vw <= 1080 ? 48 : vw <= 1320 ? 56 : baseStructureRailWidth)
    : 0;
  const inspectorRailWidth = hasInspector
    ? (vw <= 1080 ? 46 : vw <= 1320 ? 52 : baseInspectorRailWidth)
    : 0;

  const minCenterWidth = isSplitView
    ? (vw >= 1360 ? 740 : vw >= 1150 ? 680 : vw >= 940 ? 500 : 340)
    : (vw >= 1360 ? 560 : vw >= 1150 ? 480 : vw >= 940 ? 400 : 300);

  const openStructure = hasStructure && !structureCollapsed;
  const openInspector = hasInspector && !inspectorCollapsed;

  const railsTotal = structureRailWidth + inspectorRailWidth;
  const sidebarBudget = Math.max(0, vw - minCenterWidth - railsTotal);

  const minStructureFloor = 164;
  const minInspectorFloor = 216;

  let structureWidth = desiredStructureWidth;
  let inspectorWidth = desiredInspectorWidth;

  if (openStructure && openInspector) {
    const requestedTotal = desiredStructureWidth + desiredInspectorWidth;
    if (requestedTotal > sidebarBudget && requestedTotal > 0) {
      const ratio = sidebarBudget / requestedTotal;
      structureWidth = Math.max(minStructureFloor, Math.floor(desiredStructureWidth * ratio));
      inspectorWidth = Math.max(minInspectorFloor, Math.floor(desiredInspectorWidth * ratio));
      // If floors still exceed budget, trim proportionately within sane absolute minimums
      const over = structureWidth + inspectorWidth - sidebarBudget;
      if (over > 0) {
        const trimEach = Math.ceil(over / 2);
        structureWidth = Math.max(140, structureWidth - trimEach);
        inspectorWidth = Math.max(185, inspectorWidth - (over - trimEach));
      }
    }
  } else if (openStructure) {
    structureWidth = Math.max(150, Math.min(desiredStructureWidth, Math.max(150, sidebarBudget)));
  } else if (openInspector) {
    inspectorWidth = Math.max(190, Math.min(desiredInspectorWidth, Math.max(190, sidebarBudget)));
  }

  const maxStructureWidth = Math.max(
    minStructureFloor,
    Math.min(380, vw - minCenterWidth - railsTotal - (openInspector ? inspectorWidth : 0))
  );
  const maxInspectorWidth = Math.max(
    minInspectorFloor,
    Math.min(480, vw - minCenterWidth - railsTotal - (openStructure ? structureWidth : 0))
  );

  return {
    structureWidth: Math.round(structureWidth),
    inspectorWidth: Math.round(inspectorWidth),
    structureRailWidth,
    inspectorRailWidth,
    minCenterWidth,
    maxStructureWidth: Math.round(maxStructureWidth),
    maxInspectorWidth: Math.round(maxInspectorWidth)
  };
}

/**
 * Computes responsive padding inside the scrollable canvas container so
 * narrow Split panes keep maximum room for the sheet while clearing both
 * floating bars vertically.
 */
export function computeCanvasPadding(
  containerWidth: number,
  containerHeight: number
): { top: number; bottom: number; horizontal: number } {
  const horizontal = Math.round(clampNumber(containerWidth * 0.032, 10, 36));
  const top = Math.round(clampNumber(containerHeight * 0.08, 52, 64));
  const bottom = Math.round(clampNumber(containerHeight * 0.11, 68, 84));
  return { top, bottom, horizontal };
}
