/**
 * Gizlilik dostu çökme/hata raporlama — **yalnız yerel** tanılama kaydı.
 *
 * MacroCode yerel + BYOK + telemetrisiz bir uygulamadır: hiçbir rapor ağa
 * gönderilmez, otomatik yükleme yoktur. Bu modül:
 * - render hatalarını (`ErrorBoundary`), yakalanmayan promise redlerini ve
 *   `error` olaylarını **redakte edilmiş** biçimde son N rapor olarak
 *   `localStorage`'da tutar,
 * - kullanıcının istediğinde panoya kopyalayabileceği bir tanılama metni
 *   üretir (`/report`, hata ekranı, Ayarlar → Hakkında).
 *
 * Gizlilik kuralları:
 * - `logger.redact` (API anahtarı/token/parola alan ve kalıpları) uygulanır,
 * - ana dizin yolları (`/home/<kullanıcı>`, `/Users/<kullanıcı>`,
 *   `C:\\Users\\<kullanıcı>`) `~` ile maskelenir,
 * - mesaj/yığın/log alanları uzunluk sınırıyla kırpılır.
 */
import { APP_VERSION } from './appInfo';
import { logError, recentLogs, redact, type LogEntry } from './logger';
import { secureRandomId } from './randomId';

export const CRASH_REPORT_STORAGE_KEY = 'macrocode:crash-reports';
export const MAX_CRASH_REPORTS = 20;
export const CRASH_LOG_LIMIT = 20;

export interface CrashReport {
  id: string;
  ts: number;
  /** `render` | `unhandled` | `unhandled-rejection` | `manual` | … */
  source: string;
  name: string;
  message: string;
  stack?: string;
  componentStack?: string;
  context?: Record<string, unknown>;
  appVersion: string;
  platform: string;
  tauri: boolean;
  /** Çökme anındaki son loglar (eskiden yeniye, redakte edilmiş). */
  logs: LogEntry[];
}

export interface CaptureCrashOptions {
  source?: string;
  componentStack?: string;
  context?: Record<string, unknown>;
}

const memory: CrashReport[] = [];

/** Ana dizin yollarındaki kullanıcı adını `~` ile maskeler. */
export function scrubPaths(text: string): string {
  return text
    .replace(/\/(?:Users|home)\/[^/\s"'`)\]]+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`)\]]+/g, '~');
}

function scrubDeep(value: unknown, depth = 0): unknown {
  if (depth > 4) return '…';
  if (typeof value === 'string') return scrubPaths(value);
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}

function sanitizeText(value: string, max: number): string {
  const redacted = redact(value);
  const text = scrubPaths(typeof redacted === 'string' ? redacted : value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function sanitizeValue(value: unknown): unknown {
  return scrubDeep(redact(value));
}

function errorDetails(error: unknown): { name: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      name: sanitizeText(error.name || 'Error', 80),
      message: sanitizeText(error.message || 'Error', 500),
      ...(error.stack ? { stack: sanitizeText(error.stack, 4000) } : {}),
    };
  }
  if (typeof error === 'string') {
    return { name: 'Error', message: sanitizeText(error, 500) };
  }
  try {
    const serialized = JSON.stringify(redact(error));
    return {
      name: 'Error',
      message: sanitizeText(serialized && serialized !== '{}' ? serialized : String(error), 500),
    };
  } catch {
    return { name: 'Error', message: sanitizeText(String(error), 500) };
  }
}

function platformInfo(): { platform: string; tauri: boolean } {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const platform =
    nav && typeof nav.platform === 'string' && nav.platform ? nav.platform : 'unknown';
  const tauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  return { platform, tauri };
}

function snapshotLogs(): LogEntry[] {
  return recentLogs(CRASH_LOG_LIMIT)
    .reverse()
    .map((entry) => ({
      ts: entry.ts,
      level: entry.level,
      event: sanitizeText(entry.event, 160),
      ...(entry.data !== undefined ? { data: sanitizeValue(entry.data) } : {}),
    }));
}

function parseReport(raw: unknown): CrashReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<CrashReport>;
  if (typeof r.id !== 'string' || typeof r.message !== 'string') return null;
  return {
    id: r.id,
    ts: typeof r.ts === 'number' ? r.ts : Date.now(),
    source: typeof r.source === 'string' ? r.source : 'unknown',
    name: typeof r.name === 'string' ? r.name : 'Error',
    message: r.message,
    ...(typeof r.stack === 'string' ? { stack: r.stack } : {}),
    ...(typeof r.componentStack === 'string' ? { componentStack: r.componentStack } : {}),
    ...(r.context && typeof r.context === 'object' && !Array.isArray(r.context)
      ? { context: r.context as Record<string, unknown> }
      : {}),
    appVersion: typeof r.appVersion === 'string' ? r.appVersion : APP_VERSION,
    platform: typeof r.platform === 'string' ? r.platform : 'unknown',
    tauri: r.tauri === true,
    logs: Array.isArray(r.logs) ? (r.logs as LogEntry[]).slice(-CRASH_LOG_LIMIT) : [],
  };
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readStored(): CrashReport[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(CRASH_REPORT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => parseReport(item))
      .filter((item): item is CrashReport => item !== null);
  } catch {
    return [];
  }
}

function writeStored(items: CrashReport[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(CRASH_REPORT_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Depolama dolu/kapalı; bellek kopyası oturum boyunca yeterli.
  }
}

function persist(report: CrashReport): void {
  memory.push(report);
  while (memory.length > MAX_CRASH_REPORTS) memory.shift();
  const stored = readStored();
  const next = [...stored, report]
    .filter((item, index, all) => all.findIndex((x) => x.id === item.id) === index)
    .sort((a, b) => a.ts - b.ts)
    .slice(-MAX_CRASH_REPORTS);
  writeStored(next);
}

/**
 * Bir hatayı redakte edilmiş rapor olarak kaydeder (ağ yok, yalnız yerel).
 * Asla fırlatmaz — raporlama hatası uygulama akışını bozmamalıdır.
 */
export function captureCrashReport(
  error: unknown,
  options: CaptureCrashOptions = {},
): CrashReport | null {
  try {
    const details = errorDetails(error);
    const platform = platformInfo();
    const report: CrashReport = {
      id: secureRandomId(),
      ts: Date.now(),
      source: options.source ?? 'manual',
      name: details.name,
      message: details.message,
      ...(details.stack ? { stack: details.stack } : {}),
      ...(options.componentStack
        ? { componentStack: sanitizeText(options.componentStack, 3000) }
        : {}),
      ...(options.context
        ? { context: sanitizeValue(options.context) as Record<string, unknown> }
        : {}),
      appVersion: APP_VERSION,
      platform: platform.platform,
      tauri: platform.tauri,
      logs: snapshotLogs(),
    };
    persist(report);
    logError('crash.captured', {
      source: report.source,
      name: report.name,
      message: report.message,
    });
    return report;
  } catch {
    return null;
  }
}

/** Kayıtlı raporlar (en yeni önce). */
export function listCrashReports(): CrashReport[] {
  const merged = new Map<string, CrashReport>();
  for (const item of readStored()) merged.set(item.id, item);
  for (const item of memory) merged.set(item.id, item);
  // Aynı milisaniyede üretilen raporlarda `ts` eşittir; Map sırası eskiden
  // yeniye olduğu için eşitlikte sonraki (daha yeni) önce gelmelidir.
  const ordered = [...merged.values()];
  const order = new Map(ordered.map((item, index) => [item.id, index]));
  return ordered.sort((a, b) => b.ts - a.ts || (order.get(b.id) ?? 0) - (order.get(a.id) ?? 0));
}

/** Son kayıtlı rapor (yoksa `null`). */
export function getLastCrashReport(): CrashReport | null {
  return listCrashReports()[0] ?? null;
}

/** Kayıtlı tüm raporları siler (bellek + localStorage). */
export function clearCrashReports(): void {
  memory.length = 0;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(CRASH_REPORT_STORAGE_KEY);
  } catch {
    // Depolama erişilemezse bellek temizlendi.
  }
}

function logLine(entry: LogEntry): string {
  const t = new Date(entry.ts).toISOString().slice(11, 23);
  const data =
    entry.data !== undefined && entry.data !== ''
      ? ` ${JSON.stringify(entry.data).slice(0, 600)}`
      : ' ';
  return `[${t}] ${entry.level.toUpperCase()} ${entry.event}${data}`;
}

/** Tek raporu panoya/yapıştırmaya uygun düz metne çevirir. */
export function formatCrashReport(report: CrashReport): string {
  const lines = [
    'MacroCode diagnostic report',
    `App: MacroCode ${report.appVersion}`,
    `Platform: ${report.platform}${report.tauri ? ' (desktop)' : ''}`,
    `Time: ${new Date(report.ts).toISOString()}`,
    `Source: ${report.source}`,
    `Error: ${report.name}: ${report.message}`,
  ];
  if (report.stack) lines.push('', 'Stack:', report.stack);
  if (report.componentStack) lines.push('', 'Component stack:', report.componentStack);
  if (report.context) {
    lines.push('', 'Context:', JSON.stringify(report.context, null, 2).slice(0, 2000));
  }
  if (report.logs.length > 0) {
    lines.push('', `Recent logs (${report.logs.length}):`, ...report.logs.map(logLine));
  }
  return lines.join('\n');
}

/**
 * Kullanıcının elle kopyalayacağı tam tanılama metni: sürüm/platform,
 * kayıtlı son hata raporu ve güncel log kuyruğu (hepsi redakte edilmiş).
 */
export function buildDiagnosticReport(): string {
  const reports = listCrashReports();
  const lines = ['MacroCode diagnostic report', `App: MacroCode ${APP_VERSION}`];
  const platform = platformInfo();
  lines.push(`Platform: ${platform.platform}${platform.tauri ? ' (desktop)' : ''}`);
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`Saved error reports: ${reports.length}`);
  lines.push('', 'Privacy: local only — nothing in this report is uploaded automatically.');
  if (reports.length > 0) {
    lines.push('', '── Last error report ──', formatCrashReport(reports[0]));
  } else {
    lines.push('', '── No saved error reports ──');
  }
  const logs = snapshotLogs();
  lines.push(
    '',
    `── Recent logs (${logs.length}) ──`,
    ...(logs.length > 0 ? logs.map(logLine) : ['(no log entries)']),
  );
  return lines.join('\n');
}

type ErrorTarget = Pick<Window, 'addEventListener' | 'removeEventListener'>;

let uninstallGlobals: (() => void) | null = null;
let lastSignature = '';
let lastSignatureAt = 0;
const DEDUPE_WINDOW_MS = 1000;

/**
 * Global `error` + `unhandledrejection` dinleyicilerini kurar.
 * Aynı hata 1 saniye içinde tekrar gelirse (hata fırtınası) tekrar kaydedilmez.
 * Dönen fonksiyon dinleyicileri kaldırır; ikinci çağrı öncekini kaldırır.
 */
export function installGlobalErrorReporting(target?: ErrorTarget): () => void {
  uninstallGlobals?.();
  const host: ErrorTarget | undefined =
    target ?? (typeof window !== 'undefined' ? window : undefined);
  if (!host) return () => {};

  const record = (error: unknown, source: string, context?: Record<string, unknown>): void => {
    const details = errorDetails(error);
    const signature = `${source}:${details.name}:${details.message}`;
    const now = Date.now();
    if (signature === lastSignature && now - lastSignatureAt < DEDUPE_WINDOW_MS) return;
    lastSignature = signature;
    lastSignatureAt = now;
    captureCrashReport(error, { source, ...(context ? { context } : {}) });
  };

  const onError = (event: Event): void => {
    const e = event as ErrorEvent;
    const error =
      e.error instanceof Error
        ? e.error
        : new Error(typeof e.message === 'string' && e.message ? e.message : 'Script error');
    record(error, 'unhandled', {
      ...(typeof e.filename === 'string' && e.filename ? { filename: e.filename } : {}),
      ...(typeof e.lineno === 'number' ? { lineno: e.lineno } : {}),
      ...(typeof e.colno === 'number' ? { colno: e.colno } : {}),
    });
  };

  const onRejection = (event: Event): void => {
    const reason = (event as PromiseRejectionEvent).reason;
    const error = reason instanceof Error ? reason : new Error(String(reason));
    record(error, 'unhandled-rejection');
  };

  host.addEventListener('error', onError);
  host.addEventListener('unhandledrejection', onRejection);
  const uninstall = () => {
    host.removeEventListener('error', onError);
    host.removeEventListener('unhandledrejection', onRejection);
    if (uninstallGlobals === uninstall) uninstallGlobals = null;
  };
  uninstallGlobals = uninstall;
  return uninstall;
}
