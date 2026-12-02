/**
 * Faz 4 — Oturum çıktıları (Artifacts) türetmesi.
 *
 * Prototipin sağ dock "Artifacts" paneli **gerçek** veriden beslenir: plan
 * adımları (`deriveTodoState`), değişen dosyalar (`collectChangedFiles`),
 * `create_snapshot` çıktıları, mesaj ekleri ve komut çıktıları. Hiçbir kart
 * uydurulmaz; kaynak yoksa ilgili bölüm çizilmez.
 *
 * Saf modül: React/store bağımlılığı yoktur (birim test edilebilir).
 */
import type { Message, Session } from '../types';
import type { ChangedFile, SessionInsights } from './sessionInsights';
import type { TodoItem } from './engine/tools/todo';
import { parseSnapshotRef } from './turns';

/** Oturumdaki bir snapshot (araç çıktısından ayrıştırılır). */
export interface ArtifactSnapshot {
  id: string;
  label: string;
  /** Oluşturulma zamanı (araç sonucu mesajının zaman damgası). */
  ts: number;
}

/** Mesaja eklenmiş görsel (data URL). */
export interface ArtifactImage {
  src: string;
  ts: number;
}

/** Salt-okunur komut çıktısı (Terminal sekmesi). */
export interface ArtifactCommand {
  id: string;
  name: string;
  output: string;
  ts: number;
  isError: boolean;
}

export interface SessionArtifacts {
  /** Panel başlığı — oturum adı. */
  title: string;
  tasks: TodoItem[];
  done: number;
  total: number;
  files: ChangedFile[];
  snapshots: ArtifactSnapshot[];
  images: ArtifactImage[];
  commands: ArtifactCommand[];
  /** Yama öneren/uygulayan araç çağrısı sayısı. */
  patches: number;
  updatedAt: number;
}

const EMPTY: SessionArtifacts = {
  title: '',
  tasks: [],
  done: 0,
  total: 0,
  files: [],
  snapshots: [],
  images: [],
  commands: [],
  patches: 0,
  updatedAt: 0,
};

/** Komut çalıştıran araçlar (salt-okunur terminal özeti için). */
const COMMAND_TOOLS = new Set(['exec', 'exec_readonly']);

/** `create_snapshot` sonuçları → snapshot listesi (en yeni önce). */
export function collectSnapshots(messages: readonly Message[]): ArtifactSnapshot[] {
  const out: ArtifactSnapshot[] = [];
  for (const m of messages) {
    if (m.role !== 'system' || m.toolName !== 'create_snapshot') continue;
    const ref = parseSnapshotRef(m.content, m.timestamp);
    if (!ref) continue;
    out.push({ id: ref.id, label: ref.label, ts: m.timestamp });
  }
  return out.reverse();
}

/** Komut sonuçları → salt-okunur terminal satırları (en yeni önce, en fazla 20). */
export function collectCommands(messages: readonly Message[], max = 20): ArtifactCommand[] {
  const out: ArtifactCommand[] = [];
  for (const m of messages) {
    if (m.role !== 'system' || !m.toolName || !COMMAND_TOOLS.has(m.toolName)) continue;
    out.push({
      id: m.toolCallId ?? m.id,
      name: m.toolName,
      output: m.content,
      ts: m.timestamp,
      isError: m.isError === true,
    });
  }
  return out.slice(-max).reverse();
}

/** Mesaj ekleri (data URL görseller). */
export function collectImages(messages: readonly Message[]): ArtifactImage[] {
  const out: ArtifactImage[] = [];
  for (const m of messages) {
    for (const src of m.images ?? []) out.push({ src, ts: m.timestamp });
  }
  return out;
}

/** Yama araç çağrısı sayısı (`propose_patch` + `edit_file`). */
export function countPatches(messages: readonly Message[]): number {
  let n = 0;
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    for (const call of m.toolCalls ?? []) {
      if (call.name === 'propose_patch' || call.name === 'edit_file') n++;
    }
  }
  return n;
}

/**
 * Oturum çıktılarının tek giriş noktası.
 *
 * Görev listesi ve dosya listesi `useSessionInsights` ile **aynı** kaynaktan
 * gelir (TaskPanel/Bağlam paneliyle tutarlı). Oturum yoksa boş model döner.
 */
export function buildSessionArtifacts(
  session: Session | null,
  insights: SessionInsights,
): SessionArtifacts {
  if (!session) return EMPTY;
  return {
    title: session.name,
    tasks: insights.tasks.items,
    done: insights.tasks.done,
    total: insights.tasks.total,
    files: insights.files,
    snapshots: collectSnapshots(session.messages),
    images: collectImages(session.messages),
    commands: collectCommands(session.messages),
    patches: countPatches(session.messages),
    updatedAt: session.updatedAt,
  };
}

/** İlerleme yüzdesi (0–100, tam sayı). Görev yoksa 0. */
export function artifactProgress(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}
