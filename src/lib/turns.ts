/**
 * Faz 3 — Sohbet "turn" yapısı (saf motor).
 *
 * Prototip (`design/UI.html`) sohbeti konuşma turları hâlinde gösterir:
 * her tur bir avatar + başlık + gövde taşır, ardışık araç satırları tek bir
 * "tool stream" bloğunda toplanır.
 *
 * Bu modül **saf** fonksiyonlardır (React/store bağımlılığı yok):
 * `Terminal`'in ürettiği düz `ViewLine` dizisini turn'lere böler. Böylece
 * mevcut zaman çizelgesi/önbellek motoru (timelineModel, MessageLine memo)
 * hiç değişmeden korunur — yalnızca **sunum** katmanı gruplanır.
 *
 * Kural: hiçbir içerik burada değiştirilmez, yalnızca referanslar gruplanır.
 * Arama vurgusu (`match-hit`) satır anahtarları üzerinden çalışmaya devam
 * eder; bu yüzden turn'ler öğe nesnelerini aynen taşır.
 */

/** Gruplanacak satırın asgari şekli (Terminal `ViewLine` ile uyumlu). */
export interface TurnLine {
  key: string;
  ts: number;
  /** `user` | `ai` | `sys` | `err` | `warn` */
  type: string;
  /** Satır bir araç kartı taşıyor mu (`tool` alanı varsa). */
  tool?: unknown;
  /** Faz 1: satırı üreten takım ajanı (lead için `lead`, eski kayıtlarda boş). */
  agentId?: string;
  agentName?: string;
  /** Satırın modeli (takım ajanları farklı model kullanabilir). */
  model?: string;
}

/** Bir tur içindeki parça: normal satır mı, araç akışı mı? */
export type TurnSegment<T extends TurnLine> =
  { kind: 'line'; line: T } | { kind: 'tools'; lines: T[]; key: string };

export type TurnRole = 'user' | 'assistant' | 'system';

export interface Turn<T extends TurnLine> {
  /** Tur anahtarı — ilk satırın anahtarı (kararlı, arama çapası değil). */
  key: string;
  role: TurnRole;
  /** Turun ilk satırının zaman damgası. */
  ts: number;
  /** Turdaki assistant mesajının modeli (varsa). */
  segments: TurnSegment<T>[];
  /**
   * Faz 1: turun takım ajanı. `lead` ve tanımsız aynı kabul edilir; worker
   * değiştiğinde yeni assistant turu açılır (farklı modeller karışmasın).
   */
  agentId?: string;
  agentName?: string;
  model?: string;
}

/** `lead` ile tanımsız aynı gruptadır (eski kayıt uyumluluğu). */
function agentKey(id: string | undefined): string {
  return !id || id === 'lead' ? '' : id;
}

/**
 * Satırın hangi role ait olduğunu belirler.
 *
 * - `user` → kullanıcı turu
 * - `ai` → asistan turu
 * - `sys`/`err`/`warn` → sistem satırı. **Önemli:** bir asistan turu sürerken
 *   gelen sistem satırı (araç hatası, canlı çıktı) o turun içinde kalır; aksi
 *   hâlde her hata satırı yeni bir "sistem turu" açıp görünümü parçalardı.
 *   Tur başlatmamış bir sistem satırı kendi (sistem) turunu açar.
 */
export function roleOf(type: string): TurnRole {
  if (type === 'user') return 'user';
  if (type === 'ai') return 'assistant';
  return 'system';
}

/**
 * Düz satır dizisini konuşma turlarına böler.
 *
 * Kurallar:
 * 1. Kullanıcı satırı **her zaman** yeni tur açar.
 * 2. Asistan satırı yeni asistan turu açar; süren bir asistan turunun içindeki
 *    sistem/araç satırları o turda kalır.
 * 3. Süren tur asistan değilse sistem satırları kendi turlarında birikir.
 * 4. Araç taşıyan ardışık satırlar tek `tools` segmentinde toplanır.
 *
 * `include` verilirse yalnız o satırlar dikkate alınır (arama/süzgeç için).
 */
export function buildTurns<T extends TurnLine>(lines: T[]): Turn<T>[] {
  const turns: Turn<T>[] = [];
  let current: Turn<T> | null = null;
  for (const line of lines) {
    current = pushLine(turns, current, line);
  }
  return turns;
}

/** Tek satırı turlara ekler; gerekirse yeni tur açar. */
function pushLine<T extends TurnLine>(turns: Turn<T>[], current: Turn<T> | null, line: T): Turn<T> {
  const role = roleOf(line.type);

  // Yeni tur gerekiyor mu?
  // - kullanıcı satırı: her zaman
  // - asistan satırı: süren tur asistan değilse **veya ajan değiştiyse**
  // - sistem satırı: yalnız tur yoksa; ama etiketli bir araç sonucu başka
  //   ajanın turuna düşmesin (paralel worker çıktıları karışmasın).
  const agentChanged = agentKey(line.agentId) !== agentKey(current?.agentId);
  const toolAgentChanged =
    role === 'system' && Boolean(line.agentId) && current !== null && agentChanged;
  const needsNew =
    current === null ||
    role === 'user' ||
    toolAgentChanged ||
    (role === 'assistant' && (current.role !== 'assistant' || agentChanged));

  let turn = current;
  if (needsNew) {
    turn = {
      key: line.key,
      role,
      ts: line.ts,
      segments: [],
      ...(line.agentId ? { agentId: line.agentId } : {}),
      ...(line.agentName ? { agentName: line.agentName } : {}),
      ...(line.model ? { model: line.model } : {}),
    };
    turns.push(turn);
  }

  const target = turn as Turn<T>;
  if (line.tool) {
    const last = target.segments[target.segments.length - 1];
    if (last && last.kind === 'tools') {
      (last as { lines: T[] }).lines.push(line);
    } else {
      target.segments.push({ kind: 'tools', lines: [line], key: `tools-${line.key}` });
    }
  } else {
    target.segments.push({ kind: 'line', line });
  }
  return target;
}

/** Son turu, paylaşılan dizileri mutasyona uğratmayacak şekilde kopyalar. */
function cloneTailTurn<T extends TurnLine>(turn: Turn<T>): Turn<T> {
  const segments = turn.segments.map((seg) =>
    seg.kind === 'tools' ? { kind: 'tools' as const, lines: [...seg.lines], key: seg.key } : seg,
  );
  return { ...turn, segments };
}

/**
 * Artımlı turn modeli — delta başına tüm satır listesini baştan bölmek yerine
 * değişmeyen öneki (referans eşitliği) korur ve yalnız kuyruğu ekler.
 *
 * `Terminal` her delta'da yeni bir `view` dizisi üretir ama değişmeyen
 * satırların nesne kimliği `messageViewCache` sayesinde aynı kalır. Önek
 * birebir aynıysa önceki turların tamamı yeniden kullanılır; yalnız son tur
 * (kopyalanarak) açık kalır ve yeni satırlar ona eklenir → O(eklenen satır).
 *
 * Saf motordur: herhangi bir girdi dizisiyle doğru sonuç verir (önek
 * tutmazsa `buildTurns` ile sıfırdan böler).
 */
export function createTurnsModel<T extends TurnLine>() {
  let prevLines: readonly T[] = [];
  let prevTurns: Turn<T>[] = [];
  /** `prevTurns[k]` turunun `prevLines` içindeki ilk satır indeksi. */
  let prevStarts: number[] = [];

  /** Sıfırdan böler ve tur başlangıç indekslerini kaydeder. */
  const rebuildAll = (lines: T[]): Turn<T>[] => {
    const turns: Turn<T>[] = [];
    const starts: number[] = [];
    let current: Turn<T> | null = null;
    for (let i = 0; i < lines.length; i++) {
      const before = turns.length;
      current = pushLine(turns, current, lines[i]);
      if (turns.length !== before) starts.push(i);
    }
    prevLines = lines;
    prevTurns = turns;
    prevStarts = starts;
    return turns;
  };

  return {
    build(lines: T[]): Turn<T>[] {
      if (prevLines.length === 0 || lines.length < prevLines.length) return rebuildAll(lines);
      // En uzun ortak önek (referans eşitliği).
      let p = 0;
      while (p < prevLines.length && lines[p] === prevLines[p]) p++;

      // Tamamen aynı girdi: hiçbir şey hesaplanmaz.
      if (p === prevLines.length && lines.length === prevLines.length) return prevTurns;

      // Faz 7 (P0-C): önek korunur, **kirlenen turdan** itibaren yeniden bölünür.
      //
      // Önceden `p !== prevLines.length` olduğunda (yani streaming'de son
      // satırın içeriği her deltada değiştiğinde) tüm liste baştan bölünüyordu
      // → delta başına O(satır). Artık p'nin öncesinde biten turlar aynen
      // korunur (kimlik eşitliği → `AgentTurn`/`MessageLine` memo'su tutar);
      // yalnız p'yi içeren tur ve sonrası yeniden kurulur.
      let keep = 0;
      while (keep < prevStarts.length) {
        const start = prevStarts[keep];
        const end = keep + 1 < prevStarts.length ? prevStarts[keep + 1] : prevLines.length;
        // Tur p'den sonra başlıyorsa ya da p'yi içeriyorsa korunmaz.
        if (start >= p || end > p) break;
        keep += 1;
      }

      // Saf ekleme (önek tamamen aynı): son tur kopyalanıp kuyruk eklenir.
      if (p === prevLines.length && prevStarts.length > 0) {
        const turns = prevTurns.slice();
        const starts = prevStarts.slice();
        let current: Turn<T> | null = cloneTailTurn(turns[turns.length - 1]);
        turns[turns.length - 1] = current;
        for (let i = p; i < lines.length; i++) {
          const before = turns.length;
          current = pushLine(turns, current, lines[i]);
          if (turns.length !== before) starts.push(i);
        }
        prevLines = lines;
        prevTurns = turns;
        prevStarts = starts;
        return turns;
      }

      // Önek karşılaştırması yapılamıyorsa (hiç tur yok) sıfırdan böl.
      if (prevStarts.length === 0) return rebuildAll(lines);

      // Korunan turlardan sonrası: kirlenen turun başından itibaren yeniden kur.
      const from = keep < prevStarts.length ? prevStarts[keep] : p;
      const turns = prevTurns.slice(0, keep);
      const starts = prevStarts.slice(0, keep);
      let current: Turn<T> | null = null;
      for (let i = from; i < lines.length; i++) {
        const before = turns.length;
        current = pushLine(turns, current, lines[i]);
        if (turns.length !== before) starts.push(i);
      }
      prevLines = lines;
      prevTurns = turns;
      prevStarts = starts;
      return turns;
    },
  };
}

/**
 * Bir turun araç satırlarını tek listede döndürür (tool stream özeti için).
 * Tur içinde araç yoksa boş dizi.
 */
export function toolsOf<T extends TurnLine>(turn: Turn<T>): T[] {
  const out: T[] = [];
  for (const seg of turn.segments) {
    if (seg.kind === 'tools') out.push(...seg.lines);
  }
  return out;
}

/** Turun ilk assistant satırını (metin gövdesi) döndürür. */
export function firstAssistantLine<T extends TurnLine>(turn: Turn<T>): T | undefined {
  for (const seg of turn.segments) {
    if (seg.kind === 'line' && seg.line.type === 'ai') return seg.line;
  }
  return undefined;
}

/** Turda araç akışı var mı? (tool stream bloğu çizilsin mi) */
export function hasTools<T extends TurnLine>(turn: Turn<T>): boolean {
  return turn.segments.some((s) => s.kind === 'tools');
}

/** Turun son satırının zaman damgası (turn altlığındaki süre için). */
export function lastTs<T extends TurnLine>(turn: Turn<T>): number {
  const seg = turn.segments[turn.segments.length - 1];
  if (!seg) return turn.ts;
  return seg.kind === 'line' ? seg.line.ts : seg.lines[seg.lines.length - 1].ts;
}

/**
 * Turun gerçek süresi (ms) — ilk satırın zamanından son satırın zamanına.
 *
 * Prototip tur altlığında süre gösterir ("11 sn"). Buradaki değer **gerçek**
 * mesaj zaman damgalarından türetilir; hiçbir süre uydurulmaz.
 *
 * Kurallar:
 * - Tek satırlık turda süre 0'dır (ölçülecek aralık yok).
 * - Zaman damgaları geriye giderse (bozuk kayıt) 0 döner — negatif süre yok.
 */
export function turnDuration<T extends TurnLine>(turn: Turn<T>): number {
  const end = lastTs(turn);
  const delta = end - turn.ts;
  return Number.isFinite(delta) && delta > 0 ? delta : 0;
}

/**
 * Süreyi tur altlığı biçimine çevirir (`1.2s`, `11s`, `1m 05s`).
 *
 * Saf ve dilden bağımsızdır (birim kısaltmaları evrenseldir); `0` → `''`
 * (gösterilecek süre yok).
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 10) return `${sec.toFixed(1).replace(/\.0$/, '')}s`;
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${s < 10 ? `0${s}` : s}s`;
}

/* ══════════════════════════════════════════════════════════════════
   Gerçek veriden kart çıkarımı (diff + checkpoint)
   ══════════════════════════════════════════════════════════════════ */

export type DiffSign = 'add' | 'del' | 'ctx';

export interface DiffRow {
  sign: DiffSign;
  /** Yeni dosyadaki satır numarası (ctx/add); silinen satırda eski numara. */
  line?: number;
  text: string;
}

export interface DiffPreview {
  /** Gösterilecek dosya adı (`--- path` başlığından). */
  path: string;
  add: number;
  del: number;
  rows: DiffRow[];
  /** Kırpma nedeniyle gösterilmeyen satır sayısı. */
  hidden: number;
}

/**
 * `makePreview` (patch.ts) çıktısını yapısal diff satırlarına çevirir.
 *
 * Girdi biçimi üretimde sabittir:
 *   `--- <path> (önizleme)`
 *   `@@ -a,n +b,m @@`
 *   `- satır` / `+ satır`
 *
 * Araç çıktısı **gerçek** patch önizlemesidir; hiçbir satır uydurulmaz.
 * Ayrıştırılamazsa `null` döner (kart çizilmez).
 */
export function parsePatchPreview(output: string, maxRows = 12): DiffPreview | null {
  if (!output || !output.trim()) return null;
  const lines = output.replace(/\r\n/g, '\n').split('\n');
  const headIdx = lines.findIndex((l) => l.startsWith('--- '));
  const hunkIdx = lines.findIndex((l) => l.startsWith('@@'));
  if (headIdx < 0 || hunkIdx < 0) return null;

  const path = lines[headIdx]
    .slice(4)
    .replace(/\s*\(.*\)\s*$/, '')
    .trim();
  if (!path) return null;

  // Hunk başlığından yeni dosya başlangıç numarası: `+b,m`.
  const hunk = /\+(\d+)(?:,(\d+))?/.exec(lines[hunkIdx]);
  let nextLine = hunk ? Number(hunk[1]) : undefined;

  const rows: DiffRow[] = [];
  let add = 0;
  let del = 0;
  let hidden = 0;

  for (let i = hunkIdx + 1; i < lines.length; i++) {
    const raw = lines[i];
    if (raw.startsWith('…[diff')) break;
    if (raw.startsWith('///')) break;
    if (raw === '') continue;
    const signChar = raw[0];
    if (signChar !== '+' && signChar !== '-') continue;
    const text = raw.slice(1).replace(/^ /, '');
    if (signChar === '+') {
      add++;
      if (rows.length < maxRows) {
        rows.push(
          nextLine !== undefined ? { sign: 'add', line: nextLine++, text } : { sign: 'add', text },
        );
      } else hidden++;
    } else {
      del++;
      // Silinen satır yeni dosyada bulunmaz → satır numarası gösterilmez.
      if (rows.length < maxRows) rows.push({ sign: 'del', text });
      else hidden++;
    }
  }

  if (rows.length === 0) return null;
  return { path, add, del, rows, hidden };
}

/** Snapshot kimliği biçimi (`#a91c4f2` ya da `a91c4f2`). */
export interface SnapshotRef {
  id: string;
  label: string;
  createdAt: number;
}

/**
 * Araç çıktısından snapshot referansını çıkarır.
 *
 * `toolCreateSnapshot` çıktısı: `/// anlık görüntü oluşturuldu: <id> · <n> dosya · <label>`
 * (`tool.snapshotCreated` i18n anahtarı — diller arasında yalnız sözcükler
 * değişir, `id` konumu korunur). Bu yüzden **desen** dilden bağımsız aranır:
 * `:` sonrasındaki ilk `·`-ayrılmış parça id'dir.
 */
export function parseSnapshotRef(output: string, createdAt = 0): SnapshotRef | null {
  if (!output) return null;
  const marker = output.indexOf(':');
  if (marker < 0) return null;
  const parts = output
    .slice(marker + 1)
    .split('·')
    .map((p) => p.trim());
  const id = parts[0];
  if (!id || /\s/.test(id) || id.length < 4) return null;
  const label = parts.length > 2 ? parts[parts.length - 1] : '';
  return { id, label, createdAt };
}

/** Kısa snapshot kimliği (`#a91c4f2` — prototip biçimi). */
export function shortId(id: string, len = 7): string {
  const clean = id.replace(/^#/, '');
  return `#${clean.slice(0, len)}`;
}

/**
 * Turdaki **son** yama önizlemesini bulur.
 *
 * `parsePatchPreview` yalnız `propose_patch`/`edit_file` çıktısını anlar.
 * Tarama geriye doğrudur: aynı turda sonradan başka araçlar (ör.
 * `create_snapshot`) çalışsa bile diff kartı kaybolmaz.
 */
export function findDiffPreview<T extends TurnLine>(lines: readonly T[]): DiffPreview | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const tool = lines[i].tool as { name?: string; output?: string } | null | undefined;
    if (!tool?.output) continue;
    if (tool.name !== 'propose_patch' && tool.name !== 'edit_file') continue;
    const preview = parsePatchPreviewCached(tool.output);
    if (preview) return preview;
  }
  return null;
}

/**
 * `parsePatchPreview` sonucu için sınırlı önbellek.
 *
 * Aynı yama çıktısı (`tool.output`) her delta'da yeniden ayrıştırılıyordu:
 * `findDiffPreview` tüm asistan turlarını geriye doğru tarar ve her turda
 * çıktı metnini baştan parse eder. Çıktı bir kez yazılıp sabit kaldığı için
 * (araç tamamlandığında), içerik anahtarı güvenli bir önbellek anahtarıdır.
 * Boş/`null` sonuç da önbelleklenir (parse edilemeyen çıktı her seferinde
 * yeniden taranmasın).
 */
const DIFF_CACHE_MAX = 200;
const diffCache = new Map<string, DiffPreview | null>();

export function parsePatchPreviewCached(output: string): DiffPreview | null {
  const hit = diffCache.get(output);
  if (hit !== undefined) return hit;
  const parsed = parsePatchPreview(output);
  // Boyut sınırı: FIFO benzeri kaba tahliye (Map ekleme sırasını korur).
  if (diffCache.size >= DIFF_CACHE_MAX) {
    const oldest = diffCache.keys().next().value;
    if (oldest !== undefined) diffCache.delete(oldest);
  }
  diffCache.set(output, parsed);
  return parsed;
}

/**
 * Faz 7 (P0-C) — araç satırı başına diff önbelleği (kimlik eşitliğine dayanır).
 *
 * `Terminal` her delta'da görünüm satırlarını yeniden kurar, `createTurnsModel`
 * değişmeyen satır **nesnelerini** korur (`messageViewCache` sayesinde). Son
 * turun nesnesi her delta'da klonlandığı için önbellek turda değil **satırda**
 * tutulur: bir araç satırının içeriği ancak yeni bir nesneyle değişir, bu
 * yüzden satır kimliği güvenli anahtardır.
 */
let toolDiffCache = new WeakMap<object, DiffPreview | null>();

/** Önizleme üretebilen araçlar (patch/generate diff). */
export const PATCH_TOOL_NAMES = ['propose_patch', 'edit_file'] as const;

export function isPatchTool(name: string | undefined): boolean {
  return name === 'propose_patch' || name === 'edit_file';
}

/**
 * Tek bir araç satırının **kendi** diff önizlemesi.
 *
 * `parsePatchPreview` yalnız `propose_patch`/`edit_file` çıktısını anlar ve
 * diğer araçlarda `null` döner — burada uydurma yok, ayrıştırılamayan çıktı
 * için `null` kalır. Böylece bir turda birden çok dosya düzenlense her satır
 * kendi `+N −M` sayısını ve kendi diff panelini taşır.
 *
 * Önbellek: araç satırı nesnesi kimliği (`ToolEvent`) → sonuç. Terminal her
 * delta'da görünüm satırlarını yeniden kurar, değişmeyen araç satırlarının
 * nesnesi korunur → streaming'de yeniden ayrıştırma olmaz.
 */
export function toolDiffPreview(
  tool: { name?: string; output?: string } | null | undefined,
  cacheKey?: object,
): DiffPreview | null {
  if (!tool || !tool.output || !isPatchTool(tool.name)) return null;
  // Anahtar: çağıranın verdiği kararlı nesne (örn. SQLite mesajı) ya da araç
  // nesnesinin kendisi. `output` içerik olarak ayrıştırma önbelleğine de girer.
  const key = cacheKey ?? (tool as unknown as object);
  const hit = toolDiffCache.get(key);
  if (hit !== undefined) return hit;
  const preview = parsePatchPreviewCached(tool.output);
  toolDiffCache.set(key, preview);
  return preview;
}

/** Yalnız test için: diff önbelleğini boşalt. */
export function clearDiffPreviewCache(): void {
  diffCache.clear();
  toolDiffCache = new WeakMap<object, DiffPreview | null>();
}

/** Bir karede çizilen azami tur sayısı (uzun konuşma penceresi). */
export const TURN_WINDOW = 100;

/**
 * Faz 6 — uzun konuşmalarda tur penceresi (saf).
 *
 * Son `count` tur döner; kaç tura atlandığı `hidden` ile bildirilir. `count`
 * listeden büyük/geçersizse liste bütün olarak döner — dar kalmış taşma yok.
 */
export function windowTurns<T>(
  items: readonly T[],
  count: number,
): {
  visible: T[];
  hidden: number;
} {
  if (!Number.isFinite(count) || count <= 0 || items.length <= count) {
    return { visible: [...items], hidden: 0 };
  }
  return { visible: [...items].slice(items.length - count), hidden: items.length - count };
}
