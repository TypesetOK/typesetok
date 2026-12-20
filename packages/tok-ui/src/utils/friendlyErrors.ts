import { i18n, t } from '../i18n.js';

export interface FriendlyErrorResult {
  /** Plain, non-technical explanation in the current UI language. */
  message: string;
  /** Raw technical message retained strictly for logs and collapsible details. */
  details: string;
  /** True when the original message was replaced by a simplified explanation. */
  simplified: boolean;
}

const TECHNICAL_PATTERNS: Array<{ re: RegExp; key: string }> = [
  // File / Path / OS errors
  {
    re: /\b(enoent|no such file or directory|cannot find the file|cannot find the path|system cannot find|os error 2\b|os error 3\b|file not found)\b/i,
    key: 'errFileNotFound',
  },
  {
    re: /\b(eacces|eperm|permission denied|access is denied|os error 5\b|unauthorized access)\b/i,
    key: 'errPermissionDenied',
  },
  {
    re: /\b(ebusy|os error 32\b|being used by another process|sharing violation|resource is busy|file is locked)\b/i,
    key: 'errFileInUse',
  },
  {
    re: /\b(enospc|os error 112\b|not enough space|no space left|disk full)\b/i,
    key: 'errDiskFull',
  },
  {
    re: /\b(erofs|read-only file system|enametoolong|os error 123\b|os error 206\b|filename, directory name, or volume label syntax|invalid path)\b/i,
    key: 'errInvalidPath',
  },
  // WebView2 busy
  {
    re: /0x800700aa|resource is in use|webview2/i,
    key: 'errAppBusy',
  },
  // Network / Connectivity / HTTP
  {
    re: /\b(failed to fetch|networkerror|network error|econnrefused|connection refused|econnreset|enotfound|dns|error sending request|reqwest|socket hang up|err_internet_disconnected|err_name_not_resolved|offline)\b/i,
    key: 'errNetworkUnavailable',
  },
  {
    re: /\b(etimedout|timed out|timeout|deadline elapsed|abort(ed)?error|request aborted)\b/i,
    key: 'errTimeout',
  },
  {
    re: /\b(401|403|unauthorized|forbidden|invalid api key|authentication failed|incorrect api key)\b/i,
    key: 'errAuthFailed',
  },
  {
    re: /\b(429|rate limit|too many requests|quota exceeded)\b/i,
    key: 'errRateLimited',
  },
  {
    re: /\b(500|502|503|504|bad gateway|service unavailable|internal server error)\b/i,
    key: 'errServerUnavailable',
  },
  // Security / Verification / Policy
  {
    re: /\b(sha-?256|checksum|ed25519|signature verification|bad signature|tampered|integrity check)\b/i,
    key: 'errVerificationFailed',
  },
  {
    re: /\b(safe mode|safer|blocked by policy|path\s*policy|unc network path|outside allowed|blocked unsupported|not authorized)\b/i,
    key: 'errBlockedByPolicy',
  },
  // File Format / Parsing / JSON / ZIP / Archive
  {
    re: /\b(serde_json|unexpected token|invalid json|json\.parse|syntaxerror|invalid zip|corrupt|malformed|unexpected eof|invalid utf-?8|bad archive|not a valid docx|zip error)\b/i,
    key: 'errCorruptOrInvalidFile',
  },
  // Fonts
  {
    re: /\b(invalid font|ttf|otf|woff|font table|missing glyph|font validation|font embed)\b/i,
    key: 'errInvalidFont',
  },
  // Memory
  {
    re: /\b(out of memory|allocation failed|memory allocation|oom)\b/i,
    key: 'errOutOfMemory',
  },
  // Desktop host unavailable
  {
    re: /\b(desktop host unavailable)\b/i,
    key: 'desktopOnlyFeature',
  },
  // Rust / IPC internals
  {
    re: /\b(lock poisoned|poisonerror|channel closed|joinerror|task panicked|panicked at|tauri_internals|__tauri|ipc error)\b/i,
    key: 'errInternalProblem',
  },
  // PDF export
  {
    re: /\b(pdf.*(fail|error)|cannot render pdf|export.*pdf.*fail|harfbuzz|oxidize|printpdf)\b/i,
    key: 'errPdfExportFailed',
  },
];

const JARGON_MARKER_RE =
  /(os error \d+|0x[0-9a-f]{6,}|::|stack trace|\bat\s+\S+\s*\(|traceback|panic|exception|errno|serde|tokio|reqwest|tauri|wasm|null pointer|undefined is not|cannot read propert|is not a function|typeerror:|referenceerror:|\{\s*"|\n\s*at\s+)/i;

export function extractRawErrorMessage(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err.trim();
  if (err instanceof Error) return (err.message || err.name || '').trim();
  if (typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.userMessage === 'string' && obj.userMessage.trim()) return obj.userMessage.trim();
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err).trim();
}

function hasHebrew(text: string): boolean {
  return /[\u0590-\u05FF]/.test(text);
}

function isLikelyEnglishJargon(text: string): boolean {
  if (hasHebrew(text)) return false;
  if (JARGON_MARKER_RE.test(text)) return true;
  if (text.length > 160) return true;
  // Detect typical Rust/Node raw error phrasing containing ASCII colon chains or brackets
  const latinWords = text.match(/[A-Za-z]{3,}/g) || [];
  if (latinWords.length >= 4 && i18n.getLanguage() === 'he') {
    return true;
  }
  return false;
}

/**
 * Converts a raw JS/Rust/OS/network error into a plain-language message in the
 * active UI language (`he` or `en`), preserving the raw text in `details` for logs.
 */
export function humanizeError(err: unknown, fallbackKey = 'errGenericSimple'): FriendlyErrorResult {
  const details = extractRawErrorMessage(err);
  if (!details) {
    return {
      message: t(fallbackKey),
      details: '',
      simplified: true,
    };
  }

  // If the caller explicitly provided a localized `userMessage` and it is free of jargon, preserve it.
  if (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as Record<string, unknown>).userMessage === 'string' &&
    !JARGON_MARKER_RE.test((err as Record<string, string>).userMessage)
  ) {
    const um = (err as Record<string, string>).userMessage.trim();
    if (um) {
      return { message: um, details, simplified: false };
    }
  }

  for (const rule of TECHNICAL_PATTERNS) {
    if (rule.re.test(details)) {
      return {
        message: t(rule.key),
        details,
        simplified: true,
      };
    }
  }

  // Avoid dumping raw stack traces, JSON blobs, or long English technical strings onto Hebrew users.
  if (JARGON_MARKER_RE.test(details) || isLikelyEnglishJargon(details)) {
    return {
      message: t(fallbackKey),
      details,
      simplified: true,
    };
  }

  // Also avoid dumping very long developer messages onto English users.
  if (details.length > 220) {
    return {
      message: t(fallbackKey),
      details,
      simplified: true,
    };
  }

  return {
    message: details,
    details,
    simplified: false,
  };
}

/** Convenience wrapper returning just the plain-language error text. */
export function friendlyErrorText(err: unknown, fallbackKey = 'errGenericSimple'): string {
  return humanizeError(err, fallbackKey).message;
}
