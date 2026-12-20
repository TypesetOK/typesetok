// Measures desktop startup time of the built Tauri v2 app (run `npm run build` and `cargo build --release -p tok-desktop` first).
//
//   node scripts/measure-startup.mjs [runs=7] [tokDesktopExe ...]
//   node scripts/measure-startup.mjs --runs 7 --tauri path/to/tok-desktop.exe
//
// Launches Tauri with TOK_STARTUP_TRACE=exit, which makes the host print
// `[TOK-TRACE] <label> <epoch_ms>` milestones (and optional `[TOK-MEM] <label> <bytes>`)
// and quit as soon as the main window is visible and renderer timings are collected.
// All timings are ms since process spawn. One warm-up run per target is discarded;
// medians are reported, interleaved A/B/A/B across multiple targets.
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Isolated profile so measurements never touch the real userData (logs, plugins, caches).
const defaultUserDataDir = process.env.TOK_MEASURE_USER_DATA || path.join(os.tmpdir(), 'typesetok-startup-profile');

const ORDER = [
  'main-module-loaded',
  'app-ready',
  'main-window-created',
  'splash-loaded',
  'renderer-navStart',
  'renderer-htmlLoaded',
  'renderer-scriptStart',
  'renderer-dclStart',
  'renderer-uiBuilt',
  'renderer-domContentLoaded',
  'ipc-get-plugins-start',
  'ipc-get-plugins-end',
  'renderer-fcp',
  'main-ready-to-show',
  'main-shown',
];

export function parseMeasureArgs(argv, fallbackRoot = rootDir) {
  let runs = 7;
  const targets = [];
  let sawNamedRun = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--runs' && i + 1 < argv.length) {
      runs = Math.max(1, parseInt(argv[++i], 10) || 1);
      sawNamedRun = true;
    } else if (arg.startsWith('--runs=')) {
      runs = Math.max(1, parseInt(arg.slice('--runs='.length), 10) || 1);
      sawNamedRun = true;
    } else if (arg === '--tauri' && i + 1 < argv.length) {
      const targetPath = path.resolve(argv[++i]);
      targets.push({ kind: 'tauri', targetPath, label: `tauri:${targetPath}` });
    } else if (arg.startsWith('--tauri=')) {
      const targetPath = path.resolve(arg.slice('--tauri='.length));
      targets.push({ kind: 'tauri', targetPath, label: `tauri:${targetPath}` });
    } else if (i === 0 && !sawNamedRun && /^\d+$/.test(arg)) {
      runs = Math.max(1, parseInt(arg, 10));
    } else if (!arg.startsWith('--')) {
      const targetPath = path.resolve(arg);
      targets.push({ kind: 'tauri', targetPath, label: targetPath });
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (targets.length === 0) {
    const candidates = [
      process.env.TOK_DESKTOP_PATH,
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'tok_target/release/tok-desktop.exe') : null,
      path.join(fallbackRoot, 'target/release/tok-desktop.exe'),
      path.join(fallbackRoot, 'target/release/tok-desktop'),
    ].filter(Boolean);
    const targetPath = candidates.find((p) => fs.existsSync(p)) || candidates[candidates.length - 1];
    targets.push({ kind: 'tauri', targetPath: path.resolve(targetPath), label: `tauri:${targetPath}` });
  }
  return { runs, targets };
}

export function parseTraceLine(line, t0) {
  const trimmed = line.trim();
  const traceMatch = trimmed.match(/^\[TOK-TRACE\] (\S+) (\d+(?:\.\d+)?)$/);
  if (traceMatch) {
    return { kind: 'trace', label: traceMatch[1], value: Math.round(Number(traceMatch[2]) - t0) };
  }
  const memMatch = trimmed.match(/^\[TOK-MEM\] (\S+) (\d+(?:\.\d+)?)$/);
  if (memMatch) {
    return { kind: 'mem', label: memMatch[1], value: Number(memMatch[2]) };
  }
  return null;
}

export function summarizeWebView2Rss(processes, rootPid) {
  if (!Array.isArray(processes) || !rootPid) return null;
  const childrenByParent = new Map();
  const byPid = new Map();
  for (const proc of processes) {
    const pid = Number(proc?.ProcessId);
    const ppid = Number(proc?.ParentProcessId);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    byPid.set(pid, proc);
    if (!Number.isFinite(ppid)) continue;
    let list = childrenByParent.get(ppid);
    if (!list) {
      list = [];
      childrenByParent.set(ppid, list);
    }
    list.push(pid);
  }

  const visited = new Set([Number(rootPid)]);
  const queue = [Number(rootPid)];
  let totalBytes = 0;
  let maxBytes = 0;
  let count = 0;

  while (queue.length > 0) {
    const cur = queue.shift();
    const children = childrenByParent.get(cur);
    if (!children) continue;
    for (const childPid of children) {
      if (visited.has(childPid)) continue;
      visited.add(childPid);
      queue.push(childPid);
      const info = byPid.get(childPid);
      const name = String(info?.Name || '').toLowerCase();
      if (name === 'msedgewebview2.exe') {
        const ws = Number(info?.WorkingSetSize);
        if (Number.isFinite(ws) && ws >= 0) {
          totalBytes += ws;
          if (ws > maxBytes) maxBytes = ws;
          count += 1;
        }
      }
    }
  }

  if (count === 0) return null;
  return { totalBytes, maxBytes, count };
}

function sampleWebView2Rss(rootPid) {
  if (process.platform !== 'win32' || !rootPid) return Promise.resolve(null);
  return new Promise((resolve) => {
    const script =
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize | ConvertTo-Json -Compress';
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    let out = '';
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      resolve(val);
    };
    const t = setTimeout(() => {
      try {
        ps.kill();
      } catch {}
      finish(null);
    }, 3000);
    ps.stdout.on('data', (d) => {
      out += d.toString();
    });
    ps.on('error', () => finish(null));
    ps.on('exit', (code) => {
      if (code !== 0 || !out.trim()) return finish(null);
      try {
        const parsed = JSON.parse(out.trim());
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        finish(summarizeWebView2Rss(rows, rootPid));
      } catch {
        finish(null);
      }
    });
  });
}

function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
}

function runOnce(target, userDataDir) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const child = spawn(target.targetPath, [], {
      cwd: rootDir,
      env: { ...process.env, TOK_STARTUP_TRACE: 'exit', TOK_USER_DATA_DIR: userDataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const marks = {};
    const mem = {};
    let webview2ProcCount = 0;
    let rssSamplePromise = null;
    let buf = '';
    let stderrTail = '';
    const ensureRssSample = () => {
      if (!rssSamplePromise) {
        rssSamplePromise = sampleWebView2Rss(child.pid).then((stats) => {
          if (stats) {
            webview2ProcCount = stats.count;
            mem['webview2-rss-total'] = stats.totalBytes;
            mem['webview2-rss-max'] = stats.maxBytes;
          }
          return stats;
        });
      }
      return rssSamplePromise;
    };
    const finalize = async () => {
      if (rssSamplePromise) await rssSamplePromise;
      const hostBytes = Object.entries(mem).find(
        ([k, v]) => !k.startsWith('webview2-') && k !== 'total-rss' && typeof v === 'number'
      )?.[1];
      if (typeof hostBytes === 'number' && typeof mem['webview2-rss-total'] === 'number') {
        mem['total-rss'] = hostBytes + mem['webview2-rss-total'];
      }
      return { marks, mem, webview2ProcCount };
    };
    child.stderr.on('data', (d) => {
      stderrTail = (stderrTail + d.toString()).slice(-1000);
    });
    child.stdout.on('data', (d) => {
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const parsed = parseTraceLine(buf.slice(0, nl), t0);
        buf = buf.slice(nl + 1);
        if (!parsed) continue;
        if (parsed.kind === 'trace' && !(parsed.label in marks)) {
          marks[parsed.label] = parsed.value;
          if (parsed.label === 'main-shown' || parsed.label === 'main-ready-to-show') {
            ensureRssSample();
          }
        }
        if (parsed.kind === 'mem' && !(parsed.label in mem)) mem[parsed.label] = parsed.value;
      }
    });
    const timer = setTimeout(() => {
      killTree(child.pid);
      if ('main-shown' in marks) return finalize().then(resolve); // shown, but renderer timings never arrived
      reject(new Error(`timeout waiting for startup trace of ${target.label} (got: ${Object.keys(marks).join(', ') || 'nothing'}${stderrTail ? `; stderr: ${stderrTail.trim()}` : ''})`));
    }, 25000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!('main-shown' in marks)) {
        reject(new Error(`run of ${target.label} ended (code=${code}) without main-shown mark${stderrTail ? `; stderr: ${stderrTail.trim()}` : ''}`));
      } else {
        finalize().then(resolve);
      }
    });
  });
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

async function main() {
  const { runs, targets } = parseMeasureArgs(process.argv.slice(2), rootDir);
  console.log(`Profile:  ${defaultUserDataDir}\nRuns: ${runs} per target (+1 warm-up)\n`);

  const results = targets.map(() => []);
  const tryRun = (t) =>
    runOnce(t, defaultUserDataDir).catch((err) => {
      console.error(`  ! ${err.message}`);
      return null;
    });
  for (const t of targets) await tryRun(t); // warm-up (disk cache, first-run plugin folder creation)
  for (let i = 0; i < runs; i++) {
    for (let j = 0; j < targets.length; j++) {
      const r = await tryRun(targets[j]);
      if (!r) continue;
      results[j].push(r);
      const wv = typeof r.mem['webview2-rss-total'] === 'number'
        ? ` webview2=${(r.mem['webview2-rss-total'] / (1024 * 1024)).toFixed(1)}MB(${r.webview2ProcCount})`
        : '';
      console.log(`[${j}] run ${i + 1}: shown=${r.marks['main-shown']}ms ready-to-show=${r.marks['main-ready-to-show']}ms${wv}`);
    }
  }
  for (let j = 0; j < targets.length; j++) {
    console.log(`\n[${j}] ${targets[j].label}\nmedian ms since spawn   [min..max]`);
    for (const k of ORDER) {
      const vals = results[j].map((r) => r.marks[k]).filter((v) => typeof v === 'number');
      if (vals.length) console.log(`  ${k.padEnd(28)} ${String(median(vals)).padStart(6)}   [${Math.min(...vals)}..${Math.max(...vals)}]`);
    }
    const memKeys = [...new Set(results[j].flatMap((r) => Object.keys(r.mem)))];
    if (memKeys.length) {
      console.log('median memory MB        [min..max]');
      for (const k of memKeys) {
        const vals = results[j].map((r) => r.mem[k]).filter((v) => typeof v === 'number');
        const toMb = (b) => (b / (1024 * 1024)).toFixed(1);
        if (vals.length) console.log(`  ${k.padEnd(28)} ${toMb(median(vals)).padStart(6)}   [${toMb(Math.min(...vals))}..${toMb(Math.max(...vals))}]`);
      }
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
