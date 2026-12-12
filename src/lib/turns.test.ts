import { describe, expect, it } from 'vitest';
import {
  buildTurns,
  firstAssistantLine,
  findDiffPreview,
  findSnapshotRef,
  formatDuration,
  hasTools,
  lastTs,
  parsePatchPreview,
  parseSnapshotRef,
  roleOf,
  shortId,
  toolsOf,
  turnDuration,
  windowTurns,
  type TurnLine,
} from './turns';

interface L extends TurnLine {
  content?: string;
}

const line = (key: string, type: string, ts: number, tool?: unknown): L => ({
  key,
  type,
  ts,
  ...(tool ? { tool } : {}),
});

describe('roleOf', () => {
  it('kullanıcı ve asistan satırlarını eşler', () => {
    expect(roleOf('user')).toBe('user');
    expect(roleOf('ai')).toBe('assistant');
  });

  it('sys/err/warn sistem sayılır', () => {
    expect(roleOf('sys')).toBe('system');
    expect(roleOf('err')).toBe('system');
    expect(roleOf('warn')).toBe('system');
  });

  it('bilinmeyen tip sistem sayılır', () => {
    expect(roleOf('zzz')).toBe('system');
  });
});

describe('buildTurns', () => {
  it('boş girdi → boş dizi', () => {
    expect(buildTurns([])).toEqual([]);
  });

  it('kullanıcı satırı her zaman yeni tur açar', () => {
    const turns = buildTurns([line('u1', 'user', 1), line('u2', 'user', 2)]);
    expect(turns).toHaveLength(2);
    expect(turns[0].role).toBe('user');
    expect(turns[1].role).toBe('user');
  });

  it('ardışık asistan satırları tek turda toplanır', () => {
    const turns = buildTurns([line('a1', 'ai', 1), line('a2', 'ai', 2)]);
    expect(turns).toHaveLength(1);
    expect(turns[0].role).toBe('assistant');
    expect(turns[0].segments).toHaveLength(2);
  });

  it('ajan değişen asistan satırı yeni tur açar ve etiketi taşır', () => {
    const turns = buildTurns([
      { ...line('a1', 'ai', 1), agentId: 'lead', model: 'm1' },
      { ...line('a2', 'ai', 2), agentId: 'lead', model: 'm1' },
      { ...line('a3', 'ai', 3), agentId: 'reviewer', agentName: 'Reviewer', model: 'm2' },
      { ...line('a4', 'ai', 4), agentId: 'lead', model: 'm1' },
    ]);
    expect(turns).toHaveLength(3);
    expect(turns[0].agentId).toBe('lead');
    expect(turns[1].agentId).toBe('reviewer');
    expect(turns[1].agentName).toBe('Reviewer');
    expect(turns[1].model).toBe('m2');
    // Eski kayıtlar (agentId yok) lead ile aynı grupta kalır.
    const legacy = buildTurns([line('a5', 'ai', 5), { ...line('a6', 'ai', 6), agentId: 'lead' }]);
    expect(legacy).toHaveLength(1);
    // Etiketli araç sonucu başka ajanın turuna karışmaz.
    const tools = buildTurns([
      { ...line('a7', 'ai', 7), agentId: 'reviewer' },
      { ...line('t7', 'sys', 8, { name: 'grep' }), agentId: 'reviewer' },
      { ...line('t8', 'sys', 9, { name: 'delegate' }), agentId: 'lead' },
    ]);
    expect(tools).toHaveLength(2);
    expect(tools[0].agentId).toBe('reviewer');
    expect(tools[1].agentId).toBe('lead');
  });

  it('asistan turu sürerken gelen sistem satırı o turda kalır', () => {
    const turns = buildTurns([line('a1', 'ai', 1), line('e1', 'err', 2), line('a2', 'ai', 3)]);
    expect(turns).toHaveLength(1);
    expect(turns[0].role).toBe('assistant');
    expect(turns[0].segments).toHaveLength(3);
  });

  it('baştaki sistem satırı kendi turunu açar ve biriktirir', () => {
    const turns = buildTurns([line('s1', 'sys', 1), line('s2', 'sys', 2)]);
    expect(turns).toHaveLength(1);
    expect(turns[0].role).toBe('system');
    expect(turns[0].segments).toHaveLength(2);
  });

  it('kullanıcı satırı süren sistem turunu böler', () => {
    const turns = buildTurns([line('s1', 'sys', 1), line('u1', 'user', 2)]);
    expect(turns.map((t) => t.role)).toEqual(['system', 'user']);
  });

  it('ardışık araç satırları tek tools segmentinde toplanır', () => {
    const turns = buildTurns([
      line('a1', 'ai', 1),
      line('t1', 'sys', 2, { name: 'read_file' }),
      line('t2', 'sys', 3, { name: 'grep' }),
      line('t3', 'sys', 4, { name: 'exec' }),
    ]);
    expect(turns).toHaveLength(1);
    const tools = turns[0].segments.filter((s) => s.kind === 'tools');
    expect(tools).toHaveLength(1);
    expect(toolsOf(turns[0])).toHaveLength(3);
  });

  it('araç bloğu metinle bölününce yeni segment açılır', () => {
    const turns = buildTurns([
      line('a1', 'ai', 1),
      line('t1', 'sys', 2, { name: 'read_file' }),
      line('a2', 'ai', 3),
      line('t2', 'sys', 4, { name: 'exec' }),
    ]);
    const tools = turns[0].segments.filter((s) => s.kind === 'tools');
    expect(tools).toHaveLength(2);
  });

  it('araç segmenti anahtarı ilk araç satırından türer', () => {
    const turns = buildTurns([line('t1', 'sys', 1, { name: 'exec' })]);
    const seg = turns[0].segments[0];
    expect(seg.kind).toBe('tools');
    if (seg.kind === 'tools') expect(seg.key).toBe('tools-t1');
  });

  it('tam konuşma akışını beklendiği gibi gruplar', () => {
    const turns = buildTurns([
      line('u1', 'user', 1),
      line('a1', 'ai', 2),
      line('t1', 'sys', 3, { name: 'read_file' }),
      line('a2', 'ai', 4),
      line('u2', 'user', 5),
      line('a3', 'ai', 6),
    ]);
    expect(turns.map((t) => t.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(turns[1].segments.map((s) => s.kind)).toEqual(['line', 'tools', 'line']);
  });

  it('tur anahtarı ilk satırın anahtarıdır', () => {
    const turns = buildTurns([line('u1', 'user', 1), line('a1', 'ai', 2)]);
    expect(turns[0].key).toBe('u1');
    expect(turns[1].key).toBe('a1');
  });

  it('öğe referansları korunur (arama çapası bozulmaz)', () => {
    const a1 = line('a1', 'ai', 1);
    const turns = buildTurns([a1]);
    const seg = turns[0].segments[0];
    expect(seg.kind === 'line' && seg.line).toBe(a1);
  });
});

describe('yardımcılar', () => {
  it('firstAssistantLine ilk ai satırını döndürür', () => {
    const turns = buildTurns([
      line('u1', 'user', 1),
      line('a1', 'ai', 2),
      line('t1', 'sys', 3, { name: 'exec' }),
      line('a2', 'ai', 4),
    ]);
    expect(firstAssistantLine(turns[0])).toBeUndefined();
    expect(firstAssistantLine(turns[1])?.key).toBe('a1');
  });

  it('hasTools araç varlığını bildirir', () => {
    const withTool = buildTurns([line('a1', 'ai', 1), line('t1', 'sys', 2, { name: 'x' })]);
    const without = buildTurns([line('a1', 'ai', 1)]);
    expect(hasTools(withTool[0])).toBe(true);
    expect(hasTools(without[0])).toBe(false);
  });

  it('lastTs son parçanın zaman damgasını verir', () => {
    const turns = buildTurns([
      line('a1', 'ai', 1),
      line('t1', 'sys', 5, { name: 'x' }),
      line('t2', 'sys', 9, { name: 'y' }),
    ]);
    expect(lastTs(turns[0])).toBe(9);
  });

  it('boş turda lastTs tur başlangıcını verir', () => {
    const turns = buildTurns([line('a1', 'ai', 7)]);
    expect(lastTs(turns[0])).toBe(7);
  });
});

describe('turnDuration', () => {
  it('ilk ve son satır arasındaki gerçek aralığı verir', () => {
    const turns = buildTurns([line('a1', 'ai', 1_000), line('t1', 'sys', 4_200, { name: 'x' })]);
    expect(turnDuration(turns[0])).toBe(3_200);
  });

  it('tek satırlık turda 0 döner', () => {
    const turns = buildTurns([line('a1', 'ai', 500)]);
    expect(turnDuration(turns[0])).toBe(0);
  });

  it('zaman damgası geriye giderse negatif süre üretmez', () => {
    const turns = buildTurns([line('a1', 'ai', 9_000), line('t1', 'sys', 1_000, { name: 'x' })]);
    expect(turnDuration(turns[0])).toBe(0);
  });
});

describe('formatDuration', () => {
  it('ölçeklere göre kısaltır', () => {
    expect(formatDuration(0)).toBe('');
    expect(formatDuration(-5)).toBe('');
    expect(formatDuration(Number.NaN)).toBe('');
    expect(formatDuration(420)).toBe('420ms');
    expect(formatDuration(1_000)).toBe('1s');
    expect(formatDuration(1_250)).toBe('1.3s');
    expect(formatDuration(11_000)).toBe('11s');
    expect(formatDuration(65_000)).toBe('1m 05s');
    expect(formatDuration(125_000)).toBe('2m 05s');
  });
});

describe('parsePatchPreview', () => {
  const preview = [
    '--- src/lib/providers/common.ts (önizleme)',
    '@@ -119,2 +119,3 @@',
    '-     const res = await fetch(url, { ...init });',
    '-     if (!res.ok) throw new Error(await res.text());',
    '+     const res = await fetchWithRetry(url, init, { attempts: 2 });',
    '+     if (!res.ok) throw await httpError(res);',
    '+     yield* parseSSE(res.body, { signal, onDelta });',
  ].join('\n');

  it('dosya yolunu ve +/- sayılarını çıkarır', () => {
    const d = parsePatchPreview(preview);
    expect(d).not.toBeNull();
    expect(d!.path).toBe('src/lib/providers/common.ts');
    expect(d!.add).toBe(3);
    expect(d!.del).toBe(2);
  });

  it('satır numarasını hunk başlığından başlatır', () => {
    const d = parsePatchPreview(preview)!;
    const firstAdd = d.rows.find((r) => r.sign === 'add');
    expect(firstAdd?.line).toBe(119);
  });

  it('silinen satırlara numara vermez', () => {
    const d = parsePatchPreview(preview)!;
    expect(d.rows.filter((r) => r.sign === 'del').every((r) => r.line === undefined)).toBe(true);
  });

  it('satır sayısını kırpar ve kalanı hidden olarak sayar', () => {
    const d = parsePatchPreview(preview, 2)!;
    expect(d.rows).toHaveLength(2);
    expect(d.hidden).toBe(3);
  });

  it('önizleme değilse null döner', () => {
    expect(parsePatchPreview('sadece bir çıktı')).toBeNull();
    expect(parsePatchPreview('')).toBeNull();
    expect(parsePatchPreview('--- dosya\n(satır yok)')).toBeNull();
  });

  it('kesme işaretinde durur', () => {
    const d = parsePatchPreview(`${preview}\n…[diff kesildi]`)!;
    expect(d.rows).toHaveLength(5);
  });
});

describe('parseSnapshotRef', () => {
  it('oluşturma çıktısından id ve etiket çıkarır', () => {
    const out = '/// anlık görüntü oluşturuldu: a91c4f2b33aa · 42 dosya · önce-retry';
    const ref = parseSnapshotRef(out, 123)!;
    expect(ref.id).toBe('a91c4f2b33aa');
    expect(ref.label).toBe('önce-retry');
    expect(ref.createdAt).toBe(123);
  });

  it('etiket yoksa boş döner', () => {
    const ref = parseSnapshotRef('/// anlık görüntü oluşturuldu: abc123 · 3 dosya')!;
    expect(ref.id).toBe('abc123');
    expect(ref.label).toBe('');
  });

  it('biçim uymuyorsa null', () => {
    expect(parseSnapshotRef('')).toBeNull();
    expect(parseSnapshotRef('işaret yok')).toBeNull();
    expect(parseSnapshotRef('/// oluşturuldu: ab')).toBeNull();
  });
});

describe('shortId', () => {
  it('başına # ekler ve kırpar', () => {
    expect(shortId('a91c4f2b33aa')).toBe('#a91c4f2');
    expect(shortId('#a91c4f2b33aa', 4)).toBe('#a91c');
  });
});

describe('windowTurns', () => {
  it('listen sonunu korur ve atlanan tur sayısını bildirir', () => {
    const items = Array.from({ length: 250 }, (_, i) => `t${i}`);
    const { visible, hidden } = windowTurns(items, 100);
    expect(hidden).toBe(150);
    expect(visible).toHaveLength(100);
    expect(visible[0]).toBe('t150');
    expect(visible[visible.length - 1]).toBe('t249');
  });

  it('küçük listeyi ve geçersiz pencereyi güvenli taşır', () => {
    const items = ['a', 'b'];
    expect(windowTurns(items, 100)).toEqual({ visible: ['a', 'b'], hidden: 0 });
    expect(windowTurns(items, 0)).toEqual({ visible: ['a', 'b'], hidden: 0 });
    expect(windowTurns([], 50)).toEqual({ visible: [], hidden: 0 });
  });
});

describe('findDiffPreview / findSnapshotRef', () => {
  const patch = ['--- src/a.ts (önizleme)', '@@ -1,1 +1,2 @@', '- eski', '+ yeni', '+ ek'].join(
    '\n',
  );
  const snap = '/// anlık görüntü oluşturuldu: abc123 · streaming-retry';

  const toolLine = (key: string, name: string, output?: string): L =>
    line(key, 'sys', 1, { name, output, status: 'ok', id: key, args: '' });

  it('aynı turda yama ve snapshot birlikte bulunur', () => {
    const lines = [toolLine('t1', 'propose_patch', patch), toolLine('t2', 'create_snapshot', snap)];
    expect(findDiffPreview(lines)?.path).toBe('src/a.ts');
    expect(findSnapshotRef(lines)?.id).toBe('abc123');
  });

  it('snapshot diff kartını gizlemez', () => {
    // Eski hata: son araç snapshot olunca diff kayboluyordu.
    const lines = [toolLine('t1', 'edit_file', patch), toolLine('t2', 'create_snapshot', snap)];
    expect(findDiffPreview(lines)).not.toBeNull();
  });

  it('birden fazla yamada sonuncuyu seçer', () => {
    const second = ['--- src/b.ts (önizleme)', '@@ -1,1 +1,1 @@', '- a', '+ b'].join('\n');
    const lines = [toolLine('t1', 'propose_patch', patch), toolLine('t2', 'propose_patch', second)];
    expect(findDiffPreview(lines)?.path).toBe('src/b.ts');
  });

  it('ilgisiz araçları ve bozuk çıktıyı yok sayar', () => {
    const lines = [
      toolLine('t1', 'read_file', '43 KB'),
      toolLine('t2', 'propose_patch', 'çıktı yok'),
      toolLine('t3', 'create_snapshot', 'biçimsiz'),
    ];
    expect(findDiffPreview(lines)).toBeNull();
    expect(findSnapshotRef(lines)).toBeNull();
  });

  it('araç yoksa null döner', () => {
    expect(findDiffPreview([])).toBeNull();
    expect(findSnapshotRef([])).toBeNull();
  });
});
