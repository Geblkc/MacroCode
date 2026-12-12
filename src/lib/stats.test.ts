import { describe, expect, it } from 'vitest';
import type { UsageEvent } from '../types';
import {
  aggregateByAgent,
  aggregateByDay,
  aggregateByModel,
  aggregateByProvider,
  collectOptions,
  computeMetrics,
  dayKey,
  filterUsageEvents,
  formatDayLabel,
  startOfLocalDay,
} from './stats';

const ev = (over: Partial<UsageEvent> = {}): UsageEvent => ({
  id: Math.random().toString(36).slice(2),
  ts: new Date(2026, 10, 7, 10, 0, 0).getTime(),
  sessionId: 's1',
  provider: 'openai',
  model: 'm1',
  inputTokens: 1000,
  outputTokens: 500,
  reasoningTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  latencyMs: 0,
  ttftMs: 0,
  status: 'ok',
  costUsd: 0.01,
  estimated: 0,
  toolMs: 0,
  ...over,
});

describe('stats — toplamlar', () => {
  it('computeMetrics toplam ve kırılımları hesaplar', () => {
    const events = [
      ev({ sessionId: 's1', model: 'm1', costUsd: 0.01 }),
      ev({ sessionId: 's1', model: 'm1', costUsd: 0.02, cacheReadTokens: 200 }),
      ev({ sessionId: 's2', model: 'm2', costUsd: 0.03, provider: 'anthropic' }),
    ];
    const m = computeMetrics(events);
    expect(m.totalCost).toBeCloseTo(0.06, 8);
    expect(m.totalTokens).toBe(3 * 1500);
    expect(m.totalSessions).toBe(2);
    expect(m.totalRequests).toBe(3);
    expect(m.cacheSavings).toBe(200);
    expect(m.avgCostPerSession).toBeCloseTo(0.03, 8);

    // Kırılımlar dizi (eski Record şeması değil) ve istek sayısına göre azalan.
    expect(m.byModel).toHaveLength(2);
    expect(m.byModel[0]).toMatchObject({ model: 'm1', requests: 2, sessions: 1 });
    expect(m.byModel[1]).toMatchObject({ model: 'm2', provider: 'anthropic' });
    expect(m.byProvider).toHaveLength(2);
    expect(m.byProvider[0]).toMatchObject({ provider: 'openai', requests: 2 });
    expect(m.byDay).toHaveLength(1);
  });

  it('boş olay listesinde sıfır ve boş diziler döner', () => {
    const m = computeMetrics([]);
    expect(m).toMatchObject({
      totalCost: 0,
      totalTokens: 0,
      totalSessions: 0,
      totalRequests: 0,
      cacheSavings: 0,
      avgCostPerSession: 0,
    });
    expect(m.byDay).toEqual([]);
    expect(m.byModel).toEqual([]);
    expect(m.byProvider).toEqual([]);
  });

  it('token kırılımı girdi/çıktı ayrımını korur', () => {
    const rows = aggregateByModel([ev({ inputTokens: 10, outputTokens: 5 })]);
    expect(rows[0]).toMatchObject({ tokens: 15, inputTokens: 10, outputTokens: 5 });
  });
});

describe('stats — gün bazlı toplama', () => {
  it('aynı yerel gündeki olayları tek satırda birleştirir', () => {
    const day = new Date(2026, 10, 7);
    const events = [
      ev({ ts: new Date(2026, 10, 7, 0, 5).getTime() }),
      ev({ ts: new Date(2026, 10, 7, 23, 55).getTime() }),
      ev({ ts: new Date(2026, 10, 8, 0, 1).getTime() }),
    ];
    const series = aggregateByDay(events);
    expect(series).toHaveLength(2);
    expect(series[0].day).toBe('2026-11-07');
    expect(series[0].requests).toBe(2);
    expect(series[1].requests).toBe(1);
    expect(series[0].timestamp).toBe(startOfLocalDay(day.getTime()));
  });

  it('gün anahtarı yerel saatten üretilir (UTC kayması yok)', () => {
    // 00:30 yerel — `toISOString()` UTC'de önceki güne düşerdi.
    const local = new Date(2026, 0, 1, 0, 30);
    expect(dayKey(local.getTime())).toBe('2026-01-01');
  });

  it('satırlar tarihe göre artan sırada', () => {
    const series = aggregateByDay([
      ev({ ts: new Date(2026, 10, 9, 12).getTime() }),
      ev({ ts: new Date(2026, 10, 7, 12).getTime() }),
    ]);
    expect(series.map((r) => r.day)).toEqual(['2026-11-07', '2026-11-09']);
  });
});

describe('stats — sağlayıcı kırılımı', () => {
  it('sağlayıcıya göre gruplar', () => {
    const rows = aggregateByProvider([
      ev({ provider: 'openai' }),
      ev({ provider: 'openai' }),
      ev({ provider: 'gemini' }),
    ]);
    expect(rows[0]).toMatchObject({ provider: 'openai', requests: 2 });
    expect(rows[1]).toMatchObject({ provider: 'gemini', requests: 1 });
  });

  it('eksik sağlayıcı "unknown" olarak toplanır', () => {
    const rows = aggregateByProvider([ev({ provider: '' })]);
    expect(rows[0].provider).toBe('unknown');
  });
});

describe('stats — filtre', () => {
  const now = Date.now();
  const day = 86_400_000;
  const events = [
    ev({ ts: now - 1 * day, provider: 'openai', model: 'm1' }),
    ev({ ts: now - 40 * day, provider: 'openai', model: 'm1' }),
    ev({ ts: now - 1 * day, provider: 'gemini', model: 'm2' }),
  ];

  it('gün penceresi bugünü de kapsar', () => {
    expect(filterUsageEvents(events, { days: 7 })).toHaveLength(2);
  });

  it('sağlayıcı ve model filtreleri birlikte uygulanır', () => {
    expect(filterUsageEvents(events, { days: 7, provider: 'openai' })).toHaveLength(1);
    expect(filterUsageEvents(events, { days: 7, model: 'm2' })).toHaveLength(1);
    expect(filterUsageEvents(events, { days: 7, provider: 'openai', model: 'm2' })).toHaveLength(0);
  });

  it('filtre yoksa tüm olaylar döner', () => {
    expect(filterUsageEvents(events)).toHaveLength(3);
  });

  it('collectOptions tekilleştirip sıralar', () => {
    expect(collectOptions(events)).toEqual({
      providers: ['gemini', 'openai'],
      models: ['m1', 'm2'],
    });
  });
});

describe('stats — gün etiketi', () => {
  it('bu yıl için yıl göstermez', () => {
    const ts = new Date(2026, 10, 7).getTime();
    const label = formatDayLabel(ts, 'en-US', new Date(2026, 11, 1).getTime());
    expect(label).not.toContain('2026');
    expect(label).toContain('7');
  });

  it('geçmiş yıl için yıl gösterir', () => {
    const ts = new Date(2024, 10, 7).getTime();
    const label = formatDayLabel(ts, 'en-US', new Date(2026, 11, 1).getTime());
    expect(label).toContain('2024');
  });

  it('geçersiz locale gün anahtarına düşer', () => {
    const ts = new Date(2026, 10, 7).getTime();
    expect(formatDayLabel(ts, 'x-y-z')).toBe('2026-11-07');
  });
});

describe('C4 — ajan bazlı kırılım', () => {
  it('agentId yoksa `lead` altında toplanır', () => {
    const rows = aggregateByAgent([ev(), ev({ id: 'b' })]);
    expect(rows).toHaveLength(1);
    expect(rows[0].agentId).toBe('lead');
    expect(rows[0].requests).toBe(2);
  });

  it('worker satırları ayrı gruplanır ve modelleri taşır', () => {
    const rows = aggregateByAgent([
      ev({ agentId: 'lead' }),
      ev({ agentId: 'reviewer', model: 'claude-opus-5-5', costUsd: 0.05 }),
      ev({ agentId: 'reviewer', model: 'gpt-5' }),
    ]);
    const reviewer = rows.find((r) => r.agentId === 'reviewer')!;
    expect(reviewer.requests).toBe(2);
    expect(reviewer.cost).toBeCloseTo(0.06);
    expect(reviewer.models.sort()).toEqual(['claude-opus-5-5', 'gpt-5']);
    expect(rows[0].agentId).toBe('reviewer'); // istek sayısına göre azalan
  });

  it('computeMetrics byAgent içerir', () => {
    const metrics = computeMetrics([ev({ agentId: 'w1' })]);
    expect(metrics.byAgent.map((r) => r.agentId)).toEqual(['w1']);
  });
  it('oturum sayısı ajan bazında tekilleştirilir', () => {
    const rows = aggregateByAgent([
      ev({ agentId: 'w1', sessionId: 's1' }),
      ev({ agentId: 'w1', sessionId: 's1' }),
      ev({ agentId: 'w1', sessionId: 's2' }),
    ]);
    expect(rows[0].sessions).toBe(2);
  });
});
