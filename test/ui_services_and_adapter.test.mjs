import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

let esbuildMod = null;
async function loadTs(relPath) {
  esbuildMod ||= await import('esbuild');
  const outfile = path.join(
    os.tmpdir(),
    `tok-ui-test-${process.pid}-${relPath.replace(/[^a-zA-Z0-9]+/g, '_')}-${Date.now()}.mjs`
  );
  esbuildMod.buildSync({
    entryPoints: [path.join(rootDir, relPath)],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    alias: {
      'tok-viewer': path.join(rootDir, 'packages/tok-viewer/src/index.ts'),
      'tok-canvas': path.join(rootDir, 'packages/tok-canvas/src/index.ts'),
      'tok-story-editor': path.join(rootDir, 'packages/tok-story-editor/src/index.ts'),
    },
    outfile,
    logLevel: 'silent',
  });
  try {
    return await import(pathToFileURL(outfile).href);
  } finally {
    fs.rmSync(outfile, { force: true });
  }
}

describe('TauriHostAdapter Runtime Contract', () => {
  it('routes commands, normalizes render payloads, and manages event listeners via injected runtime', async () => {
    const { TauriHostAdapter } = await loadTs('packages/tok-ui/src/platform/tauriHostAdapter.ts');

    const calls = [];
    const listeners = new Map();
    const mockRuntime = {
      invoke: async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === 'tok_typeset_document') return { ok: true, pages: [] };
        if (cmd === 'tok_render_pdf') return { ok: true, outputPath: args?.outputPath || 'out.pdf' };
        if (cmd === 'tok_get_projects_dir') return 'C:\\Users\\Test\\Documents\\TypesetOK';
        return { ok: true };
      },
      listen: async (event, handler) => {
        listeners.set(event, handler);
        return () => listeners.delete(event);
      },
    };

    const adapter = new TauriHostAdapter(mockRuntime);
    assert.equal(adapter.kind, 'tauri');
    assert.equal(adapter.isDesktop, true);
    assert.equal(adapter.has('typesetDocument'), true);
    assert.equal(adapter.has('renderPdf'), true);

    await adapter.typesetDocument({ metadata: { title: 'Test' }, sections: [] });
    assert.equal(calls[0].cmd, 'tok_typeset_document');

    await adapter.renderPdf('in.tok', 'out.pdf');
    assert.equal(calls[1].cmd, 'tok_render_pdf');
    assert.deepEqual(calls[1].args, { payload: { inputPath: 'in.tok', outputPath: 'out.pdf' } });

    const dir = await adapter.getProjectsDir();
    assert.equal(dir, 'C:\\Users\\Test\\Documents\\TypesetOK');

    const received = [];
    const unlisten = await adapter.onUpdateDownloadProgress((p) => received.push(p));
    assert.equal(listeners.has('tok:update-download-progress'), true);
    listeners.get('tok:update-download-progress')({ payload: { percent: 50 } });
    assert.deepEqual(received, [{ percent: 50 }]);
    unlisten();
    assert.equal(listeners.has('tok:update-download-progress'), false);
  });
});

describe('RecentProjectsStore & Template Index Resolution', () => {
  it('filters demo projects, resolves template indices, and persists recent projects', async () => {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };

    try {
      const {
        resolveTemplateIndex,
        isDemoProject,
        getRecentProjects,
        addRecentProject,
        removeRecentProject,
      } = await loadTs('packages/tok-ui/src/services/recentProjectsStore.ts');

      assert.equal(resolveTemplateIndex('gemara'), 0);
      assert.equal(resolveTemplateIndex('mikraot'), 1);
      assert.equal(resolveTemplateIndex('prose'), 2);
      assert.equal(resolveTemplateIndex('notes'), 3);
      assert.equal(resolveTemplateIndex('bulletin'), 4);
      assert.equal(resolveTemplateIndex('unknown'), 2);

      assert.equal(isDemoProject('דמו — מסכת ברכות.tok'), true);
      assert.equal(isDemoProject('ספר הזיכרון.tok', 'C:\\Books\\zikaron.tok'), false);

      if (typeof addRecentProject === 'function') {
        addRecentProject({
          name: 'ספר הזיכרון',
          path: 'C:\\Books\\zikaron.tok',
          pages: 42,
          template: 2,
          templateId: 'prose',
        });
        const list = getRecentProjects();
        assert.equal(list.length, 1);
        assert.equal(list[0].name, 'ספר הזיכרון');

        if (typeof removeRecentProject === 'function') {
          removeRecentProject('C:\\Books\\zikaron.tok');
          assert.equal(getRecentProjects().length, 0);
        }
      }
    } finally {
      delete globalThis.localStorage;
    }
  });
});
