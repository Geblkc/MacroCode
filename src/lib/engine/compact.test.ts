import { describe, expect, it } from 'vitest';
import {
  buildTranscript,
  compactHistory,
  compactSessionMessages,
  compactSessionMessagesDetailed,
  COMPACTION_THRESHOLD,
  splitAtCompactionPoint,
  shouldCompact,
} from './compact';
import { approxHistoryTokens } from './tokens';
import type { AgentHistoryItem } from './agent';
import type { Message } from '../../types';

function item(
  role: string,
  chars: number,
  extra: Partial<AgentHistoryItem> = {},
): AgentHistoryItem {
  return { role, content: 'x'.repeat(chars), ...extra };
}

describe('Faz 2 — compaction', () => {
  it('eşik altında tetiklenmez', () => {
    const h = [item('user', 100), item('assistant', 100)];
    // ~ (8+25)*2 = 66 token; limit doğrudan 1000 → tetiklenmez
    expect(shouldCompact(h, 1000)).toBe(false);
    expect(COMPACTION_THRESHOLD).toBe(0.75);
  });

  it('eşik üstünde tetiklenir', () => {
    const h = [item('user', 4000), item('assistant', 4000)];
    expect(shouldCompact(h, 1000)).toBe(true);
  });

  it('limit doğrudan kullanılır (ikinci kez eşikle çarpılmaz)', () => {
    // ~2016 token. 2200 limiti aşılmadığı için tetiklenmez; 2000 aşılır.
    const h = [item('user', 4000), item('assistant', 4000)];
    expect(shouldCompact(h, 2200)).toBe(false);
    expect(shouldCompact(h, 2000)).toBe(true);
  });

  it('Faz D: gerçek usage tahminden büyükse erken tetikler', () => {
    // Tahmin ~2016 token; gerçek istek 3000 token (JSON/araç şemaları
    // chars/4 tahmininden pahalı). Limit 2500 → yalnız gerçek veriyle aşılır.
    const h = [item('user', 4000), item('assistant', 4000)];
    expect(shouldCompact(h, 2500)).toBe(false);
    expect(shouldCompact(h, 2500, 3000)).toBe(true);
  });

  it('Faz D: gerçek usage küçükse tahmin kazanır (erken özetleme yok)', () => {
    const h = [item('user', 4000), item('assistant', 4000)];
    // Gerçek 500 token ama geçmiş ~2016 → yine aşar (tahmin üst sınır).
    expect(shouldCompact(h, 1500, 500)).toBe(true);
  });

  it('Faz D: gerçek veri yoksa/sıfırsa eski davranış', () => {
    const h = [item('user', 4000), item('assistant', 4000)];
    expect(shouldCompact(h, 2000, null)).toBe(true);
    expect(shouldCompact(h, 2000, 0)).toBe(true);
    expect(shouldCompact(h, 2200, undefined)).toBe(false);
  });
  it('split: son mesaj korunur, keep bütçe içinde', () => {
    const h = [
      item('user', 4000),
      item('assistant', 4000),
      item('user', 400),
      item('assistant', 400),
    ];
    const { keep, drop } = splitAtCompactionPoint(h, 300);
    expect(keep.length).toBeGreaterThan(0);
    expect(drop.length).toBeGreaterThan(0);
    expect(keep[keep.length - 1]).toBe(h[h.length - 1]);
    expect(approxHistoryTokens(keep)).toBeLessThanOrEqual(300 + 1100);
  });

  it('split: tool çiftini koparmaz', () => {
    const h = [
      item('user', 100),
      item('assistant', 50, { toolCalls: [{ id: 'k1', name: 'read_file', args: {} }] }),
      item('tool', 4000, { toolCallId: 'k1', toolName: 'read_file' }),
    ];
    const { keep, drop } = splitAtCompactionPoint(h, 1000);
    // tool sonucu keep'teyse eşleşen assistant da keep'te olmalı
    const keepIds = new Set(
      keep.flatMap((m) => [
        ...(m.toolCalls ?? []).map((c) => c.id),
        ...(m.toolCallId ? [m.toolCallId] : []),
      ]),
    );
    if (keep.some((m) => m.toolCallId === 'k1')) {
      expect(keepIds.has('k1')).toBe(true);
    }
    expect(drop.length).toBeGreaterThan(0);
  });

  it('mock özetleyiciyle eski mesajlar azalır', async () => {
    const h = [item('user', 4000), item('assistant', 4000), item('user', 200)];
    const out = await compactHistory({
      history: h,
      budget: 1000,
      summarize: async () => 'karar: x · dosya: a.ts · sonraki: y',
      nowTs: 1720000000000,
    });
    expect(out[0].role).toBe('system');
    expect(out[0].content).toContain('[özet');
    expect(out.length).toBeLessThan(h.length + 1);
    expect(out[out.length - 1].content).toBe(h[h.length - 1].content);
  });

  it('bütünleşme: 200 mesajlık oturum bütçe içinde gider', async () => {
    const big: AgentHistoryItem[] = Array.from({ length: 200 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `mesaj-${i} ` + 'y'.repeat(400),
    }));
    const budget = 6000;
    expect(shouldCompact(big, budget)).toBe(true);
    const out = await compactHistory({
      history: big,
      budget,
      summarize: async () => 'özet metni',
      nowTs: 1720000000000,
    });
    expect(approxHistoryTokens(out)).toBeLessThanOrEqual(budget);
  });

  it('transcript tool JSON kırpılır', () => {
    const t = buildTranscript([
      item('assistant', 10, {
        toolCalls: [{ id: 'c', name: 'exec', args: { cmd: 'x'.repeat(1000) } }],
      }),
    ]);
    expect(t).toContain('tool ▸ exec');
    expect(t.length).toBeLessThanOrEqual(12_000 + 300);
  });

  it('compactSessionMessages: kalıcı, özet başa, kuyruk korunur', async () => {
    const msgs: Message[] = Array.from({ length: 20 }, (_, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `içerik-${i} ` + 'z'.repeat(400),
      timestamp: i,
    }));
    const budget = 800;
    const {
      messages: next,
      dropped,
      kept,
    } = await compactSessionMessages(msgs, budget, async () => 'özet', 1720000000000);
    expect(dropped).toBeGreaterThan(0);
    expect(next[0].role).toBe('system');
    expect(next[0].content).toContain('[özet');
    expect(next.slice(1).map((m) => m.id)).toEqual(msgs.slice(msgs.length - kept).map((m) => m.id));
  });
});

function sessionMessages(count = 20): Message[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `m${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `içerik-${i} ` + 'z'.repeat(400),
    timestamp: i,
  }));
}

describe('/compact — sebep kodu ve ölçüm', () => {
  it('eşik altında "below-threshold" döner ve geçmiş değişmez', async () => {
    const msgs = sessionMessages(4);
    const out = await compactSessionMessagesDetailed(msgs, 1_000_000, async () => {
      throw new Error('çağrılmamalı');
    });
    expect(out.reason).toBe('below-threshold');
    expect(out.messages).toBe(msgs);
    expect(out.dropped).toBe(0);
    expect(out.beforeTokens).toBe(out.afterTokens);
  });

  it('force eşiği atlar ve özetler', async () => {
    const msgs = sessionMessages(20);
    const out = await compactSessionMessagesDetailed(msgs, 1_000_000, async () => 'özet', {
      force: true,
      nowTs: 1720000000000,
    });
    expect(out.reason).toBe('ok');
    expect(out.dropped).toBeGreaterThan(0);
    expect(out.messages[0].role).toBe('system');
  });

  it('force olsa da bölünecek mesaj yoksa "nothing-to-drop"', async () => {
    const msgs = sessionMessages(1);
    const out = await compactSessionMessagesDetailed(msgs, 100, async () => 'özet', {
      force: true,
    });
    expect(out.reason).toBe('nothing-to-drop');
    expect(out.messages).toBe(msgs);
  });

  it('özetleyici boş dönerse "empty-summary" (hata sebebi ayrışır)', async () => {
    const msgs = sessionMessages(20);
    const out = await compactSessionMessagesDetailed(msgs, 800, async () => '   ', {
      force: true,
    });
    expect(out.reason).toBe('empty-summary');
    expect(out.messages).toBe(msgs);
  });

  it('başarılı sonuç öncesi/sonrası token ve özet id verir', async () => {
    const msgs = sessionMessages(20);
    const out = await compactSessionMessagesDetailed(msgs, 800, async () => 'özet', {
      nowTs: 1720000000000,
    });
    expect(out.reason).toBe('ok');
    expect(out.beforeTokens).toBeGreaterThan(out.afterTokens);
    expect(out.summaryId).toBe('summary-1720000000000');
    expect(out.messages[0].id).toBe(out.summaryId);
  });

  it('force yolunda tool çifti bütünlüğü korunur', async () => {
    const msgs: Message[] = [
      { id: 'u1', role: 'user', content: 'x'.repeat(200), timestamp: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: 'ok',
        timestamp: 2,
        toolCalls: [{ id: 'k1', name: 'read_file', args: {} }],
      },
      {
        id: 't1',
        role: 'system',
        content: 'y'.repeat(4000),
        timestamp: 3,
        toolCallId: 'k1',
        toolName: 'read_file',
      },
    ];
    const out = await compactSessionMessagesDetailed(msgs, 100, async () => 'özet', {
      force: true,
      keepRatio: 0.9,
    });
    const ids = new Set(out.messages.map((m) => m.id));
    const hasCall = out.messages.some((m) => m.toolCalls?.some((c) => c.id === 'k1'));
    // Tool sonucu korunuyorsa çağrısı da korunmalı (provider 400 önlenir).
    if (ids.has('t1')) expect(hasCall).toBe(true);
  });

  it('Faz D: gerçek usage eşiği aşarsa özetler (below-threshold yerine)', async () => {
    const msgs = sessionMessages(4);
    // Yalnız tahminle eşik altında…
    const silent = await compactSessionMessagesDetailed(msgs, 1_000_000, async () => {
      throw new Error('çağrılmamalı');
    });
    expect(silent.reason).toBe('below-threshold');
    // …ama son isteğin gerçek bağlamı limitin üstünde → özetlenir.
    const out = await compactSessionMessagesDetailed(msgs, 1000, async () => 'özet', {
      actualTokens: 5000,
      nowTs: 1720000000000,
    });
    expect(out.reason).toBe('ok');
    expect(out.messages[0].role).toBe('system');
  });

  it('Faz D: compactHistory gerçek usage ile erken özetler', async () => {
    // ~2160 token tahmin (20×400 karakter). Bütçe 3000 → tahmin eşiğin
    // ALTINDA, ama son isteğin gerçek bağlamı (9000) üstünde.
    const h = Array.from({ length: 20 }, (_, i) => item(i % 2 === 0 ? 'user' : 'assistant', 400));
    const budget = 3000;
    const estimated = await compactHistory({
      history: h,
      budget,
      summarize: async () => 'özet metni',
    });
    // Tahminle eşik altı → dokunulmaz (aynı dizi döner).
    expect(estimated).toBe(h);
    const out = await compactHistory({
      history: h,
      budget,
      actualTokens: 9000,
      summarize: async () => 'özet metni',
      nowTs: 1720000000000,
    });
    expect(out[0].role).toBe('system');
    // Özet başa eklenir, kuyruk korunur → toplam token düşer.
    expect(out.length).toBeGreaterThan(1);
    expect(approxHistoryTokens(out)).toBeLessThan(approxHistoryTokens(h));
  });
});
