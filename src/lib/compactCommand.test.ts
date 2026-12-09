import { describe, expect, it } from 'vitest';
import {
  compactDoneLine,
  compactMeasure,
  compactNotNeededLine,
  parseCompactArgs,
} from './compactCommand';
import type { CompactOutcome } from './engine/compact';
import type { Message } from '../types';

function msg(role: Message['role'], content: string, i = 0): Message {
  return { id: `m${i}`, role, content, timestamp: i };
}

describe('/compact — argüman ayrıştırma', () => {
  it('argümansız: force kapalı', () => {
    expect(parseCompactArgs('')).toEqual({ force: false });
    expect(parseCompactArgs('   ')).toEqual({ force: false });
  });

  it('force varyantlarını kabul eder', () => {
    for (const raw of ['force', '--force', '-f', 'now', 'zorla', ' FORCE ', 'force  now']) {
      expect(parseCompactArgs(raw)).toEqual({ force: true });
    }
  });

  it('tanınmayan argüman hatadır (sessizce yok sayılmaz)', () => {
    expect(parseCompactArgs('foo')).toEqual({ force: false, error: true });
    expect(parseCompactArgs('force bar')).toEqual({ force: false, error: true });
  });
});

describe('/compact — ölçüm', () => {
  it('penceresi bilinen modelde yüzde ve eşik üretir', () => {
    const m = compactMeasure([msg('user', 'x'.repeat(40_000))], 'claude-sonnet-4-5');
    expect(m.window).toBeGreaterThan(0);
    expect(m.percent).toBeGreaterThan(0);
    expect(m.limit).toBeGreaterThan(0);
    expect(m.atPercent).toBeGreaterThan(0);
    expect(m.percent).toBeLessThanOrEqual(100);
  });

  it('gerçek usage varsa yaklaşık tahminden büyük olanı kullanır', () => {
    const approxOnly = compactMeasure([msg('user', 'x'.repeat(400))], 'claude-sonnet-4-5');
    const withReal = compactMeasure(
      [
        {
          ...msg('assistant', 'x'.repeat(400)),
          lastRequest: { input: 90_000, output: 1_000 },
        },
      ],
      'claude-sonnet-4-5',
    );
    expect(withReal.used).toBeGreaterThan(approxOnly.used);
    expect(withReal.estimated).toBe(false);
    expect(approxOnly.estimated).toBe(true);
  });
});

describe('/compact — çıktı satırları', () => {
  it('eşik altı satırı sayı ve yönlendirme taşır', () => {
    const m = compactMeasure([msg('user', 'x'.repeat(400))], 'claude-sonnet-4-5');
    const line = compactNotNeededLine(m);
    // Yüzde, kullanılan/pencere token'ı ve otomatik özet yüzdesi görünür.
    expect(line).toContain(`${m.percent}`);
    expect(line).toContain(`${m.atPercent}`);
    expect(line).toMatch(/%\d+/);
    expect(line).not.toBe('/// compact: bağlam yeterli, özetlenmedi');
  });

  it('başarı satırı önce → sonra token ve tasarruf yüzdesi verir', () => {
    const outcome: CompactOutcome = {
      messages: [],
      dropped: 14,
      kept: 6,
      reason: 'ok',
      beforeTokens: 34_200,
      afterTokens: 8_100,
    };
    const line = compactDoneLine(outcome);
    expect(line).toContain('14');
    expect(line).toContain('6');
    expect(line).toContain('34.2k');
    expect(line).toContain('8.1k');
    expect(line).toContain('76');
  });

  it('tasarruf negatife düşmez (özet büyütürse 0)', () => {
    const line = compactDoneLine({
      messages: [],
      dropped: 1,
      kept: 1,
      reason: 'ok',
      beforeTokens: 100,
      afterTokens: 400,
    });
    expect(line).toContain('%0');
    expect(line).not.toContain('−%1');
  });
});
