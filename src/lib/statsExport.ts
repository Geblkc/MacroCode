import type { UsageEvent } from '../types';
import { dayKey } from './stats';

/** CSV başlık sütunları — dışa aktarma sözleşmesi (testle sabit). */
export const USAGE_CSV_COLUMNS = [
  'timestamp_ms',
  'day',
  'session_id',
  'provider',
  'model',
  'agent',
  'project',
  'input_tokens',
  'output_tokens',
  'reasoning_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'status',
  'latency_ms',
  'ttft_ms',
  'cost_usd',
  'estimated',
  'tool',
  'tool_ms',
] as const;

export type UsageExportFormat = 'csv' | 'json';

/** RFC 4180 uyumlu hücre: virgül/tırnak/satır sonu varsa çift tırnakla sar. */
function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Filtrelenmiş kullanım olaylarını CSV'ye çevirir (başlık + satırlar). */
export function usageEventsToCsv(events: UsageEvent[]): string {
  const header = USAGE_CSV_COLUMNS.join(',');
  const lines = events.map((e) =>
    [
      e.ts,
      dayKey(e.ts),
      e.sessionId,
      e.provider,
      e.model,
      e.agentId ?? 'lead',
      e.project ?? '',
      e.inputTokens,
      e.outputTokens,
      e.reasoningTokens,
      e.cacheReadTokens,
      e.cacheWriteTokens,
      e.status,
      e.latencyMs,
      e.ttftMs,
      e.costUsd,
      e.estimated,
      e.toolName ?? '',
      e.toolMs,
    ]
      .map(csvCell)
      .join(','),
  );
  return [header, ...lines].join('\r\n');
}

/** Filtrelenmiş olayların okunaklı JSON dökümü. */
export function usageEventsToJson(events: UsageEvent[]): string {
  return JSON.stringify(events, null, 2);
}

/** İndirilecek dosya adı: `macrocode-stats-YYYY-MM-DD.csv` (yerel gün). */
export function usageExportFilename(format: UsageExportFormat, now = Date.now()): string {
  return `macrocode-stats-${dayKey(now)}.${format}`;
}
