import { describe, expect, it } from 'vitest';
import type { UsageEvent } from '../types';
import {
  USAGE_CSV_COLUMNS,
  usageEventsToCsv,
  usageEventsToJson,
  usageExportFilename,
} from './statsExport';

const ev = (over: Partial<UsageEvent> = {}): UsageEvent => ({
  id: 'e1',
  ts: new Date(2026, 11, 30, 10, 0, 0).getTime(),
  sessionId: 's1',
  provider: 'openai',
  model: 'gpt-5',
  inputTokens: 1000,
  outputTokens: 500,
  reasoningTokens: 20,
  cacheReadTokens: 100,
  cacheWriteTokens: 50,
  latencyMs: 900,
  ttftMs: 200,
  status: 'ok',
  costUsd: 0.0125,
  estimated: 0,
  toolMs: 0,
  ...over,
});

describe('statsExport — CSV', () => {
  it('başlık tüm sütunları içerir', () => {
    const lines = usageEventsToCsv([]).split('\r\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(USAGE_CSV_COLUMNS.join(','));
  });

  it('bir olayı sütun sırasına göre yazar', () => {
    const csv = usageEventsToCsv([ev()]);
    const [header, row] = csv.split('\r\n');
    const cells = row.split(',');
    const col = (name: string) => cells[header.split(',').indexOf(name)];
    expect(col('day')).toBe('2026-12-30');
    expect(col('session_id')).toBe('s1');
    expect(col('agent')).toBe('lead');
    expect(col('input_tokens')).toBe('1000');
    expect(col('reasoning_tokens')).toBe('20');
    expect(col('cache_read_tokens')).toBe('100');
    expect(col('cache_write_tokens')).toBe('50');
    expect(col('cost_usd')).toBe('0.0125');
    expect(col('tool')).toBe('');
  });

  it('virgül, tırnak ve satır sonlarını kaçışlar', () => {
    const csv = usageEventsToCsv([ev({ toolName: 'run,"x"\nnext', project: 'a,b' })]);
    const row = csv.split('\r\n')[1];
    expect(row).toContain('"a,b"');
    expect(row).toContain('"run,""x""\nnext"');
  });

  it('agentId varsa yazılır, toolName varsa sütuna girer', () => {
    const csv = usageEventsToCsv([ev({ agentId: 'reviewer', toolName: 'shell', toolMs: 120 })]);
    const [header, row] = csv.split('\r\n');
    const cells = row.split(',');
    const col = (name: string) => cells[header.split(',').indexOf(name)];
    expect(col('agent')).toBe('reviewer');
    expect(col('tool')).toBe('shell');
    expect(col('tool_ms')).toBe('120');
  });
});

describe('statsExport — JSON ve dosya adı', () => {
  it('JSON aynı olayları korur', () => {
    const events = [ev(), ev({ id: 'e2', status: 'error' })];
    expect(JSON.parse(usageEventsToJson(events))).toEqual(events);
  });

  it('dosya adı yerel gün damgası taşır', () => {
    const now = new Date(2026, 11, 30, 23, 30).getTime();
    expect(usageExportFilename('csv', now)).toBe('macrocode-stats-2026-12-30.csv');
    expect(usageExportFilename('json', now)).toBe('macrocode-stats-2026-12-30.json');
  });
});
