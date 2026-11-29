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

/** Dosya değiştiren araçlar (Bağlam paneli listesi). */
export const WRITE_TOOL_NAMES = ['write_file', 'edit_file', 'propose_patch'] as const;

export type WriteToolName = (typeof WRITE_TOOL_NAMES)[number];

export function isWriteTool(name: string): name is WriteToolName {
  return (WRITE_TOOL_NAMES as readonly string[]).includes(name);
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

export interface SessionInsights {
  models: ModelUsageRow[];
  totals: SessionInsightsTotals;
  files: ChangedFile[];
  tasks: SessionTasks;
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
  return {
    models: rows,
    totals,
    files: collectChangedFiles(messages),
    tasks: collectTasks(messages),
  };
}
