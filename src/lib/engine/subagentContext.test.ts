import { describe, expect, it } from 'vitest';
import type { AgentHistoryItem } from './agent';
import {
  SUBAGENT_CONTEXT_MAX_TOKENS,
  SUBAGENT_CONTEXT_MIN_TOKENS,
  buildSubagentContext,
  capSubagentResult,
  omittedContextNote,
  subagentContextBudget,
} from './subagentContext';
import { approxHistoryTokens } from './tokens';

function msgs(n: number, chars: number): AgentHistoryItem[] {
  return Array.from({ length: n }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `m${i} ` + 'x'.repeat(chars),
  }));
}

describe('Faz F — alt-agent bağlamı', () => {
  it('bütçe pencerede ölçeklenir, taban/tavana sıkışır', () => {
    // Bilinen pencere: 200k → %5 = 10k (tavan altında)
    expect(subagentContextBudget('claude-sonnet-4-5')).toBeLessThanOrEqual(
      SUBAGENT_CONTEXT_MAX_TOKENS,
    );
    expect(subagentContextBudget('claude-sonnet-4-5')).toBeGreaterThanOrEqual(
      SUBAGENT_CONTEXT_MIN_TOKENS,
    );
    // Bilinmeyen/boş model → makul varsayılan.
    expect(subagentContextBudget(undefined)).toBeGreaterThanOrEqual(SUBAGENT_CONTEXT_MIN_TOKENS);
    expect(subagentContextBudget('')).toBeGreaterThanOrEqual(SUBAGENT_CONTEXT_MIN_TOKENS);
  });

  it('bütçe içindeki geçmiş aynı dizi olarak döner (kopya yok)', () => {
    const h = msgs(4, 20);
    const out = buildSubagentContext(h, 100_000);
    expect(out.history).toBe(h);
    expect(out.dropped).toBe(0);
    expect(out.tokens).toBe(approxHistoryTokens(h));
  });

  it('bütçe aşılırsa eski mesajlar atılır ve not eklenir', () => {
    const h = msgs(40, 2000); // ~20k token
    const out = buildSubagentContext(h, 1000);
    expect(out.dropped).toBeGreaterThan(0);
    expect(out.history.length).toBeLessThan(h.length);
    expect(out.history[0].role).toBe('system');
    expect(out.history[0].content).toContain('omitted');
    expect(out.tokens).toBeLessThan(approxHistoryTokens(h));
  });

  it('kırpma sonrası geçmiş bütçeye sığar (not dahil)', () => {
    const h = msgs(60, 1000);
    const budget = 800;
    const out = buildSubagentContext(h, budget);
    // Not + keep; keep bütçenin kendisi kadar (splitAtCompactionPoint son mesajı
    // her zaman korur — tek dev mesaj kuralı).
    expect(approxHistoryTokens(out.history)).toBeLessThanOrEqual(budget + 200);
  });

  it('kırpma tool çiftini koparmaz', () => {
    const h: AgentHistoryItem[] = [
      ...msgs(6, 500),
      { role: 'assistant', content: '', toolCalls: [{ id: 'k1', name: 'read_file', args: {} }] },
      { role: 'tool', content: 'x'.repeat(4000), toolCallId: 'k1', toolName: 'read_file' },
      ...msgs(4, 100),
    ];
    const out = buildSubagentContext(h, 500);
    const hasResult = out.history.some((m) => m.toolCallId === 'k1');
    const hasCall = out.history.some((m) => m.toolCalls?.some((c) => c.id === 'k1'));
    if (hasResult) expect(hasCall).toBe(true);
  });

  it('boş geçmiş / sıfır bütçe güvenli', () => {
    expect(buildSubagentContext([], 100).dropped).toBe(0);
    const h = msgs(6, 500);
    expect(buildSubagentContext(h, 0).history).toBe(h);
  });

  it('sonuç sınırı: kısa metin değişmez, uzun metin kesilir ve işaretlenir', () => {
    const short = capSubagentResult('kısa özet');
    expect(short).toEqual({ text: 'kısa özet', truncated: false });

    const long = capSubagentResult('y'.repeat(10_000), 500);
    expect(long.truncated).toBe(true);
    expect(long.text.length).toBeLessThanOrEqual(700);
    expect(long.text).toContain('truncated');
  });

  it('sonuç sınırı satır sınırında kesmeyi tercih eder', () => {
    const text = Array.from({ length: 100 }, (_, i) => `satır-${i} ` + 'z'.repeat(20)).join('\n');
    const out = capSubagentResult(text, 300);
    expect(out.truncated).toBe(true);
    // Kesilen gövde tam satırlardan oluşur (yarım satır kalmaz).
    const body = out.text.split('\n…[subagent result')[0];
    expect(body.split('\n').every((l) => /^satır-\d+ z+$/.test(l))).toBe(true);
  });

  it('boş sonuç güvenli', () => {
    expect(capSubagentResult('')).toEqual({ text: '', truncated: false });
    expect(capSubagentResult('   \n ')).toEqual({ text: '', truncated: false });
  });

  it('atlama notu mesaj sayısını taşır', () => {
    expect(omittedContextNote(12)).toContain('12');
  });
});
