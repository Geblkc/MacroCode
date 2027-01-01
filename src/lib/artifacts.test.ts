import { describe, expect, it } from 'vitest';
import {
  artifactProgress,
  buildSessionArtifacts,
  collectCommands,
  collectImages,
  collectSnapshots,
  countPatches,
  fileStateLetter,
  nextTask,
  parseExitCode,
} from './artifacts';
import type { Message, Session } from '../types';
import type { SessionInsights } from './sessionInsights';

const msg = (over: Partial<Message> & Pick<Message, 'id' | 'role' | 'content'>): Message => ({
  timestamp: 1000,
  ...over,
});

const insights = (): SessionInsights => ({
  models: [],
  totals: {
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    messagesWithUsage: 0,
    unpricedModels: 0,
  },
  files: [
    {
      path: 'src/a.ts',
      tool: 'edit_file',
      status: 'ok',
      ts: 5,
      count: 1,
    },
  ],
  diff: { add: 0, del: 0, files: 0 },
  toolEvents: [],
  turns: [],
  currentTurn: null,
  tasks: {
    items: [
      { id: 'plan-1', text: 'Bir', done: true },
      { id: 'plan-2', text: 'İki', done: false },
    ],
    done: 1,
    total: 2,
  },
});

describe('collectSnapshots', () => {
  it('gerçek create_snapshot çıktısını ayrıştırır', () => {
    const out = collectSnapshots([
      msg({
        id: 's1',
        role: 'system',
        toolName: 'create_snapshot',
        content: '/// anlık görüntü oluşturuldu: abc123def456 · 3 dosya · retry',
      }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('abc123def456');
    expect(out[0].label).toBe('retry');
  });

  it('başka araçları ve bozuk çıktıyı atlar', () => {
    const out = collectSnapshots([
      msg({ id: 'r1', role: 'system', toolName: 'read_file', content: 'x: y' }),
      msg({ id: 's1', role: 'system', toolName: 'create_snapshot', content: 'biçimsiz' }),
    ]);
    expect(out).toEqual([]);
  });

  it('en yeniyi başa alır', () => {
    const out = collectSnapshots([
      msg({
        id: 's1',
        role: 'system',
        toolName: 'create_snapshot',
        content: '/// oluşturuldu: aaa111 · 1 dosya · ilk',
        timestamp: 1,
      }),
      msg({
        id: 's2',
        role: 'system',
        toolName: 'create_snapshot',
        content: '/// oluşturuldu: bbb222 · 1 dosya · son',
        timestamp: 2,
      }),
    ]);
    expect(out.map((s) => s.id)).toEqual(['bbb222', 'aaa111']);
  });
});

describe('collectCommands / collectImages / countPatches', () => {
  it('yalnız exec çıktılarını, en fazla limitte ve yeni önce toplar', () => {
    const msgs = [
      msg({ id: 'e1', role: 'system', toolName: 'exec', content: 'out1', timestamp: 1 }),
      msg({ id: 'w1', role: 'system', toolName: 'write_file', content: 'yazıldı', timestamp: 2 }),
      msg({
        id: 'e2',
        role: 'system',
        toolName: 'exec_readonly',
        content: 'hata',
        timestamp: 3,
        isError: true,
      }),
    ];
    const out = collectCommands(msgs);
    expect(out.map((c) => c.id)).toEqual(['e2', 'e1']);
    expect(out[0].isError).toBe(true);
    expect(collectCommands(msgs, 1)).toHaveLength(1);
  });

  it('görselleri sırayla toplar', () => {
    const out = collectImages([
      msg({ id: 'm1', role: 'user', content: 'a', images: ['data:1'] }),
      msg({ id: 'm2', role: 'user', content: 'b', images: ['data:2', 'data:3'] }),
    ]);
    expect(out.map((i) => i.src)).toEqual(['data:1', 'data:2', 'data:3']);
  });

  it('propose_patch + edit_file çağrılarını sayar', () => {
    const n = countPatches([
      msg({
        id: 'a1',
        role: 'assistant',
        content: '',
        toolCalls: [
          { id: 'c1', name: 'propose_patch', args: {} },
          { id: 'c2', name: 'edit_file', args: {} },
          { id: 'c3', name: 'read_file', args: {} },
        ],
      }),
      msg({ id: 'u1', role: 'user', content: 'x' }),
    ]);
    expect(n).toBe(2);
  });
});

describe('buildSessionArtifacts', () => {
  const session: Session = {
    id: 's1',
    name: 'Retry planı',
    createdAt: 1,
    updatedAt: 9,
    provider: 'anthropic',
    model: 'claude-opus-4-5',
    systemPrompt: '',
    messages: [
      msg({ id: 'u1', role: 'user', content: 'plan', images: ['data:1'] }),
      msg({
        id: 'a1',
        role: 'assistant',
        content: 'tamam',
        toolCalls: [{ id: 'c1', name: 'propose_patch', args: { path: 'src/a.ts' } }],
      }),
      msg({
        id: 't1',
        role: 'system',
        toolName: 'create_snapshot',
        content: '/// oluşturuldu: snap1 · 2 dosya · v1',
      }),
    ],
  };

  it('oturum + içgörülerden gerçek çıktı modeli kurar', () => {
    const a = buildSessionArtifacts(session, insights());
    expect(a.title).toBe('Retry planı');
    expect(a.tasks).toHaveLength(2);
    expect(a.files[0].path).toBe('src/a.ts');
    expect(a.snapshots[0].id).toBe('snap1');
    expect(a.images).toHaveLength(1);
    expect(a.patches).toBe(1);
    expect(a.updatedAt).toBe(9);
  });

  it('oturum yoksa boş model döner', () => {
    const a = buildSessionArtifacts(null, insights());
    expect(a.tasks).toEqual([]);
    expect(a.title).toBe('');
    expect(a.updatedAt).toBe(0);
  });
});

describe('artifactProgress', () => {
  it('yüzdeyi sınırlar', () => {
    expect(artifactProgress(0, 0)).toBe(0);
    expect(artifactProgress(1, 3)).toBe(33);
    expect(artifactProgress(3, 3)).toBe(100);
    expect(artifactProgress(5, 3)).toBe(100);
  });
});

describe('nextTask', () => {
  it('tamamlanmamış ilk görevi verir', () => {
    const tasks = [
      { id: 'p1', text: 'Bir', done: true },
      { id: 'p2', text: 'İki', done: false },
      { id: 'p3', text: 'Üç', done: false },
    ];
    expect(nextTask(tasks)?.id).toBe('p2');
  });

  it('hepsi tamamsa ve liste boşsa null', () => {
    expect(nextTask([{ id: 'p1', text: 'Bir', done: true }])).toBeNull();
    expect(nextTask([])).toBeNull();
  });
});

describe('parseExitCode', () => {
  it('baştaki [exit N] satırını ayrıştırır', () => {
    expect(parseExitCode('[exit 0]\n> vitest run')).toBe(0);
    expect(parseExitCode('[exit 1]\nFAIL')).toBe(1);
  });

  it('gövdenin içindeki satırı da bulur', () => {
    expect(parseExitCode('> build\n[exit 2]\nboom')).toBe(2);
  });

  it('yoksa undefined döner — kod uydurulmaz', () => {
    expect(parseExitCode('> vitest run\nTest Files 14 passed')).toBeUndefined();
    expect(parseExitCode('')).toBeUndefined();
    // Satır ortasındaki benzeri metin çıkış kodu sayılmaz.
    expect(parseExitCode('log: [exit 3] skipped')).toBeUndefined();
  });
});

describe('collectCommands — gerçek komut, süre ve çıkış', () => {
  const messages: Message[] = [
    msg({
      id: 'a1',
      role: 'assistant',
      content: '',
      timestamp: 1_000,
      toolCalls: [
        { id: 'c1', name: 'exec', args: { cmd: 'npm', args: ['test'] }, ts: 1_000 },
        { id: 'c2', name: 'exec_readonly', args: { cmd: 'rg', args: ['foo'] }, ts: 2_000 },
      ],
    }),
    msg({
      id: 'r1',
      role: 'system',
      toolCallId: 'c1',
      toolName: 'exec',
      content: '[exit 0]\n> vitest run',
      timestamp: 5_200,
    }),
    msg({
      id: 'r2',
      role: 'system',
      toolCallId: 'c2',
      toolName: 'exec_readonly',
      content: 'src/a.ts:1:foo',
      timestamp: 2_300,
    }),
  ];

  it('komut metnini çağrı argümanlarından üretir', () => {
    const out = collectCommands(messages);
    expect(out.map((c) => c.command)).toEqual(['rg foo', 'npm test']);
  });

  it('süreyi çağrı→sonuç zaman farkından hesaplar', () => {
    const out = collectCommands(messages);
    // En yeni önce: r2 (300ms) sonra r1 (4200ms)
    expect(out[0].ms).toBe(300);
    expect(out[1].ms).toBe(4_200);
  });

  it('çıkış kodunu yalnız gerçekten varsa doldurur', () => {
    const out = collectCommands(messages);
    expect(out[0].exitCode).toBeUndefined();
    expect(out[1].exitCode).toBe(0);
  });

  it('çağrı eşleşmezse komut metni uydurulmaz', () => {
    const orphan = collectCommands([
      msg({
        id: 'r9',
        role: 'system',
        toolCallId: 'missing',
        toolName: 'exec',
        content: '[exit 0]',
        timestamp: 10,
      }),
    ]);
    expect(orphan[0].command).toBe('');
    expect(orphan[0].ms).toBeUndefined();
  });
});

describe('fileStateLetter', () => {
  it('araca göre harf verir', () => {
    expect(fileStateLetter('edit_file')).toBe('M');
    expect(fileStateLetter('write_file')).toBe('W');
    expect(fileStateLetter('propose_patch')).toBe('P');
  });
});
