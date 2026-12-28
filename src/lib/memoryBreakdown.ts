/**
 * Bellek dökümü (Faz 10 — ölçüm): RAM tüketiminin nereden geldiğini
 * görünür kılan **saf** tahmin katmanı.
 *
 * `performance.memory` yalnız Chromium tabanlı WebView'lerde vardır;
 * Tauri'nin Linux/WebKitGTK ve macOS/WKWebView ortamlarında JS heap okuması
 * yoktur. Bu modül tipleri/alanları karakter sayarak uygulama düzeyinde bir
 * döküm üretir: hangi oturum, metin mi araç çıktısı mı görsel mi, kaç bayt.
 *
 * Tahmin kuralları (kaba ama karşılaştırılabilir):
 * - Metin alanları (içerik, reasoning, tool args JSON'u): 2 bayt/karakter
 *   (UTF-16).
 * - Görsel data URL'leri (`data:...;base64,...`): ASCII latin1 kabul edilir,
 *   1 bayt/karakter. Referanslar (`img:...`) zaten kısadır.
 *
 * Bu modül yalnız okur; hiçbir store'a yazmaz ve hot path'te çağrılmaz
 * (`/perf` / DevTools raporu anında hesaplanır).
 */
import type { ExtraLine, Message, Session } from '../types';

/** UTF-16 metin varsayımı (JS string'leri). */
export const TEXT_BYTES_PER_CHAR = 2;
/** Data URL / base64 ASCII varsayımı (latin1 tek bayt). */
export const IMAGE_BYTES_PER_CHAR = 1;

/** `localStorage`'ın ihtiyaç duyduğumuz alt kümesi (testte taklit edilebilir). */
export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
}

export interface SessionFootprint {
  id: string;
  name: string;
  archived: boolean;
  active: boolean;
  messages: number;
  /** user + assistant içerik karakterleri. */
  textChars: number;
  /** system (araç sonucu/not) içerik karakterleri. */
  toolChars: number;
  /** reasoning + imzalı thinking blokları. */
  reasoningChars: number;
  /** assistant `toolCalls[].args` JSON uzunluğu. */
  callArgsChars: number;
  imageCount: number;
  imageChars: number;
  extrasLines: number;
  extrasChars: number;
  /** Tahmini toplam bayt (yukarıdaki tüm alanlar dahil). */
  estBytes: number;
}

export interface StorageKeyFootprint {
  key: string;
  chars: number;
}

export interface StorageBreakdown {
  available: boolean;
  keys: number;
  chars: number;
  estBytes: number;
  top: StorageKeyFootprint[];
}

export interface MemoryBreakdown {
  sessions: {
    count: number;
    active: number;
    archived: number;
    other: number;
    messages: number;
    textChars: number;
    toolChars: number;
    reasoningChars: number;
    callArgsChars: number;
    imageCount: number;
    imageChars: number;
    estBytes: number;
    /** En büyük 5 oturum (baytça azalan). */
    top: SessionFootprint[];
  };
  /** Tüm oturumların `extras` (geçici terminal satırları) toplamı. */
  extras: { sessions: number; lines: number; chars: number; estBytes: number };
  storage: StorageBreakdown;
  /** Oturum + extras + storage tahmini toplam bayt. */
  estBytes: number;
}

function safeLength(value: string | undefined | null): number {
  return typeof value === 'string' ? value.length : 0;
}

interface MessageStats {
  textChars: number;
  toolChars: number;
  reasoningChars: number;
  callArgsChars: number;
  imageCount: number;
  imageChars: number;
}

function messageStats(m: Message): MessageStats {
  const content = safeLength(m.content);
  const isSystem = m.role === 'system';
  let reasoningChars = safeLength(m.reasoning);
  if (Array.isArray(m.thinking)) {
    for (const b of m.thinking) {
      reasoningChars += safeLength(b?.thinking) + safeLength(b?.signature);
    }
  }
  let callArgsChars = 0;
  if (Array.isArray(m.toolCalls)) {
    for (const c of m.toolCalls) {
      try {
        callArgsChars += JSON.stringify(c?.args ?? {}).length;
      } catch {
        // Döngüsel/çözülemeyen argüman — sayılamaz, atla.
      }
    }
  }
  let imageCount = 0;
  let imageChars = 0;
  if (Array.isArray(m.images)) {
    for (const img of m.images) {
      if (typeof img !== 'string') continue;
      imageCount += 1;
      imageChars += img.length;
    }
  }
  return {
    textChars: isSystem ? 0 : content,
    toolChars: isSystem ? content : 0,
    reasoningChars,
    callArgsChars,
    imageCount,
    imageChars,
  };
}

function extrasStats(lines: readonly ExtraLine[] | undefined): { lines: number; chars: number } {
  if (!Array.isArray(lines) || lines.length === 0) return { lines: 0, chars: 0 };
  let chars = 0;
  for (const l of lines) {
    chars += safeLength(l?.content);
    chars += safeLength(l?.tool?.output);
    chars += safeLength(l?.tool?.args);
  }
  return { lines: lines.length, chars };
}

function bytesForFootprint(f: Omit<SessionFootprint, 'estBytes'>): number {
  const textBytes =
    (f.textChars + f.toolChars + f.reasoningChars + f.callArgsChars + f.extrasChars) *
    TEXT_BYTES_PER_CHAR;
  return textBytes + f.imageChars * IMAGE_BYTES_PER_CHAR;
}

function footprintOf(
  session: Session,
  activeSessionId: string | null,
  extras: readonly ExtraLine[] | undefined,
): SessionFootprint {
  const totals: MessageStats = {
    textChars: 0,
    toolChars: 0,
    reasoningChars: 0,
    callArgsChars: 0,
    imageCount: 0,
    imageChars: 0,
  };
  const messages = Array.isArray(session.messages) ? session.messages : [];
  for (const m of messages) {
    if (!m) continue;
    const s = messageStats(m);
    totals.textChars += s.textChars;
    totals.toolChars += s.toolChars;
    totals.reasoningChars += s.reasoningChars;
    totals.callArgsChars += s.callArgsChars;
    totals.imageCount += s.imageCount;
    totals.imageChars += s.imageChars;
  }
  const ex = extrasStats(extras);
  const base: Omit<SessionFootprint, 'estBytes'> = {
    id: session.id,
    name: session.name || '',
    archived: typeof session.deletedAt === 'number',
    active: session.id === activeSessionId,
    messages: messages.length,
    ...totals,
    extrasLines: ex.lines,
    extrasChars: ex.chars,
  };
  return { ...base, estBytes: bytesForFootprint(base) };
}

/** `localStorage`'ı güvenle döndürür (yoksa/erişim yoksa null). */
function defaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage as unknown as StorageLike;
  } catch {
    return null;
  }
}

/**
 * localStorage anahtarlarının karakter/bayt dökümü.
 * Anahtar başına `key.length + value.length` karakter sayılır.
 */
export function scanStorageBreakdown(raw: StorageLike | null): StorageBreakdown {
  if (!raw) return { available: false, keys: 0, chars: 0, estBytes: 0, top: [] };
  try {
    const items: StorageKeyFootprint[] = [];
    let totalChars = 0;
    const len = raw.length;
    for (let i = 0; i < len; i++) {
      const key = raw.key(i);
      if (key == null) continue;
      const chars = key.length + safeLength(raw.getItem(key));
      items.push({ key, chars });
      totalChars += chars;
    }
    items.sort((a, b) => b.chars - a.chars);
    return {
      available: true,
      keys: items.length,
      chars: totalChars,
      estBytes: totalChars * TEXT_BYTES_PER_CHAR,
      top: items.slice(0, 5),
    };
  } catch {
    return { available: false, keys: 0, chars: 0, estBytes: 0, top: [] };
  }
}

export interface MemoryBreakdownInput {
  sessions: readonly Session[];
  activeSessionId: string | null;
  extras?: Record<string, readonly ExtraLine[]>;
  /** `undefined` → gerçek localStorage taranır; `null` → tarama kapalı. */
  storage?: StorageLike | null;
}

export function buildMemoryBreakdown(input: MemoryBreakdownInput): MemoryBreakdown {
  const extrasMap = input.extras;
  const footprints: SessionFootprint[] = [];
  const totals = {
    active: 0,
    archived: 0,
    other: 0,
    messages: 0,
    textChars: 0,
    toolChars: 0,
    reasoningChars: 0,
    callArgsChars: 0,
    imageCount: 0,
    imageChars: 0,
    estBytes: 0,
  };
  for (const session of input.sessions) {
    if (!session) continue;
    const f = footprintOf(session, input.activeSessionId, extrasMap?.[session.id]);
    footprints.push(f);
    if (f.active) totals.active += 1;
    else if (f.archived) totals.archived += 1;
    else totals.other += 1;
    totals.messages += f.messages;
    totals.textChars += f.textChars;
    totals.toolChars += f.toolChars;
    totals.reasoningChars += f.reasoningChars;
    totals.callArgsChars += f.callArgsChars;
    totals.imageCount += f.imageCount;
    totals.imageChars += f.imageChars;
    totals.estBytes += f.estBytes;
  }

  let extrasSessions = 0;
  let extrasLines = 0;
  let extrasChars = 0;
  if (extrasMap) {
    for (const lines of Object.values(extrasMap)) {
      const st = extrasStats(lines);
      if (st.lines === 0) continue;
      extrasSessions += 1;
      extrasLines += st.lines;
      extrasChars += st.chars;
    }
  }

  const storage =
    input.storage === undefined
      ? scanStorageBreakdown(defaultStorage())
      : scanStorageBreakdown(input.storage);

  const top = [...footprints].sort((a, b) => b.estBytes - a.estBytes).slice(0, 5);

  const extrasEstBytes = extrasChars * TEXT_BYTES_PER_CHAR;
  return {
    sessions: {
      count: footprints.length,
      ...totals,
      top,
    },
    extras: {
      sessions: extrasSessions,
      lines: extrasLines,
      chars: extrasChars,
      estBytes: extrasEstBytes,
    },
    storage,
    estBytes: totals.estBytes + storage.estBytes,
  };
}
