import { i18n } from '../i18n';
import { hostSettings } from '../platform/hostSettings.js';
import type { DocumentSettings } from '../types.js';
import { isTorahBindingId, isValidCoverImageSrc, type TorahBindingChoice } from '../utils/torahCover.js';

export interface RecentProject {
  name: string;
  path?: string;
  time?: string;
  lastSavedAt?: string;
  lastClosedAt?: string;
  pages: number;
  template: number;
  templateId?: string;
  templateName?: string;
  author?: string;
  coverImage?: string;
  coverSubtitle?: string;
  coverBinding?: TorahBindingChoice;
  volumeSerial?: string;
  relativePath?: string;
}

const TEMPLATE_ID_TO_INDEX: Record<string, number> = {
  gemara: 0,
  mikraot: 1,
  prose: 2,
  notes: 3,
  bulletin: 4,
};

export function resolveTemplateIndex(templateId?: string): number {
  if (!templateId) return 0;
  return TEMPLATE_ID_TO_INDEX[templateId] ?? 2; // default to 'prose' (index 2) if unknown/blank
}

export function buildCoverFieldsFromSettings(settings?: Partial<DocumentSettings>): {
  coverImage?: string;
  coverSubtitle?: string;
  coverBinding?: TorahBindingChoice;
} {
  if (!settings) return {};
  const image = isValidCoverImageSrc(settings.coverImage) ? settings.coverImage.trim() : undefined;
  const subtitle = typeof settings.coverSubtitle === 'string' && settings.coverSubtitle.trim()
    ? settings.coverSubtitle.trim()
    : undefined;
  const binding: TorahBindingChoice | undefined = settings.coverBinding === 'auto' || isTorahBindingId(settings.coverBinding)
    ? settings.coverBinding
    : undefined;
  return {
    ...(image ? { coverImage: image } : {}),
    ...(subtitle ? { coverSubtitle: subtitle } : {}),
    ...(binding ? { coverBinding: binding } : {})
  };
}

let cachedRecentRaw: string | null = null;
let cachedRecentParsed: RecentProject[] | null = null;

function invalidateRecentCache(): void {
  cachedRecentRaw = null;
  cachedRecentParsed = null;
}

function saveRecentProjectsSafe(list: RecentProject[]): void {
  invalidateRecentCache();
  const capped = list.slice(0, 50);
  try {
    hostSettings.set('tok_recent_projects', JSON.stringify(capped));
    return;
  } catch (err) {
    // If localStorage quota is tight due to embedded cover data URLs, strip coverImage
    // from the oldest entries first while keeping the newest items intact.
    const trimmed = capped.map((item) => ({ ...item }));
    for (let i = trimmed.length - 1; i >= 0; i--) {
      if (trimmed[i].coverImage) {
        delete trimmed[i].coverImage;
        try {
          hostSettings.set('tok_recent_projects', JSON.stringify(trimmed));
          return;
        } catch {
          // keep pruning older cover images
        }
      }
    }
    console.warn('[WELCOME] Failed to persist recent projects:', err);
  }
}

const DUMMY_PROJECT_NAMES = new Set([
  'מסכת ברכות — מהדורת מופת.tok',
  'מסכת ברכות — מהדורת מופת',
  'מסכת ברכות — צורת הדף.tok',
  'מסכת ברכות — צורת הדף',
  'מסכת ברכות.tok',
  'מסכת ברכות',
  'ספר תהילים עם פירוש המילות.tok',
  'ספר תהילים עם פירוש המילות',
  'ספר תהילים.tok',
  'ספר תהילים',
  'עלון שבת קודש — גיליון ק״מ.tok',
  'עלון שבת קודש — גיליון ק״מ',
  'עלון שבת קודש.tok',
  'עלון שבת קודש',
  'דמו — מסכת ברכות.tok',
  'דמו — מסכת ברכות',
  'דמו — מקראות גדולות.tok',
  'דמו — מקראות גדולות',
  'דמו — ספר קריאה וטקסט רציף.tok',
  'דמו — ספר קריאה וטקסט רציף',
  'דמו — ספר עם הערות שוליים.tok',
  'דמו — ספר עם הערות שוליים',
  'דמו — עלון וקונטרס.tok',
  'דמו — עלון וקונטרס',
  'פרויקט דף גמרא.tok',
  'פרויקט דף גמרא',
  'דף גמרא.tok',
  'דף גמרא',
  'פרויקט מקראות גדולות.tok',
  'פרויקט מקראות גדולות',
  'מקראות גדולות.tok',
  'מקראות גדולות',
  'מקראות גדולות — בראשית.tok',
  'מקראות גדולות — בראשית',
  'ספר קריאה וטקסט רציף.tok',
  'ספר קריאה וטקסט רציף',
  'ספר קריאה — מהדורה ראשונה.tok',
  'ספר קריאה — מהדורה ראשונה',
  'ספר עם הערות שוליים.tok',
  'ספר עם הערות שוליים',
  'ספר עם הערות — חלק א׳.tok',
  'ספר עם הערות — חלק א׳',
  'עלון וקונטרס.tok',
  'עלון וקונטרס',
  'מסמך ריק.tok',
  'מסמך ריק'
]);

/**
 * Checks whether a project name or path is a demo / sample / dummy project
 * which must never appear on the home screen or anywhere in the UI.
 */
export function isDemoProject(name?: string, path?: string): boolean {
  if (!name && !path) return true;
  const n = (name || '').trim();
  const lower = n.toLowerCase();
  const p = (path || '').toLowerCase();
  const cleanName = n.replace(/\.tok$/i, '').trim();

  // Any project without a real directory path is a sample / phantom project
  if (!path || path === name || (!path.includes('/') && !path.includes('\\'))) {
    return true;
  }

  if (DUMMY_PROJECT_NAMES.has(n) || DUMMY_PROJECT_NAMES.has(cleanName)) return true;

  if (
    lower.startsWith('דמו') ||
    lower.includes('דמו —') ||
    lower.includes('דמו -') ||
    lower.includes('דמו:') ||
    lower.includes('demo') ||
    lower.includes('דוגמה') ||
    lower.includes('דוגמא') ||
    lower.includes('sample') ||
    lower.includes('תבנית')
  ) {
    return true;
  }

  if (p.includes('tok_demo') || p.includes('demo') || p.includes('sample')) {
    return true;
  }

  return false;
}

/**
 * Actively purges all legacy sample, demo, or phantom projects from storage.
 */
export function purgeAllDemoProjects(): void {
  try {
    const raw = hostSettings.get('tok_recent_projects');
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const cleaned = parsed.filter((p) => p && typeof p.name === 'string' && !isDemoProject(p.name, p.path));
    if (cleaned.length !== parsed.length) {
      invalidateRecentCache();
      hostSettings.set('tok_recent_projects', JSON.stringify(cleaned));
    }
  } catch (err) {
    console.warn('[WELCOME] Failed to prune demo recent projects:', err);
  }
}

/** Format accurate project timestamp into readable Hebrew/English date and time. */
export function formatProjectTimestamp(isoOrDate?: string): string {
  if (!isoOrDate || isoOrDate === 'זה עתה') {
    const d = new Date();
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()} ${timeStr}`;
  }
  try {
    const d = new Date(isoOrDate);
    if (isNaN(d.getTime())) return isoOrDate;
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    if (isToday) {
      return i18n.getLanguage() === 'en' ? `Today ${timeStr}` : `היום ${timeStr}`;
    }
    const dateStr = `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
    return `${dateStr} ${timeStr}`;
  } catch {
    return isoOrDate;
  }
}

export function getRecentProjects(): RecentProject[] {
  try {
    const raw = hostSettings.get('tok_recent_projects');
    if (raw) {
      if (raw === cachedRecentRaw && cachedRecentParsed) {
        return cachedRecentParsed.map((p) => ({ ...p }));
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const filtered = parsed
          .filter((p) => p && typeof p.name === 'string' && !isDemoProject(p.name, p.path));
        if (filtered.length !== parsed.length) {
          const nextRaw = JSON.stringify(filtered);
          hostSettings.set('tok_recent_projects', nextRaw);
          cachedRecentRaw = nextRaw;
        } else {
          cachedRecentRaw = raw;
        }
        const mapped = filtered.map((p) => {
          const accurateTime = p.lastSavedAt || p.lastClosedAt;
          return {
            ...p,
            time: formatProjectTimestamp(accurateTime || p.time)
          };
        });
        cachedRecentParsed = mapped;
        return mapped.map((p) => ({ ...p }));
      }
    }
  } catch (err) {
    console.warn('[WELCOME] Failed to read recent projects:', err);
  }
  return [];
}

export function addRecentProject(entry: {
  name: string;
  path?: string;
  pages?: number;
  template?: number;
  templateId?: string;
  templateName?: string;
  author?: string;
  coverImage?: string;
  coverSubtitle?: string;
  coverBinding?: TorahBindingChoice;
  volumeSerial?: string;
  relativePath?: string;
  lastSavedAt?: string;
  lastClosedAt?: string;
}): void {
  if (!entry || isDemoProject(entry.name, entry.path)) {
    return;
  }
  try {
    const nowIso = new Date().toISOString();
    const saved = entry.lastSavedAt || nowIso;
    const existingAll = getRecentProjects();
    const prev = existingAll.find((p) => (entry.path && p.path === entry.path) || p.name === entry.name);
    const list = existingAll.filter((p) => p.name !== entry.name && p.path !== entry.path);
    const resolvedIdx = entry.template ?? (entry.templateId ? resolveTemplateIndex(entry.templateId) : (prev?.template ?? 0));
    const coverImage = entry.coverImage !== undefined
      ? (isValidCoverImageSrc(entry.coverImage) ? entry.coverImage.trim() : undefined)
      : prev?.coverImage;
    const coverSubtitle = entry.coverSubtitle !== undefined
      ? (entry.coverSubtitle.trim() || undefined)
      : prev?.coverSubtitle;
    const coverBinding = entry.coverBinding !== undefined
      ? entry.coverBinding
      : prev?.coverBinding;
    const volumeSerial = entry.volumeSerial !== undefined ? (entry.volumeSerial || undefined) : prev?.volumeSerial;
    const relativePath = entry.relativePath !== undefined ? (entry.relativePath || undefined) : prev?.relativePath;

    list.unshift({
      name: entry.name,
      path: entry.path,
      lastSavedAt: saved,
      lastClosedAt: entry.lastClosedAt,
      time: formatProjectTimestamp(saved),
      pages: entry.pages ?? 1,
      template: resolvedIdx,
      ...(entry.templateId ? { templateId: entry.templateId } : {}),
      ...(entry.templateName ? { templateName: entry.templateName } : {}),
      ...(entry.author ? { author: entry.author } : {}),
      ...(coverImage ? { coverImage } : {}),
      ...(coverSubtitle ? { coverSubtitle } : {}),
      ...(coverBinding && coverBinding !== 'auto' ? { coverBinding } : {}),
      ...(volumeSerial ? { volumeSerial } : {}),
      ...(relativePath ? { relativePath } : {})
    });
    saveRecentProjectsSafe(list);
  } catch (err) {
    console.warn('[WELCOME] Failed to save recent project:', err);
  }
}

export function updateRecentProjectCover(
  nameOrPath: string,
  cover: {
    title?: string;
    author?: string;
    coverImage?: string | null;
    coverSubtitle?: string | null;
    coverBinding?: TorahBindingChoice;
  }
): void {
  if (!nameOrPath) return;
  try {
    const list = getRecentProjects();
    let changed = false;
    for (const p of list) {
      if (p.path === nameOrPath || p.name === nameOrPath || p.name === `${nameOrPath}.tok`) {
        if (cover.title && cover.title.trim()) {
          p.name = `${cover.title.trim().replace(/\.tok$/i, '')}.tok`;
        }
        if (cover.author !== undefined) {
          if (cover.author.trim()) p.author = cover.author.trim();
          else delete p.author;
        }
        if (cover.coverImage === null || cover.coverImage === '') {
          delete p.coverImage;
        } else if (cover.coverImage !== undefined && isValidCoverImageSrc(cover.coverImage)) {
          p.coverImage = cover.coverImage.trim();
        }
        if (cover.coverSubtitle === null || cover.coverSubtitle === '') {
          delete p.coverSubtitle;
        } else if (cover.coverSubtitle !== undefined) {
          p.coverSubtitle = cover.coverSubtitle.trim();
        }
        if (cover.coverBinding !== undefined) {
          if (cover.coverBinding === 'auto') delete p.coverBinding;
          else p.coverBinding = cover.coverBinding;
        }
        changed = true;
        break;
      }
    }
    if (changed) saveRecentProjectsSafe(list);
  } catch (err) {
    console.warn('[WELCOME] Failed to update recent project cover:', err);
  }
}

export function updateProjectClosedTime(nameOrPath: string): void {
  try {
    const list = getRecentProjects();
    const nowIso = new Date().toISOString();
    for (const p of list) {
      if (p.name === nameOrPath || p.path === nameOrPath) {
        p.lastClosedAt = nowIso;
        break;
      }
    }
    saveRecentProjectsSafe(list);
  } catch (err) {
    console.warn('[WELCOME] Failed to update recent projects:', err);
  }
}

export function removeRecentProject(nameOrPath: string): void {
  if (!nameOrPath) return;
  try {
    const list = getRecentProjects().filter((p) => p.name !== nameOrPath && p.path !== nameOrPath);
    saveRecentProjectsSafe(list);
  } catch (err) {
    console.warn('[WELCOME] Failed to update recent projects:', err);
  }
}

export function renameRecentProject(oldName: string, newName: string, newPath?: string, oldPath?: string): void {
  try {
    const cleanNew = newName.trim();
    if (!cleanNew) return;
    const list = getRecentProjects().map((p) => {
      const matched = (oldPath && p.path === oldPath) || p.name === oldName;
      if (matched) {
        return {
          ...p,
          name: cleanNew,
          ...(newPath ? { path: newPath } : {})
        };
      }
      return p;
    });
    saveRecentProjectsSafe(list);
  } catch (err) {
    console.warn('[WELCOME] Failed to update recent projects:', err);
  }
}

export function updateRecentProjectLocation(
  oldPath: string,
  newPath: string,
  volumeSerial?: string | null,
  relativePath?: string | null
): void {
  if (!oldPath) return;
  try {
    let changed = false;
    const list = getRecentProjects().map((p) => {
      if (p.path === oldPath) {
        changed = true;
        return {
          ...p,
          path: newPath || p.path,
          ...(volumeSerial !== undefined ? (volumeSerial ? { volumeSerial } : { volumeSerial: undefined }) : {}),
          ...(relativePath !== undefined ? (relativePath ? { relativePath } : { relativePath: undefined }) : {})
        };
      }
      return p;
    });
    if (changed) saveRecentProjectsSafe(list);
  } catch (err) {
    console.warn('[WELCOME] Failed to update recent project location:', err);
  }
}
