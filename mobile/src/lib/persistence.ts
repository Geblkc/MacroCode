import { invoke, isTauri } from '@/platform/tauri';
import type { ProviderId, Session } from '@/types';
import { useSessionStore } from '@/store/session';
import { useSettingsStore, type PersistedSettings } from '@/store/settings';

/**
 * Cihaz-içi kalıcılık katmanı.
 *
 * - **Tauri (Android/masaüstü):** Rust `db_*` komutları → `macrocode.db` (SQLite).
 * - **Tarayıcı önizlemesi:** aynı şekil `localStorage`'a yazılır (yalnızca geliştirme).
 *
 * Eski zustand `persist` kayıtları (`state` sarmalı) ilk açılışta tek seferlik taşınır.
 */

const LEGACY_SESSIONS = 'macrocode-mobile-sessions';
const LEGACY_SETTINGS = 'macrocode-mobile-settings';
const DEV_SESSIONS = 'macrocode-mobile-dev-sessions';
const DEV_SETTINGS = 'macrocode-mobile-dev-settings';
const SAVE_DEBOUNCE_MS = 300;

interface DbSnapshot {
  schemaVersion: number;
  sessions: Session[];
  settings: string | null;
  activeSession: string | null;
}

interface StoredSessions {
  sessions: Session[];
  activeId: string | null;
}

function parseSettings(raw: unknown): PersistedSettings | null {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const body = (v.state && typeof v.state === 'object' ? v.state : v) as Record<string, unknown>;
  const provider = body.provider;
  if (typeof provider !== 'string') return null;
  return {
    provider: provider as ProviderId,
    model: typeof body.model === 'string' ? body.model : '',
    systemPrompt: typeof body.systemPrompt === 'string' ? body.systemPrompt : '',
    language: (body.language as PersistedSettings['language']) ?? 'auto',
    theme: body.theme === 'light' ? 'light' : 'dark',
    fontSize: typeof body.fontSize === 'number' ? body.fontSize : 15,
    baseUrls:
      body.baseUrls && typeof body.baseUrls === 'object'
        ? (body.baseUrls as PersistedSettings['baseUrls'])
        : {},
  };
}

function parseSessions(raw: unknown): StoredSessions | null {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const body = (v.state && typeof v.state === 'object' ? v.state : v) as Record<string, unknown>;
  if (!Array.isArray(body.sessions)) return null;
  return {
    sessions: body.sessions as Session[],
    activeId: typeof body.activeId === 'string' ? body.activeId : null,
  };
}

function devRead(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function devWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // kota dolu — veri yalnızca bellekte kalır
  }
}

async function readSnapshot(): Promise<{
  sessions: Session[];
  settings: PersistedSettings | null;
  activeId: string | null;
} | null> {
  if (isTauri()) {
    try {
      const snap = await invoke<DbSnapshot>('db_load');
      const settings = snap.settings ? parseSettings(snap.settings) : null;
      let sessions = snap.sessions ?? [];
      let activeId = snap.activeSession ?? null;
      let migrated = false;

      // Tek seferlik: eski localStorage kayıtlarını SQLite'a taşı
      if (sessions.length === 0 && !settings) {
        const legacySessions = parseSessions(devRead(LEGACY_SESSIONS));
        const legacySettings = parseSettings(devRead(LEGACY_SETTINGS));
        if (legacySessions) {
          sessions = legacySessions.sessions;
          activeId = legacySessions.activeId;
          migrated = true;
        }
        if (legacySettings) migrated = true;
        if (migrated) {
          await invoke('db_save_sessions', { sessions, activeId }).catch(() => {});
          if (legacySettings) {
            await invoke('db_save_settings', { settings: JSON.stringify(legacySettings) }).catch(
              () => {},
            );
          }
          try {
            localStorage.removeItem(LEGACY_SESSIONS);
            localStorage.removeItem(LEGACY_SETTINGS);
          } catch {
            // yoksay
          }
          return { sessions, settings: legacySettings, activeId };
        }
      }
      return { sessions, settings, activeId };
    } catch {
      return null;
    }
  }
  // Tarayıcı önizlemesi
  const s = parseSessions(devRead(DEV_SESSIONS) ?? devRead(LEGACY_SESSIONS));
  const st = parseSettings(devRead(DEV_SETTINGS) ?? devRead(LEGACY_SETTINGS));
  return { sessions: s?.sessions ?? [], settings: st, activeId: s?.activeId ?? null };
}

async function writeSessions(data: StoredSessions): Promise<void> {
  if (isTauri()) {
    await invoke('db_save_sessions', { sessions: data.sessions, activeId: data.activeId });
    return;
  }
  devWrite(DEV_SESSIONS, data);
}

async function writeSettings(settings: PersistedSettings): Promise<void> {
  const json = JSON.stringify(settings);
  if (isTauri()) {
    await invoke('db_save_settings', { settings: json });
    return;
  }
  devWrite(DEV_SETTINGS, settings);
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSessions: StoredSessions | null = null;
let pendingSettings: PersistedSettings | null = null;
let hydrated = false;

function flush(): void {
  saveTimer = null;
  const sessions = pendingSessions;
  const settings = pendingSettings;
  pendingSessions = null;
  pendingSettings = null;
  if (sessions) void writeSessions(sessions).catch(() => {});
  if (settings) void writeSettings(settings).catch(() => {});
}

function scheduleSave(): void {
  if (!hydrated) return;
  pendingSessions = {
    sessions: useSessionStore.getState().sessions,
    activeId: useSessionStore.getState().activeId,
  };
  pendingSettings = useSettingsStore.getState().persisted();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DEBOUNCE_MS);
}

/** Bekleyen yazımı hemen diske indirir (uygulama arka plana giderken). */
export function flushPersistence(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    flush();
  }
}

/** Uygulama açılışında depoyu yükler ve değişiklik aboneliklerini kurar. */
export async function initPersistence(): Promise<void> {
  const snap = await readSnapshot();
  if (snap) {
    if (snap.settings) useSettingsStore.getState().hydrate(snap.settings);
    useSessionStore.getState().hydrate(snap.sessions, snap.activeId);
  }
  hydrated = true;
  if (!persistenceBound) {
    persistenceBound = true;
    useSessionStore.subscribe(scheduleSave);
    useSettingsStore.subscribe(scheduleSave);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushPersistence();
      });
    }
  }
}

let persistenceBound = false;

/** Tüm oturumları ve ayarları siler (anahtarlar ayrıca temizlenir). */
export async function clearStoredData(): Promise<void> {
  pendingSessions = null;
  pendingSettings = null;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (isTauri()) {
    try {
      await invoke('db_clear_all');
    } catch {
      // yoksay
    }
  }
  try {
    localStorage.removeItem(DEV_SESSIONS);
    localStorage.removeItem(DEV_SETTINGS);
    localStorage.removeItem(LEGACY_SESSIONS);
    localStorage.removeItem(LEGACY_SETTINGS);
  } catch {
    // yoksay
  }
}

/** Testler için saf yardımcı: depo şeklindeki oturumları normalize eder. */
export function normalizeSessions(raw: unknown): Session[] {
  return parseSessions(raw)?.sessions ?? [];
}

/** Yedekten gelen veriyi tüm mevcut verinin yerine koyar ve hemen diske yazar. */
export async function replaceAllData(data: {
  sessions: Session[];
  settings: PersistedSettings | null;
}): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  pendingSessions = null;
  pendingSettings = null;
  if (data.settings) useSettingsStore.getState().hydrate(data.settings);
  useSessionStore.getState().hydrate(data.sessions, data.sessions[0]?.id ?? null);
  await writeSessions({
    sessions: useSessionStore.getState().sessions,
    activeId: useSessionStore.getState().activeId,
  });
  await writeSettings(useSettingsStore.getState().persisted());
}
