import { describe, expect, it } from 'vitest';
import {
  buildTurns,
  clearDiffPreviewCache,
  createTurnsModel,
  firstAssistantLine,
  findDiffPreview,
  formatDuration,
  hasTools,
  lastTs,
  parsePatchPreview,
  parseSnapshotRef,
  roleOf,
  shortId,
  toolsOf,
  toolDiffPreview,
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

describe('findDiffPreview', () => {
  const patch = ['--- src/a.ts (önizleme)', '@@ -1,1 +1,2 @@', '- eski', '+ yeni', '+ ek'].join(
    '\n',
  );
  const snap = '/// anlık görüntü oluşturuldu: abc123 · streaming-retry';

  const toolLine = (key: string, name: string, output?: string): L =>
    line(key, 'sys', 1, { name, output, status: 'ok', id: key, args: '' });

  it('yamayı snapshot ile aynı turda bulur', () => {
    const lines = [toolLine('t1', 'propose_patch', patch), toolLine('t2', 'create_snapshot', snap)];
    expect(findDiffPreview(lines)?.path).toBe('src/a.ts');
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
  });

  it('araç yoksa null döner', () => {
    expect(findDiffPreview([])).toBeNull();
  });
});

describe('createTurnsModel', () => {
  const line = (key: string, type: string, ts: number, tool?: unknown): L => ({
    key,
    type,
    ts,
    ...(tool ? { tool } : {}),
  });

  it('önek aynıysa turları yeniden kullanır, yalnız kuyruğu ekler', () => {
    const a = line('a', 'user', 1);
    const b = line('b', 'ai', 2);
    const model = createTurnsModel<L>();
    const first = model.build([a, b]);
    const c = line('c', 'ai', 3);
    const second = model.build([a, b, c]);
    // user + ai = 2 tur; ai'ye c eklenir (aynı turda kalır → segment 2).
    expect(second.length).toBe(2);
    expect(second[1].segments.length).toBe(2);
    // Değişmeyen satırlar aynen taşınır (kimlik eşitliği).
    expect(second[0].segments[0]).toBe(first[0].segments[0]);
    expect(second[1].segments[0]).toBe(first[1].segments[0]);
    // Önceki tur nesneleri korunur.
    expect(second[0]).toBe(first[0]);
  });

  it('aynı girdiyle aynı diziyi döndürür (yeniden hesaplama yok)', () => {
    const model = createTurnsModel<L>();
    const lines = [line('a', 'user', 1), line('b', 'ai', 2)];
    const first = model.build(lines);
    const second = model.build(lines);
    expect(second).toBe(first);
  });

  it('önek tutmazsa sıfırdan böler', () => {
    const model = createTurnsModel<L>();
    const mk = (i: number) => line(`x${i}`, 'ai', i);
    model.build([mk(1), mk(2)]);
    // Yeni nesnelerle aynı uzunlukta farklı liste.
    const fresh = [mk(1), mk(3)];
    const out = model.build(fresh);
    expect(out.length).toBe(1);
    expect(out[0].segments.length).toBe(2);
  });

  it('kısa listeye dönüşte (oturum temizliği) sıfırdan böler', () => {
    const model = createTurnsModel<L>();
    model.build([line('a', 'user', 1), line('b', 'ai', 2), line('c', 'ai', 3)]);
    const out = model.build([line('a', 'user', 1)]);
    expect(out.length).toBe(1);
    expect(out[0].segments.length).toBe(1);
  });

  it('buildTurns ile aynı sonucu verir (içerik eşitliği)', () => {
    const lines = [
      line('u1', 'user', 1),
      line('a1', 'ai', 2),
      line('t1', 'sys', 3, { name: 'exec', output: 'ok', id: 't1', args: '' }),
      line('t2', 'sys', 4, { name: 'read_file', output: 'x', id: 't2', args: '' }),
      line('u2', 'user', 5),
    ];
    const model = createTurnsModel<L>();
    // Artımlı: önce tek, sonra kalanlar.
    model.build([lines[0]]);
    const incremental = model.build([lines[0], lines[1], lines[2], lines[3], lines[4]]);
    expect(incremental).toEqual(buildTurns(lines));
  });

  it('Faz 7 (P0-C): streaming — değişen son satırda önceki turlar korunur', () => {
    const u1 = line('u1', 'user', 1);
    const a1 = line('a1', 'ai', 2);
    const t1 = line('t1', 'sys', 3, { name: 'exec', output: 'ok', id: 't1', args: '' });
    const model = createTurnsModel<L>();
    const first = model.build([u1, a1, t1]);
    expect(first.length).toBe(2);
    expect(first[0].segments.length).toBe(1);
    // Streaming: son satırın İÇERİĞİ değişir (yeni nesne, aynı anahtar/ts).
    const t1b: L = { ...t1, tool: { name: 'exec', output: 'ok daha uzun', id: 't1', args: '' } };
    const second = model.build([u1, a1, t1b]);
    expect(second.length).toBe(first.length);
    // Değişmeyen tur (kullanıcı) aynı nesne kalır → AgentTurn memo'su tutar.
    expect(second[0]).toBe(first[0]);
    // Değişmeyen satır nesneleri korunur (yalnız kirlenen tur yeniden kurulur).
    const secondLines = second[1].segments.flatMap((seg) =>
      seg.kind === 'line' ? [seg.line] : seg.lines,
    );
    expect(secondLines[0]).toBe(a1);
    // Yeni içerik doğru yansır.
    const tools = toolsOf(second[1]);
    expect(tools.length).toBe(1);
    expect(tools[0]).toBe(t1b);
    // Sonuç buildTurns ile aynı.
    expect(second).toEqual(buildTurns([u1, a1, t1b]));
  });

  it('Faz 7 (P0-C): kuyruğa yeni tur eklenirken önceki turlar kimliği korur', () => {
    const u1 = line('u1', 'user', 1);
    const a1 = line('a1', 'ai', 2);
    const model = createTurnsModel<L>();
    const first = model.build([u1, a1]);
    const u2 = line('u2', 'user', 3);
    const a2 = line('a2', 'ai', 4);
    const second = model.build([u1, a1, u2, a2]);
    expect(second.length).toBe(4);
    // Kullanıcı turu (önekte biten) aynı nesne kalır; son tur kuyruğa eklenir.
    expect(second[0]).toBe(first[0]);
    expect(second).toEqual(buildTurns([u1, a1, u2, a2]));
  });
});

describe('toolDiffPreview (satır başına WeakMap önbelleği)', () => {
  const patch = ['--- src/a.ts (önizleme)', '@@ -1,1 +1,2 @@', '- eski', '+ yeni', '+ ek'].join(
    '\n',
  );

  it('patch çıktısından +N −M ve satırları üretir', () => {
    clearDiffPreviewCache();
    const preview = toolDiffPreview({ name: 'propose_patch', output: patch });
    expect(preview?.path).toBe('src/a.ts');
    expect(preview?.add).toBe(2);
    expect(preview?.del).toBe(1);
    expect(preview?.rows).toHaveLength(3);
  });

  it('aynı araç nesnesi için yeniden ayrıştırmaz, aynı nesneyi döner', () => {
    clearDiffPreviewCache();
    const tool = { name: 'edit_file', output: patch };
    const first = toolDiffPreview(tool);
    expect(first).not.toBeNull();
    expect(toolDiffPreview(tool)).toBe(first);
  });

  it('çıktısı olmayan (çalışan) satırda null döner', () => {
    expect(toolDiffPreview({ name: 'edit_file' })).toBeNull();
    expect(toolDiffPreview({ name: 'edit_file', output: '' })).toBeNull();
  });

  it('patch aracı olmayan satırda null döner (uydurma yok)', () => {
    expect(toolDiffPreview({ name: 'read_file', output: patch })).toBeNull();
    expect(toolDiffPreview({ name: 'exec', output: patch })).toBeNull();
    expect(toolDiffPreview(null)).toBeNull();
  });

  it('ayrıştırılamayan patch çıktısında null döner', () => {
    expect(toolDiffPreview({ name: 'propose_patch', output: 'çıktı yok' })).toBeNull();
  });

  it('clearDiffPreviewCache sonrası yeniden ayrıştırır (yeni nesne)', () => {
    clearDiffPreviewCache();
    const tool = { name: 'propose_patch', output: patch };
    const first = toolDiffPreview(tool);
    clearDiffPreviewCache();
    const second = toolDiffPreview(tool);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });
});

describe('findDiffPreview önbelleği', () => {
  it('aynı çıktı metni için aynı önizleme nesnesini döndürür', () => {
    clearDiffPreviewCache();
    const patch = ['--- src/a.ts (önizleme)', '@@ -1,1 +1,1 @@', '- a', '+ b'].join('\n');
    const toolLine = (key: string) => ({
      key,
      type: 'sys',
      ts: 1,
      tool: { name: 'propose_patch', output: patch, status: 'ok', id: key, args: '' },
    });
    const first = findDiffPreview([toolLine('t1')]);
    const second = findDiffPreview([toolLine('t2')]);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    clearDiffPreviewCache();
  });
});
