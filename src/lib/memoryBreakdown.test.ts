import { describe, expect, it } from 'vitest';
import type { ExtraLine, Session } from '../types';
import {
  IMAGE_BYTES_PER_CHAR,
  TEXT_BYTES_PER_CHAR,
  buildMemoryBreakdown,
  scanStorageBreakdown,
  type StorageLike,
} from './memoryBreakdown';

function session(id: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    name: `oturum ${id}`,
    createdAt: 1,
    updatedAt: 1,
    messages: [],
    provider: 'openai',
    model: 'm',
    systemPrompt: '',
    ...overrides,
  };
}

function fakeStorage(entries: Record<string, string>): StorageLike {
  const keys = Object.keys(entries);
  return {
    get length() {
      return keys.length;
    },
    key: (i: number) => keys[i] ?? null,
    getItem: (k: string) => entries[k] ?? null,
  };
}

describe('bellek dökümü', () => {
  it('oturum alanlarını metin/araç/reasoning/çağrı/görsel olarak ayırır', () => {
    const s = session('a', {
      messages: [
        { id: '1', role: 'user', content: 'x'.repeat(10), timestamp: 1 },
        {
          id: '2',
          role: 'assistant',
          content: 'y'.repeat(20),
          timestamp: 2,
          reasoning: 'r'.repeat(5),
        },
        {
          id: '3',
          role: 'system',
          content: 't'.repeat(30),
          timestamp: 3,
        },
        {
          id: '4',
          role: 'assistant',
          content: '',
          timestamp: 4,
          thinking: [{ thinking: 'abcd', signature: 'ef' }],
          toolCalls: [{ id: 'c', name: 'write_file', args: { content: '12345' } }],
        },
        {
          id: '5',
          role: 'user',
          content: 'img',
          timestamp: 5,
          images: ['data:image/jpeg;base64,' + 'A'.repeat(100), 'img:abc'],
        },
      ],
    });
    const b = buildMemoryBreakdown({
      sessions: [s],
      activeSessionId: 'a',
      storage: null,
    });
    const f = b.sessions.top[0];
    expect(b.sessions.count).toBe(1);
    expect(b.sessions.active).toBe(1);
    expect(b.sessions.archived).toBe(0);
    expect(f.messages).toBe(5);
    // user 10 + assistant 20 + user 'img' 3
    expect(f.textChars).toBe(33);
    expect(f.toolChars).toBe(30);
    // reasoning 5 + thinking 4 + signature 2
    expect(f.reasoningChars).toBe(11);
    // {"content":"12345"}
    expect(f.callArgsChars).toBe(JSON.stringify({ content: '12345' }).length);
    expect(f.imageCount).toBe(2);
    expect(f.imageChars).toBe('data:image/jpeg;base64,'.length + 100 + 'img:abc'.length);
    expect(f.estBytes).toBe(
      (f.textChars + f.toolChars + f.reasoningChars + f.callArgsChars + f.extrasChars) *
        TEXT_BYTES_PER_CHAR +
        f.imageChars * IMAGE_BYTES_PER_CHAR,
    );
  });

  it('arşivli, aktif ve diğer oturumları sayar; en büyük 5 oturumu sıralar', () => {
    const sessions = [
      session('active', { messages: [{ id: '1', role: 'user', content: 'a', timestamp: 1 }] }),
      session('arch1', {
        deletedAt: 5,
        messages: [{ id: '1', role: 'user', content: 'b'.repeat(100), timestamp: 1 }],
      }),
      session('arch2', { deletedAt: 5 }),
      session('other1'),
      session('other2'),
      session('other3'),
      session('other4'),
    ];
    const b = buildMemoryBreakdown({ sessions, activeSessionId: 'active', storage: null });
    expect(b.sessions.count).toBe(7);
    expect(b.sessions.active).toBe(1);
    expect(b.sessions.archived).toBe(2);
    expect(b.sessions.other).toBe(4);
    expect(b.sessions.top).toHaveLength(5);
    expect(b.sessions.top[0].id).toBe('arch1');
    expect(b.sessions.top[0].archived).toBe(true);
  });

  it('extras satırlarını oturuma ve toplama dahil eder (içerik + tool çıktısı + args)', () => {
    const extras: Record<string, ExtraLine[]> = {
      a: [
        { id: 'e1', ts: 1, type: 'sys', content: 'c'.repeat(10) },
        {
          id: 'e2',
          ts: 2,
          type: 'sys',
          content: 'd'.repeat(5),
          tool: {
            id: 't',
            name: 'exec',
            args: 'a'.repeat(7),
            status: 'ok',
            output: 'o'.repeat(20),
          },
        },
      ],
      gone: [{ id: 'e3', ts: 3, type: 'sys', content: 'z'.repeat(4) }],
    };
    const s = session('a');
    const b = buildMemoryBreakdown({
      sessions: [s],
      activeSessionId: 'a',
      extras,
      storage: null,
    });
    const f = b.sessions.top[0];
    expect(f.extrasLines).toBe(2);
    expect(f.extrasChars).toBe(10 + 5 + 7 + 20);
    expect(b.extras.sessions).toBe(2);
    expect(b.extras.lines).toBe(3);
    expect(b.extras.chars).toBe(10 + 5 + 7 + 20 + 4);
    expect(b.extras.estBytes).toBe(b.extras.chars * TEXT_BYTES_PER_CHAR);
  });

  it('storage dökümü anahtarları büyüklüğe göre sıralar ve yoksa available=false döner', () => {
    const raw = fakeStorage({
      small: 'x',
      big: 'y'.repeat(100),
      mid: 'z'.repeat(10),
    });
    const st = scanStorageBreakdown(raw);
    expect(st.available).toBe(true);
    expect(st.keys).toBe(3);
    expect(st.top[0].key).toBe('big');
    expect(st.top[0].chars).toBe('big'.length + 100);
    expect(st.estBytes).toBe(st.chars * TEXT_BYTES_PER_CHAR);
    expect(scanStorageBreakdown(null)).toMatchObject({ available: false, keys: 0, top: [] });
  });

  it('storage dökümünü toplam tahmine ekler', () => {
    const s = session('a');
    const raw = fakeStorage({ macrocode: 'v'.repeat(50) });
    const b = buildMemoryBreakdown({ sessions: [s], activeSessionId: null, storage: raw });
    expect(b.storage.keys).toBe(1);
    expect(b.estBytes).toBe(b.sessions.estBytes + b.storage.estBytes);
  });
});
