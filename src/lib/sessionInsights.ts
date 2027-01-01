/**
 * Oturum içgörüleri — Bağlam paneli için saf türetmeler.
 *
 * React/store bağımlılığı yoktur: mesaj listesi + fiyat çözümleyici alır,
 * UI'ın göstereceği model kırılımını, değişen dosyaları ve görevleri üretir.
 */
import type { Message, ModelPrice } from '../types';
import { costForTokens, sumTokens } from './pricing';
import type { TokenBreakdown } from './pricing';
import { deriveTodoState } from './engine/tools/todo';
import type { TodoItem } from './engine/tools/todo';
import { toolTarget } from './engine/toolPreview';
import { isPatchTool, toolDiffPreview } from './turns';

/** Dosya değiştiren araçlar (Bağlam paneli listesi). */
export const WRITE_TOOL_NAMES = ['write_file', 'edit_file', 'propose_patch'] as const;

export type WriteToolName = (typeof WRITE_TOOL_NAMES)[number];

export function isWriteTool(name: string): name is WriteToolName {
  return (WRITE_TOOL_NAMES as readonly string[]).includes(name);
}

/** Canlı izleme şeritleri. */
export type ToolLane = 'read' | 'write' | 'exec';

/** Araç olayının son durumu (system sonucu gelene kadar `pending`). */
export type ToolEventStatus = 'pending' | 'ok' | 'err' | 'proposed';

/** Bağlam paneli canlı akışındaki tek araç olayı. */
export interface AgentToolEvent {
  id: string;
  tool: string;
  lane: ToolLane;
  /** Kullanıcıya gösterilen hedef (yol, komut, desen). */
  target: string;
  /** Dosya adı; komutta komut metni. */
  name: string;
  /** Klasör; komutta boş. */
  dir: string;
  status: ToolEventStatus;
  /** Çağrı zamanı (epoch ms). */
  ts: number;
  /** Sonuç geldiyse gerçek süre. */
  ms?: number;
  /** Ait olduğu tur (kullanıcı mesajı id'si); `buildTurnSummaries` doldurur. */
  turnId: string;
}

/** Tek bir kullanıcı turunun araç özeti. */
export interface TurnSummary {
  id: string;
  startedAt: number;
  read: number;
  write: number;
  exec: number;
  events: number;
  firstTs?: number;
  lastTs?: number;
  ms?: number;
}

/** İzlenen araçlar ve şeritleri. Diğer araçlar feed'e girmez. */
export const TOOL_LANES: Record<string, ToolLane> = {
  read_file: 'read',
  grep: 'read',
  glob: 'read',
  list_dir: 'read',
  write_file: 'write',
  edit_file: 'write',
  propose_patch: 'write',
  exec: 'exec',
  exec_readonly: 'exec',
};

function laneOf(name: string): ToolLane | null {
  return TOOL_LANES[name] ?? null;
}

/**
 * Hedef metnini satırda gösterilecek dosya adı + klasör olarak ayırır.
 * `grep`/`glob` hedefi `desen · kapsam` biçimindedir; komutta hedef bütündür.
 */
export function describeTarget(
  tool: string,
  lane: ToolLane,
  target: string,
): { name: string; dir: string } {
  if (lane === 'exec') return { name: target, dir: '' };
  if (tool === 'grep' || tool === 'glob') {
    const [pattern, scope] = target.split(' · ');
    return { name: pattern || target, dir: scope ?? '' };
  }
  const cleaned = target.replace(/^\.\//, '');
  const slash = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  if (slash < 0) return { name: cleaned || target, dir: '' };
  return { name: cleaned.slice(slash + 1) || cleaned, dir: cleaned.slice(0, slash) };
}

/**
 * Mesaj geçmişindeki izlenen araç çağrılarını kronolojik olay listesine çevirir.
 *
 * Durum, `toolCallId` ile eşleşen system (tool sonucu) mesajından gelir.
 * `propose_patch` uygulanmadığı için sonuç gelse de "öneri" kalır.
 */
export function collectToolEvents(messages: Message[]): AgentToolEvent[] {
  const events: AgentToolEvent[] = [];
  const byId = new Map<string, AgentToolEvent>();

  for (const m of messages) {
    if (m.role === 'assistant' && m.toolCalls) {
      for (const call of m.toolCalls) {
        const tool = String(call.name);
        const lane = laneOf(tool);
        if (!lane) continue;
        const target = toolTarget(tool, call.args);
        const { name, dir } = describeTarget(tool, lane, target);
        const event: AgentToolEvent = {
          id: String(call.id),
          tool,
          lane,
          target,
          name,
          dir,
          status: tool === 'propose_patch' ? 'proposed' : 'pending',
          ts: call.ts ?? m.timestamp,
          turnId: '',
        };
        events.push(event);
        byId.set(event.id, event);
      }
      continue;
    }

    if (m.role === 'system' && m.toolCallId) {
      const event = byId.get(String(m.toolCallId));
      if (!event) continue;
      if (event.tool === 'propose_patch') {
        event.status = m.isError ? 'err' : 'proposed';
      } else {
        event.status = m.isError ? 'err' : 'ok';
      }
      if (m.timestamp >= event.ts) event.ms = m.timestamp - event.ts;
    }
  }

  return events;
}

function summarizeTurn(id: string, startedAt: number, events: AgentToolEvent[]): TurnSummary {
  const summary: TurnSummary = {
    id,
    startedAt,
    read: 0,
    write: 0,
    exec: 0,
    events: events.length,
  };
  for (const event of events) summary[event.lane] += 1;
  if (events.length > 0) {
    summary.firstTs = events[0].ts;
    summary.lastTs = events[events.length - 1].ts;
    summary.ms = Math.max(0, summary.lastTs - summary.firstTs);
  }
  return summary;
}

/**
 * Olayları kullanıcı turlarına böler. Son tur canlı olandır; panel yalnız onu
 * gösterir, öncekiler özet satırı olarak listelenir.
 */
export function buildTurnSummaries(
  messages: Message[],
  events: AgentToolEvent[],
): { turns: TurnSummary[]; currentTurn: TurnSummary | null } {
  const starts = messages
    .filter((m) => m.role === 'user')
    .map((m) => ({ id: m.id, ts: m.timestamp }));

  if (starts.length === 0) {
    if (events.length === 0) return { turns: [], currentTurn: null };
    const turn = summarizeTurn('session', events[0].ts, events);
    for (const event of events) event.turnId = turn.id;
    return { turns: [turn], currentTurn: turn };
  }

  const buckets = starts.map((start) => ({ ...start, events: [] as AgentToolEvent[] }));
  let index = 0;
  for (const event of events) {
    while (index + 1 < starts.length && starts[index + 1].ts <= event.ts) index += 1;
    buckets[index].events.push(event);
  }

  const turns = buckets.map((bucket) => {
    for (const event of bucket.events) event.turnId = bucket.id;
    return summarizeTurn(bucket.id, bucket.ts, bucket.events);
  });

  return { turns, currentTurn: turns[turns.length - 1] ?? null };
}

/** Değişen dosyanın son işlem durumu. */
export type ChangedFileStatus = 'ok' | 'err' | 'pending' | 'proposed';

export interface ChangedFile {
  /** Agent'ın kullandığı yol (genelde workspace'e göreli). */
  path: string;
  /** Son işlemi yapan araç. */
  tool: WriteToolName;
  status: ChangedFileStatus;
  /** Son işlem zamanı (epoch ms). */
  ts: number;
  /** Aynı dosyaya yapılan yazma/düzenleme sayısı. */
  count: number;
}

export interface ModelUsageRow {
  model: string;
  provider: string;
  /** Token taşıyan assistant mesajı sayısı. */
  requests: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  /** Tüm token kalemleri toplamı. */
  total: number;
  /** Fiyat biliniyorsa hesaplanan USD maliyet. */
  cost: number;
  /** Bu model için fiyat bulundu mu? */
  priced: boolean;
  price?: ModelPrice;
}

export interface SessionInsightsTotals {
  cost: number;
  /** Tüm modellerin token kırılımı. */
  tokens: TokenBreakdown;
  /** Token taşıyan mesaj sayısı. */
  messagesWithUsage: number;
  /** Fiyatı bilinmeyen model sayısı (maliyet "kısmi" olur). */
  unpricedModels: number;
}

export interface SessionTasks {
  items: TodoItem[];
  done: number;
  total: number;
}

/**
 * Oturumdaki dosya değişikliği toplamı — composer alt satırındaki özet.
 *
 * `add`/`del` yalnız **gerçek** patch önizlemelerinden (`propose_patch` /
 * `edit_file` sonuç çıktısı) toplanır; ayrıştırılamayan çıktı sayılmaz.
 */
export interface SessionDiffTotals {
  add: number;
  del: number;
  /** Diff üreten dosya sayısı (yalnız önizlemesi okunabilen yollar). */
  files: number;
}

export interface SessionInsights {
  models: ModelUsageRow[];
  totals: SessionInsightsTotals;
  files: ChangedFile[];
  /** Oturum genelinde toplam eklenen/silinen satır (`composer` özeti). */
  diff: SessionDiffTotals;
  tasks: SessionTasks;
  /** Kronolojik araç olayları (okuma/yazma/komut). */
  toolEvents: AgentToolEvent[];
  /** Kullanıcı turları ve araç sayaçları. */
  turns: TurnSummary[];
  /** Son (canlı) tur; olay yoksa `null`. */
  currentTurn: TurnSummary | null;
}

export type PriceResolver = (modelId: string) => ModelPrice | undefined;

/**
 * Mesajlardaki token alanlarını modele göre toplar.
 *
 * Agent turlarında `Message.tokens` tur boyunca kümülatiftir; oturum toplamı
 * için assistant mesajlarının son değerleri toplanır (Durum çubuğuyla aynı
 * davranış). `lastRequest` burada kullanılmaz — o bağlam göstergesine aittir.
 */
export function collectModelUsage(
  messages: Message[],
  fallbackModel: string,
  priceOf: PriceResolver,
): { rows: ModelUsageRow[]; totals: SessionInsightsTotals } {
  const byModel = new Map<string, ModelUsageRow>();
  let cost = 0;
  let messagesWithUsage = 0;
  const totals: SessionInsightsTotals = {
    cost: 0,
    tokens: {
      input: 0,
      output: 0,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
    },
    messagesWithUsage: 0,
    unpricedModels: 0,
  };

  for (const m of messages) {
    const tok = m.tokens;
    if (!tok) continue;
    const hasTokens =
      (tok.input ?? 0) > 0 ||
      (tok.output ?? 0) > 0 ||
      (tok.reasoning ?? 0) > 0 ||
      (tok.cacheRead ?? 0) > 0 ||
      (tok.cacheWrite ?? 0) > 0;
    if (!hasTokens) continue;

    const model = m.model || fallbackModel || 'unknown';
    const provider = m.provider ?? '';
    const price = priceOf(model);
    const row =
      byModel.get(model) ??
      ({
        model,
        provider,
        requests: 0,
        input: 0,
        output: 0,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
        cost: 0,
        priced: Boolean(price),
        ...(price ? { price } : {}),
      } satisfies ModelUsageRow);

    const parts = sumTokens(tok);
    row.requests += 1;
    row.input += parts.input;
    row.output += parts.output;
    row.reasoning += parts.reasoning;
    row.cacheRead += parts.cacheRead;
    row.cacheWrite += parts.cacheWrite;
    row.total += parts.total;
    if (price) {
      row.priced = true;
      row.price = price;
      row.cost += costForTokens(tok, price);
    }
    byModel.set(model, row);

    totals.tokens.input += parts.input;
    totals.tokens.output += parts.output;
    totals.tokens.reasoning += parts.reasoning;
    totals.tokens.cacheRead += parts.cacheRead;
    totals.tokens.cacheWrite += parts.cacheWrite;
    totals.tokens.total += parts.total;
    messagesWithUsage += 1;
  }

  const rows = [...byModel.values()].sort((a, b) => b.total - a.total);
  for (const row of rows) {
    cost += row.cost;
    if (!row.priced) totals.unpricedModels += 1;
  }
  totals.cost = cost;
  totals.messagesWithUsage = messagesWithUsage;
  return { rows, totals };
}

/**
 * Agent'ın dosya değiştiren araç çağrılarını kronolojik olarak tarar.
 *
 * Durum, `toolCallId` ile eşleşen system (tool sonucu) mesajındaki
 * `isError` alanından gelir. `propose_patch` uygulanmadığı için sonuç gelse
 * bile "öneri" olarak kalır (yalnız hata durumunda `err`).
 */
export function collectChangedFiles(messages: Message[]): ChangedFile[] {
  const byPath = new Map<string, ChangedFile>();
  const callPath = new Map<string, string>();

  for (const m of messages) {
    if (m.role === 'assistant' && m.toolCalls) {
      for (const call of m.toolCalls) {
        const name = String(call.name);
        if (!isWriteTool(name)) continue;
        const raw = call.args?.path;
        const path = typeof raw === 'string' ? raw.trim() : '';
        if (!path) continue;
        callPath.set(String(call.id), path);
        const prev = byPath.get(path);
        byPath.set(path, {
          path,
          tool: name,
          status: name === 'propose_patch' ? 'proposed' : 'pending',
          ts: call.ts ?? m.timestamp,
          count: (prev?.count ?? 0) + 1,
        });
      }
      continue;
    }

    if (m.role === 'system' && m.toolCallId) {
      const path = callPath.get(String(m.toolCallId));
      if (!path) continue;
      const entry = byPath.get(path);
      if (!entry) continue;
      if (entry.tool === 'propose_patch') {
        entry.status = m.isError ? 'err' : 'proposed';
      } else {
        entry.status = m.isError ? 'err' : 'ok';
      }
    }
  }

  return [...byPath.values()].sort((a, b) => b.ts - a.ts);
}

/**
 * Oturumdaki toplam dosya değişikliği (eklenen/silinen satır).
 *
 * Kaynak: `propose_patch` / `edit_file` **sonuç** mesajlarının çıktısı — aynı
 * önizleme ayrıştırıcısı (`turns.toolDiffPreview`) kullanılır, böylece satır
 * başındaki `+N −M` ile buradaki toplam birebir tutarlıdır. Ayrıştırılamayan
 * çıktı (örn. onay bekleyen ama önizlemesi gelmemiş çağrı) sayılmaz.
 */
export function collectDiffTotals(messages: Message[]): SessionDiffTotals {
  const paths = new Set<string>();
  let add = 0;
  let del = 0;
  for (const m of messages) {
    if (m.role !== 'system' || !m.toolCallId) continue;
    const name = m.toolName;
    if (!isPatchTool(name)) continue;
    // Önbellek anahtarı mesajın kendisi (kalıcı nesne) — içerik önbelleği de var.
    const preview = toolDiffPreview({ name, output: m.content }, m);
    if (!preview) continue;
    add += preview.add;
    del += preview.del;
    paths.add(preview.path);
  }
  return { add, del, files: paths.size };
}

/** Konuşma geçmişinden görev listesi + ilerleme. */
export function collectTasks(messages: Message[]): SessionTasks {
  const state = deriveTodoState(messages);
  const done = state.items.filter((it) => it.done).length;
  return { items: state.items, done, total: state.items.length };
}

/** Bağlam panelinin tek giriş noktası. */
export function buildSessionInsights(
  messages: Message[],
  fallbackModel: string,
  priceOf: PriceResolver,
): SessionInsights {
  const { rows, totals } = collectModelUsage(messages, fallbackModel, priceOf);
  const toolEvents = collectToolEvents(messages);
  const { turns, currentTurn } = buildTurnSummaries(messages, toolEvents);
  return {
    models: rows,
    totals,
    files: collectChangedFiles(messages),
    diff: collectDiffTotals(messages),
    tasks: collectTasks(messages),
    toolEvents,
    turns,
    currentTurn,
  };
}
