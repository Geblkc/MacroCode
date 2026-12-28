import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_ACP_TRANSCRIPT_ITEMS, capAcpItems, useAcpStore } from './acp';

beforeEach(() => {
  useAcpStore.getState().reset();
});

describe('ACP transkript sınırı', () => {
  it('capAcpItems en yeni öğeleri korur, sınır altındaysa aynı diziyi döner', () => {
    const items = Array.from({ length: MAX_ACP_TRANSCRIPT_ITEMS + 5 }, (_, i) => ({
      kind: 'notice' as const,
      id: `n${i}`,
      text: String(i),
    }));
    const capped = capAcpItems(items);
    expect(capped).toHaveLength(MAX_ACP_TRANSCRIPT_ITEMS);
    expect(capped[0]).toMatchObject({ id: 'n5' });
    expect(capped[capped.length - 1]).toMatchObject({ id: `n${MAX_ACP_TRANSCRIPT_ITEMS + 4}` });
    const small = items.slice(0, 2);
    expect(capAcpItems(small)).toBe(small);
  });

  it('applyEvent diziyi sınırsız büyütmez', () => {
    const store = useAcpStore.getState();
    for (let i = 0; i < MAX_ACP_TRANSCRIPT_ITEMS + 20; i++) {
      store.applyEvent({ k: 'user_message', text: `mesaj ${i}` });
    }
    const items = useAcpStore.getState().items;
    expect(items).toHaveLength(MAX_ACP_TRANSCRIPT_ITEMS);
    const first = items[0];
    expect(first.kind === 'user' && first.text).toBe('mesaj 20');
    const last = items[items.length - 1];
    expect(last.kind === 'user' && last.text).toBe(`mesaj ${MAX_ACP_TRANSCRIPT_ITEMS + 19}`);
  });

  it('ardışık delta aynı öğeyi büyütür, sınır uygulanmaz', () => {
    const store = useAcpStore.getState();
    store.applyEvent({ k: 'agent_message', delta: 'mer' });
    store.applyEvent({ k: 'agent_message', delta: 'haba' });
    const items = useAcpStore.getState().items;
    expect(items).toHaveLength(1);
    const first = items[0];
    expect(first.kind === 'assistant' && first.text).toBe('merhaba');
  });
});
