/**
 * Otzaria Integration & Reference Resolution Service for TypesetOK.
 */

import {
  getHostBridge,
  type OtzariaResolvedMatch,
  type OtzariaResolveResponse,
  type OtzariaStatusReport,
} from '../platform/hostBridge.js';
import type { ReferenceLinkMeta } from 'tok-story-editor';
import {
  detectTorahReferences,
  type DetectedReferenceCandidate,
} from './otzariaRefDetector.js';

export interface OtzariaResolutionResult {
  query: string;
  detectedCandidates: DetectedReferenceCandidate[];
  bridgeAvailable: boolean;
  matches: OtzariaResolvedMatch[];
  fallbackDetectionUri: string;
  error?: string | null;
}

export function isValidZayitUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith('zayit://')) return false;
  const rest = lower.slice('zayit://'.length);
  return rest.startsWith('book/') || rest.startsWith('search');
}

export function buildZayitBookLineUri(bookId: number, line?: number | null): string {
  const base = `zayit://book/${Math.max(1, Math.floor(bookId))}`;
  if (line == null) return base;
  return `${base}/line/${Math.max(1, Math.floor(line))}`;
}

export function isValidOtzariaUri(uri: string): boolean {
  if (isValidZayitUri(uri)) return true;
  const trimmed = uri.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith('otzaria://')) return false;
  const rest = lower.slice('otzaria://'.length);
  return (
    rest.startsWith('open/book/') ||
    rest.startsWith('open/pdf/') ||
    rest.startsWith('open/detection') ||
    rest.startsWith('open/search')
  );
}

export function buildOtzariaDetectionUri(query: string): string {
  return `otzaria://open/detection?q=${encodeURIComponent(query.trim())}`;
}

export function buildOtzariaSearchUri(query: string): string {
  return `otzaria://open/search?q=${encodeURIComponent(query.trim())}`;
}

export function buildOtzariaBookUri(bookId: number, index?: number | null, mark = false): string {
  const base = `otzaria://open/book/${bookId}`;
  if (index == null) return base;
  return `${base}?index=${index}${mark ? '&mark' : ''}`;
}

export function buildOtzariaPdfUri(bookId: number, page: number): string {
  return `otzaria://open/pdf/${bookId}?index=${Math.max(1, page)}`;
}

export function buildLinkMetaFromMatch(
  match: OtzariaResolvedMatch,
  originalText: string
): ReferenceLinkMeta {
  return {
    provider: 'otzaria',
    bookId: match.bookId ?? null,
    bookTitle: match.bookTitle,
    sourceType: match.sourceType,
    index: match.index ?? null,
    pdfPage: match.pdfPage ?? null,
    matchedRef: match.matchedRef,
    originalText,
  };
}

class OtzariaService {
  private lastStatus: OtzariaStatusReport | null = null;
  private listeners = new Set<(status: OtzariaStatusReport) => void>();

  public getCachedStatus(): OtzariaStatusReport | null {
    return this.lastStatus;
  }

  public onStatusChange(cb: (status: OtzariaStatusReport) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public async refreshStatus(checkBridge = false): Promise<OtzariaStatusReport> {
    const bridge = getHostBridge();
    const report: OtzariaStatusReport = bridge.otzariaGetStatus
      ? await bridge.otzariaGetStatus(checkBridge)
      : {
          status: 'not_installed',
          canLaunchDeepLink: false,
          protocolRegistered: false,
          bridgeReachable: false,
          diagnostics: [],
        };
    this.lastStatus = report;
    for (const cb of this.listeners) {
      try {
        cb(report);
      } catch {
        // ignore listener errors
      }
    }
    return report;
  }

  public async openDeepLink(uri: string): Promise<void> {
    if (!isValidOtzariaUri(uri)) {
      throw new Error(`Invalid Otzaria URI: ${uri}`);
    }
    const bridge = getHostBridge();
    if (bridge.otzariaOpenLink) {
      await bridge.otzariaOpenLink(uri);
    } else {
      await bridge.openExternal(uri);
    }
  }

  public async searchReference(query: string): Promise<void> {
    const candidate = detectTorahReferences(query)[0];
    const effectiveQuery = candidate ? candidate.normalizedQuery : query.trim();
    if (!effectiveQuery) return;
    await this.openDeepLink(buildOtzariaDetectionUri(effectiveQuery));
  }

  public async resolveReference(rawText: string): Promise<OtzariaResolutionResult> {
    const trimmed = rawText.trim();
    const detectedCandidates = detectTorahReferences(trimmed);
    const primaryQuery = detectedCandidates[0]?.normalizedQuery || trimmed;
    const fallbackDetectionUri = buildOtzariaDetectionUri(primaryQuery);

    let bridgeResp: OtzariaResolveResponse = {
      bridgeAvailable: false,
      matches: [],
    };
    try {
      const bridge = getHostBridge();
      if (bridge.otzariaResolveRef) {
        bridgeResp = await bridge.otzariaResolveRef(primaryQuery);
      }
    } catch (err) {
      bridgeResp = {
        bridgeAvailable: false,
        matches: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }

    return {
      query: primaryQuery,
      detectedCandidates,
      bridgeAvailable: bridgeResp.bridgeAvailable,
      matches: bridgeResp.matches || [],
      fallbackDetectionUri,
      error: bridgeResp.error,
    };
  }
}

export const otzariaService = new OtzariaService();
