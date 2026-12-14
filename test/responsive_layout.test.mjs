import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

async function loadResponsiveLayout() {
  const entry = path.join(rootDir, 'packages/tok-ui/src/utils/responsiveLayout.ts');
  const tmpFile = path.join(os.tmpdir(), `tok-responsive-layout-${process.pid}-${Date.now()}.mjs`);
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile: tmpFile,
  });
  try {
    return await import(`file://${tmpFile}`);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

describe('responsiveLayout utilities', () => {
  test('getStageBarTier adapts to stage container width rather than full window width', async () => {
    const { getStageBarTier } = await loadResponsiveLayout();
    assert.equal(getStageBarTier(900), 'full');
    assert.equal(getStageBarTier(720), 'full');
    assert.equal(getStageBarTier(650), 'compact');
    assert.equal(getStageBarTier(430), 'compact');
    assert.equal(getStageBarTier(380), 'minimal');
    assert.equal(getStageBarTier(260), 'minimal');
  });

  test('getCapsuleTier adapts smoothly for narrow split panes', async () => {
    const { getCapsuleTier } = await loadResponsiveLayout();
    assert.equal(getCapsuleTier(520), 'full');
    assert.equal(getCapsuleTier(390), 'full');
    assert.equal(getCapsuleTier(340), 'compact');
    assert.equal(getCapsuleTier(250), 'minimal');
  });

  test('clampFloatingRect keeps a dragged toolbar within container bounds after shrink', async () => {
    const { clampFloatingRect } = await loadResponsiveLayout();
    const clamped = clampFloatingRect(
      { left: 680, top: 610, width: 280, height: 36 },
      { width: 420, height: 500 },
      8
    );
    assert.equal(clamped.left, 420 - 280 - 8);
    assert.equal(clamped.top, 500 - 36 - 8);

    const negClamped = clampFloatingRect(
      { left: -40, top: -15, width: 220, height: 36 },
      { width: 420, height: 500 },
      8
    );
    assert.equal(negClamped.left, 8);
    assert.equal(negClamped.top, 8);
  });

  test('computeCapsulePopoverPosition opens downward near top and clamps inside narrow RTL pane', async () => {
    const { computeCapsulePopoverPosition } = await loadResponsiveLayout();
    const pos = computeCapsulePopoverPosition({
      anchorInContainer: { left: 10, top: 14, width: 64, height: 28 },
      capsuleInContainer: { left: 10, top: 12, width: 260, height: 34 },
      popoverWidth: 190,
      popoverHeight: 160,
      container: { width: 320, height: 540 },
      prefer: 'down',
      isRtl: true,
      margin: 8,
      gap: 6
    });
    assert.equal(pos.direction, 'down');
    // Container left must stay >= margin (8), so relative left >= 8 - 10 = -2
    assert.ok(pos.left >= -2, `expected left relative to capsule >= -2, got ${pos.left}`);
    assert.ok(10 + pos.left + 190 <= 320 - 8, 'popover right edge must stay inside container');
    assert.equal(pos.top, 34 + 6);
  });

  test('computeCapsulePopoverPosition flips upward when near bottom edge', async () => {
    const { computeCapsulePopoverPosition } = await loadResponsiveLayout();
    const pos = computeCapsulePopoverPosition({
      anchorInContainer: { left: 120, top: 460, width: 80, height: 32 },
      capsuleInContainer: { left: 60, top: 458, width: 260, height: 36 },
      popoverWidth: 160,
      popoverHeight: 140,
      container: { width: 500, height: 510 },
      prefer: 'down',
      isRtl: false,
      margin: 8,
      gap: 8
    });
    assert.equal(pos.direction, 'up');
    assert.equal(pos.top, -140 - 8);
  });

  test('computeResponsiveSidebarWidths preserves generous center space in 1280px Split view and scales down cleanly', async () => {
    const { computeResponsiveSidebarWidths } = await loadResponsiveLayout();
    const wide = computeResponsiveSidebarWidths({
      viewportWidth: 1600,
      hasStructure: true,
      hasInspector: true,
      structureCollapsed: false,
      inspectorCollapsed: false,
      isSplitView: false,
      desiredStructureWidth: 236,
      desiredInspectorWidth: 300
    });
    assert.equal(wide.structureWidth, 236);
    assert.equal(wide.inspectorWidth, 300);

    const split1280 = computeResponsiveSidebarWidths({
      viewportWidth: 1280,
      hasStructure: true,
      hasInspector: true,
      structureCollapsed: false,
      inspectorCollapsed: false,
      isSplitView: true,
      desiredStructureWidth: 236,
      desiredInspectorWidth: 300
    });
    const totalSidebarChrome =
      split1280.structureWidth +
      split1280.inspectorWidth +
      split1280.structureRailWidth +
      split1280.inspectorRailWidth;
    const centerSpace = 1280 - totalSidebarChrome;
    assert.ok(centerSpace >= split1280.minCenterWidth, `expected >= ${split1280.minCenterWidth} center space, got ${centerSpace}`);
    assert.ok(split1280.structureWidth < 236 && split1280.inspectorWidth < 300);
  });

  test('computeCanvasPadding reduces horizontal gutter on narrow panes while keeping bar clearance', async () => {
    const { computeCanvasPadding } = await loadResponsiveLayout();
    const narrow = computeCanvasPadding(320, 620);
    const wide = computeCanvasPadding(1100, 800);
    assert.equal(narrow.horizontal, 10);
    assert.equal(wide.horizontal, 35);
    assert.ok(narrow.top >= 52 && narrow.bottom >= 68);
  });
});
