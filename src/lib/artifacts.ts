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
import { toolTarget } from './engine/toolPreview';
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
  /** Çalıştıran araç (`exec` / `exec_readonly`). */
  name: string;
  /**
   * Kullanıcının gördüğü **gerçek komut satırı** (`npm test -- foo`).
   *
   * Prototip `.exec-cmd` komut metnini gösterir. Eski hâlde yalnızca araç adı
   * (`exec`) yazılıyordu — kullanıcıya hiçbir şey anlatmıyordu. Metin, çağrı
   * argümanlarından `toolTarget` ile üretilir; çağrı kaydı yoksa boş kalır.
   */
  command: string;
  output: string;
  ts: number;
  isError: boolean;
  /** Çağrıdan sonuca kadar geçen gerçek süre (ms); bilinmiyorsa `undefined`. */
  ms?: number;
  /** Süreç çıkış kodu — çıktıdan ayrıştırılır; bilinmiyorsa `undefined`. */
  exitCode?: number;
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

/**
 * Süreç çıkış kodunu araç çıktısından ayrıştırır.
 *
 * `formatExecOut` (shell.ts) çıktıyı `[exit N]` satırıyla başlatır; canlı
 * akış/artefakt modunda bu satır gövdenin içinde de geçebilir. **Yalnızca**
 * gerçekten yazılmış bir kod döner — uydurma yok.
 *
 * `exec_readonly` salt-okunur akışında çıkış kodu satırı bulunmayabilir; bu
 * durumda `undefined` döner ve UI "—" gösterir.
 */
export function parseExitCode(output: string): number | undefined {
  const m = /(?:^|\n)\[exit (\d+)\]/.exec(output);
  if (!m) return undefined;
  const code = Number(m[1]);
  return Number.isFinite(code) ? code : undefined;
}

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

/**
 * Komut sonuçları → salt-okunur terminal satırları (en yeni önce, en fazla 20).
 *
 * Her satır **gerçek** çağrıdan beslenir: komut metni `toolTarget` ile çağrı
 * argümanlarından, süre çağrı/sonuç zaman damgası farkından, çıkış kodu araç
 * çıktısındaki `[exit N]` satırından gelir. Çağrı eşleşmezse (eski kayıt)
 * komut metni boş kalır — uydurulmaz.
 */
export function collectCommands(messages: readonly Message[], max = 20): ArtifactCommand[] {
  // Önce çağrıları topla: sonuç mesajı yalnız `toolCallId` taşır.
  const calls = new Map<string, { command: string; ts: number }>();
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.toolCalls) continue;
    for (const call of m.toolCalls) {
      const name = String(call.name);
      if (!COMMAND_TOOLS.has(name)) continue;
      calls.set(String(call.id), {
        command: toolTarget(name, call.args),
        ts: call.ts ?? m.timestamp,
      });
    }
  }

  const out: ArtifactCommand[] = [];
  for (const m of messages) {
    if (m.role !== 'system' || !m.toolName || !COMMAND_TOOLS.has(m.toolName)) continue;
    const call = m.toolCallId ? calls.get(String(m.toolCallId)) : undefined;
    const started = call?.ts ?? m.timestamp;
    const ms = m.timestamp > started ? m.timestamp - started : undefined;
    const exitCode = parseExitCode(m.content);
    out.push({
      id: m.toolCallId ?? m.id,
      name: m.toolName,
      command: call?.command ?? '',
      output: m.content,
      ts: m.timestamp,
      isError: m.isError === true,
      ...(ms !== undefined ? { ms } : {}),
      ...(exitCode !== undefined ? { exitCode } : {}),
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

/**
 * Sıradaki (henüz tamamlanmamış ilk) görev — prototip `.progress-main span`
 * alt satırı "adım 3 · açıklama" gösterir.
 *
 * Hepsi tamamlandıysa veya liste boşsa `null` döner; UI o durumda alt satırı
 * çizmez (uydurma "tamamlandı" metni yazmaz).
 */
export function nextTask(tasks: readonly TodoItem[]): TodoItem | null {
  return tasks.find((task) => !task.done) ?? null;
}

/**
 * Değişen dosya için tek harfli durum işareti (prototip `.fstate`).
 *
 * Prototip bu harfleri git durumundan (M/A/D) alır; bağlam paneli ise git
 * değil **aracı** bilir. Bu yüzden harf uydurulmaz, dosyaya son dokunan aracın
 * baş harfidir:
 *   - `edit_file` → `M` (değiştirildi)
 *   - `write_file` → `W` (yazıldı)
 *   - `propose_patch` → `P` (yama önerisi)
 *
 * Tam açıklama `title` ile verilir (`artifacts.fileTool.*`).
 */
export function fileStateLetter(tool: ChangedFile['tool']): string {
  if (tool === 'edit_file') return 'M';
  if (tool === 'write_file') return 'W';
  return 'P';
}
