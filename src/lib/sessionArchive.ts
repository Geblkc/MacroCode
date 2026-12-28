/**
 * Faz 11 (P2-13) — arşiv oturumları için **hafif stub** (gövdesiz özet).
 *
 * Sorun: boot'ta `sessions` tablosundaki tüm satırlar (`SELECT id, data`)
 * ayrıştırılıp `useSessionStore.sessions` içinde süreç ömrü boyunca tutuluyordu;
 * arşivlenen her sohbetin mesajları, araç çıktıları ve reasoning blokları
 * heap'te kalıyordu.
 *
 * Çözüm: arşivli (`deletedAt`) oturumlar bellekte yalnız metadata taşır
 * (`bodyUnloaded: true`, `messages: []`, `messageCount`, `preview`). Gövde
 * `sessions` tablosunda durur ve yalnız kullanıcı oturumu geri yüklediğinde
 * (`store/session.ts → restoreSession`) `loadSessionBodyFromDb` ile çekilir.
 *
 * Bu modül **saf**tır (React/store/DB bağımlılığı yoktur) → doğrudan test
 * edilir. `SessionArchiveMeta` hem SQLite `session_summaries` satırının hem
 * stub'ın taşıdığı alanların tek tanımıdır.
 */
import type { AgentMode, Message, Provider, Session } from '../types';
import { scopeOfSession } from './workspaceScope';

/** Arşiv listesindeki önizleme uzunluğu (SessionHistoryPanel ile aynı). */
export const SESSION_PREVIEW_MAX_CHARS = 100;

export interface SessionArchiveMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
  /** Kanonik kapsam (`scopeOfSession`; `''` = genel kova). */
  workspace: string;
  provider: Provider;
  model: string;
  agentMode?: AgentMode;
  messageCount: number;
  preview: string;
}

/** Önizleme: tek satıra indirgenmiş ilk kullanıcı mesajı (≤100 karakter). */
export function normalizeSessionPreview(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, SESSION_PREVIEW_MAX_CHARS);
}

/** Mesaj listesinden önizleme (ilk kullanıcı mesajı; yoksa boş). */
export function previewFromMessages(messages: readonly Message[] | undefined): string {
  if (!messages) return '';
  const first = messages.find((m) => m && m.role === 'user');
  return first ? normalizeSessionPreview(String(first.content ?? '')) : '';
}

/** Oturum gövdesi bellekte yok mu (yalnız özet/stub)? */
export function isSessionStub(session: Pick<Session, 'bodyUnloaded'> | null | undefined): boolean {
  return !!session && session.bodyUnloaded === true;
}

/** Görünen mesaj sayısı: stub'da saklanan değer, tam oturumda `messages.length`. */
export function sessionMessageCountOf(session: Session): number {
  if (isSessionStub(session)) return session.messageCount ?? 0;
  return Array.isArray(session.messages) ? session.messages.length : 0;
}

/** Görünen önizleme: stub'da saklanan alan, tam oturumda ilk kullanıcı mesajı. */
export function sessionPreviewOf(session: Session): string {
  if (isSessionStub(session)) return session.preview ?? '';
  return previewFromMessages(session.messages);
}

/** Oturumdan arşiv özeti çıkarır (stub'da da güvenli — alanları okur). */
export function archiveMetaOf(session: Session): SessionArchiveMeta {
  const deletedAt = typeof session.deletedAt === 'number' ? session.deletedAt : undefined;
  return {
    id: session.id,
    name: session.name ?? '',
    createdAt: session.createdAt ?? 0,
    updatedAt: session.updatedAt ?? 0,
    ...(deletedAt !== undefined ? { deletedAt } : {}),
    workspace: scopeOfSession(session),
    provider: session.provider ?? 'anthropic',
    model: session.model ?? '',
    ...(session.agentMode ? { agentMode: session.agentMode } : {}),
    messageCount: sessionMessageCountOf(session),
    preview: sessionPreviewOf(session),
  };
}

/** Özetten gövdesiz stub oturum üretir. */
export function stubFromArchiveMeta(meta: SessionArchiveMeta): Session {
  const deletedAt = typeof meta.deletedAt === 'number' ? meta.deletedAt : undefined;
  return {
    id: meta.id,
    name: meta.name,
    createdAt: meta.createdAt ?? 0,
    updatedAt: meta.updatedAt ?? 0,
    messages: [],
    provider: meta.provider,
    model: meta.model,
    systemPrompt: '',
    ...(meta.agentMode ? { agentMode: meta.agentMode } : {}),
    ...(meta.workspace ? { workspace: meta.workspace } : {}),
    ...(deletedAt !== undefined ? { deletedAt } : {}),
    bodyUnloaded: true,
    messageCount: meta.messageCount ?? 0,
    preview: meta.preview ?? '',
  };
}

/**
 * Tam oturumu gövdesiz stub'a çevirir (arşivleme / bellekten düşürme).
 * Zaten stub ise aynı referansı döner (gereksiz kopya yok).
 */
export function makeSessionStub(session: Session): Session {
  if (isSessionStub(session)) return session;
  return stubFromArchiveMeta(archiveMetaOf(session));
}

/**
 * DB'den yüklenen tam gövdeye stub'ın güncel metadata'sını uygular.
 *
 * Stub üzerinde yapılan değişiklikler (yeniden adlandırma, kapsama taşıma,
 * model/mode güncellemesi, arşiv durumu) oturum gövdesine yazılmadan
 * yapılabilir (gövde yokken oturum satırına dokunulmaz); geri yüklemede
 * stub'ın alanları gövdeninkini ezer. `messages`/`compaction`/`team` gibi
 * gövde alanları yüklenen oturumdan korunur.
 */
export function applyStubMeta(loaded: Session, stub: Session): Session {
  const { workspace: _w, agentMode: _m, deletedAt: _d, ...base } = loaded;
  return {
    ...base,
    name: stub.name,
    createdAt: stub.createdAt,
    updatedAt: stub.updatedAt,
    provider: stub.provider,
    model: stub.model,
    ...(stub.agentMode ? { agentMode: stub.agentMode } : {}),
    ...(stub.workspace ? { workspace: stub.workspace } : {}),
    ...(typeof stub.deletedAt === 'number' ? { deletedAt: stub.deletedAt } : {}),
  };
}
