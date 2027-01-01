import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import MessageLine from './MessageLine';
import ApprovalCard from './ApprovalCard';
import Welcome from './Welcome';
import ChatBackground from './ChatBackground';
import AgentTurn from './agent/AgentTurn';
import TaskHeader from './agent/TaskHeader';
import ToolStream from './agent/ToolStream';
import DiffCard from './agent/DiffCard';
import CheckpointBar from './agent/CheckpointBar';
import type { ExtraLine, Message, Session, TerminalLine, ToolEvent } from '../types';
import { createTimelineModel } from '../lib/timelineModel';
import {
  TURN_WINDOW,
  createTurnsModel,
  formatDuration,
  turnDiffPreview,
  turnDuration,
  windowTurns,
} from '../lib/turns';
import type { DiffPreview } from '../lib/turns';
import type { PendingApproval } from '../lib/engine/approvals';
import { formatApprovalDetail } from '../lib/engine/approvalDetail';
import { approvalAgentLabel } from '../lib/approvalView';
import { execApprovalWarning, isExecAllowed, parseCustomAllowList } from '../lib/engine/policy';
import { commandPolicyLockReason, normalizeCommandPolicy } from '../lib/engine/commandPolicy';
import { useSessionStore } from '../store/session';
import { useSettingsStore } from '../store/settings';
import { useLiveUsageStore } from '../store/liveUsage';
import { averageTokensPerSec, formatTokensPerSec } from '../lib/liveUsage';
import { runningAssistantIds, useTeamActivityStore } from '../store/teamActivity';
import { getModel } from '../lib/providers';
import { findHits, stepHit } from '../lib/search';
import { useCopy } from '../hooks/useCopy';
import { useT } from '../lib/i18n';
import { perfEnabled, perfNow, perfRecordTerminal } from '../lib/perf';
import { Icon } from './icons';

interface Props {
  session: Session | null;
  extras: ExtraLine[];
  clearedBefore: number | null;
  pending?: PendingApproval[];
  /** M1: belirli bir bekleyen çağrıyı onaylar (id'siz = tümü). */
  onApprove?: (id?: string) => void;
  /** M1: belirli bir bekleyen çağrıyı reddeder (id'siz = tümü). */
  onReject?: (id?: string) => void;
  /** Kart üstündeki toplu bar: "Tümünü onayla". */
  onApproveAll?: () => void;
  /** Kart üstündeki toplu bar: "Tümünü reddet". */
  onRejectAll?: () => void;
  /** "Her zaman çalıştır" kutusu (komut metni ile çağrılır). */
  onAlwaysAllow?: (command: string) => void;
  /** /root akışı → Welcome ipucu butonuna aktarılır. */
  onRootCommand?: (arg: string) => void;
  /** Zaman damgası biçimi. */
  clockFormat: '24h' | '12h';
  /** Zaman damgası gösterilsin mi (görünüm ayarı). */
  showTimestamps: boolean;
  /** Arama kapanınca giriş alanına odak döner (Ctrl+F akışının devamı). */
  onFocusInput?: () => void;
  /** Ayarlar modalı açıkken Ctrl+F devre dışı (varsayılan: etkin). */
  searchEnabled?: boolean;
  /** Faz 3: "İncele" → dock'ta Changes sekmesi (App/store köprüsü). */
  onInspectChanges?: () => void;
}

interface ViewLine {
  key: string;
  ts: number;
  type: TerminalLine['type'];
  content: string;
  images?: string[];
  isStreaming?: boolean;
  thinking?: boolean;
  meta?: string;
  reasoning?: string;
  tool?: ToolEvent;
  /** Faz 4: hata satırı "tekrar dene" eylemi (extras'tan taşınır). */
  retry?: () => void;
  /** /help grup başlığı gibi vurgulu satırlar. */
  emphasis?: boolean;
  /** Faz 1: takım ajanı etiketi (worker mesajları). */
  agentId?: string;
  agentName?: string;
  model?: string;
  /**
   * Faz 3: mesajın gerçek token kullanımı (turn altlığında gösterilir).
   * Yalnız assistant mesajlarında dolar.
   */
  usage?: { input: number; output: number; reasoning?: number; total: number };
}

/**
 * Faz 3: mesaj → görünüm satırı önbelleği. Mesaj nesnesi ve akış bayrakları
 * değişmedikçe aynı `ViewLine` referansı döner; `MessageLine` memo'su böylece
 * tamamlanmış mesajların markdown'ını yeniden üretmez.
 */
interface CachedMessageView {
  message: Message;
  streaming: boolean;
  thinking: boolean;
  clockFormat: '24h' | '12h';
  showTimestamps: boolean;
  line: ViewLine;
}

/**
 * Faz 5 deneyi: bu satır sayısından sonra ekran dışı satırlarda
 * `content-visibility: auto` uygulanır. A/B ölçümü için `localStorage`
 * `macrocode-cv=0` ayarı deneyi kapatır (uygulamayı yeniden başlatmak gerekir).
 */
const CV_MIN_LINES = 120;

function cvExperimentEnabled(): boolean {
  try {
    return typeof localStorage === 'undefined' || localStorage.getItem('macrocode-cv') !== '0';
  } catch {
    return true;
  }
}

function formatClock(ts: number, fmt: '24h' | '12h'): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  if (fmt === '12h') {
    const h = d.getHours() % 12 || 12;
    const suffix = d.getHours() < 12 ? 'AM' : 'PM';
    return `${h}:${pad(d.getMinutes())} ${suffix}`;
  }
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCount(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${n}`;
}

function formatUsage(m: Message): string | null {
  if (!m.tokens) return null;
  return `in:${formatCount(m.tokens.input)} · out:${formatCount(m.tokens.output)}`;
}

function toViewLine(
  m: Message,
  streaming: boolean,
  isLast: boolean,
  clockFormat: '24h' | '12h',
  showTimestamps: boolean,
  activeAgentIds?: Set<string>,
): ViewLine {
  const isAssistant = m.role === 'assistant';
  const isUser = m.role === 'user';
  const usage = formatUsage(m);
  // Faz 1: worker'lar aynı anda akabilir → "yazıyor" göstergesi mesaj
  // bazında belirlenir (yalnız son mesaj değil).
  const isActive = (streaming && isLast) || (activeAgentIds?.has(m.id) ?? false);
  // Meta kolonu çok satırlı (sağa hizalı): saat / model / token.
  const meta =
    isUser || isAssistant
      ? [
          showTimestamps ? formatClock(m.timestamp, clockFormat) : '',
          isAssistant && m.model ? m.model : '',
          usage ?? '',
        ]
          .filter(Boolean)
          .join('\n')
      : undefined;
  return {
    key: m.id,
    ts: m.timestamp,
    type: m.role === 'user' ? 'user' : m.role === 'system' ? 'sys' : 'ai',
    content: m.content,
    ...(m.images && m.images.length > 0 ? { images: m.images } : {}),
    ...(m.reasoning ? { reasoning: m.reasoning } : {}),
    ...(m.agentId ? { agentId: m.agentId } : {}),
    ...(m.agentName ? { agentName: m.agentName } : {}),
    ...(isAssistant && m.model ? { model: m.model } : {}),
    isStreaming: isActive && isAssistant && m.content !== '',
    thinking: isActive && isAssistant && m.content === '',
    meta,
    ...(isAssistant && m.tokens
      ? {
          usage: {
            input: m.tokens.input ?? 0,
            output: m.tokens.output ?? 0,
            ...(m.tokens.reasoning ? { reasoning: m.tokens.reasoning } : {}),
            total: (m.tokens.input ?? 0) + (m.tokens.output ?? 0) + (m.tokens.reasoning ?? 0),
          },
        }
      : {}),
  };
}

export default function Terminal({
  session,
  extras,
  clearedBefore,
  pending,
  onApprove,
  onReject,
  onApproveAll,
  onRejectAll,
  onAlwaysAllow,
  onRootCommand,
  clockFormat,
  showTimestamps,
  onFocusInput,
  searchEnabled = true,
  onInspectChanges,
}: Props) {
  const t = useT();
  /**
   * Akış durumu OTURUM bazlıdır: başka bir konuşma akıyorsa bu konuşmada
   * "yazıyor" imleci görünmemeli.
   */
  const streaming = useSessionStore((s) =>
    session?.id ? s.streamingSessions[session.id] === true : false,
  );
  /**
   * Canlı hız: akış sürerken bu oturumun anlık tok/s değeri (throttle'lı
   * store). Seçici akış yokken `null` döner → oturum boştayken terminal her
   * sayaç yayınında yeniden render edilmez.
   */
  const liveSpeed = useLiveUsageStore((s) => {
    const id = session?.id;
    if (!id) return null;
    const entry = s.entries[id];
    if (!entry?.active) return null;
    return entry.tokensPerSec;
  });
  const showThinking = useSettingsStore((s) => s.showThinking);
  /** Kullanıcının ek shell komutları (izin listesi) — "izin listesinde değil"
   *  uyarısını doğru hesaplamak için gerekir. */
  const customAllowList = useSettingsStore((s) => s.customAllowList);
  const customModels = useSettingsStore((s) => s.customModels);
  const extraAllow = useMemo(() => parseCustomAllowList(customAllowList), [customAllowList]);
  /** Komut kademesi: bekleyen komut onayı bu kademede çalışamıyorsa kart kilitli. */
  const commandPolicy = useSettingsStore((s) => normalizeCommandPolicy(s.commandPolicy));
  /** Onay bekleyen araç id'leri — kart "çalışıyor" gibi görünmesin. */
  const pendingIds = useMemo(
    () => new Set((pending ?? []).map((p) => p.call.id)),
    // pending dizisi her render'da yeni olabilir → içerikten türetilmiş anahtar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [(pending ?? []).map((p) => p.call.id).join(',')],
  );
  // Faz 1: aynı oturumda paralel worker'ların hangi mesaja yazdığını izle.
  const teamRuns = useTeamActivityStore((s) => s.runs);
  const activeAgentIds = useMemo(
    () => runningAssistantIds(teamRuns, session?.id ?? ''),
    [teamRuns, session?.id],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [showJump, setShowJump] = useState(false);
  // Faz 3: iskelet ve ViewLine önbellekleri render'lar arasında yaşar.
  const timelineModel = useRef(createTimelineModel()).current;
  const messageViewCache = useRef(new Map<string, CachedMessageView>()).current;
  const renderStartRef = useRef(0);
  // Ölçüm açıkken render başlangıcını yakala (commit sonrası useEffect'te okunur).
  if (perfEnabled()) renderStartRef.current = perfNow();
  const [cvEnabled] = useState(cvExperimentEnabled);

  const view = useMemo<ViewLine[]>(() => {
    if (!session) return [];
    const msgs =
      clearedBefore == null
        ? session.messages
        : session.messages.filter((m) => m.timestamp >= clearedBefore);
    const lastId = msgs[msgs.length - 1]?.id;
    // Faz 3: mesaj iskeleti son mesaj içerik değişiminde O(1) güncellenir;
    // geçici satırlar hafif birleştirme adımında eklenir.
    const timeline = timelineModel.build({
      messages: session.messages,
      extras,
      clearedBefore,
    });

    // Silinen/compaction ile geride kalan kayıtları ara sıra temizle.
    if (messageViewCache.size > session.messages.length + 64) {
      const live = new Set(session.messages.map((m) => m.id));
      for (const id of messageViewCache.keys()) if (!live.has(id)) messageViewCache.delete(id);
    }

    return timeline.map((item): ViewLine => {
      if (item.kind === 'message') {
        const m = item.message;
        const isLast = m.id === lastId;
        const assistant = m.role === 'assistant';
        const isActive = (streaming && isLast) || activeAgentIds.has(m.id);
        const willStream = isActive && assistant && m.content !== '';
        const willThink = isActive && assistant && m.content === '';
        const cached = messageViewCache.get(m.id);
        if (
          cached &&
          cached.message === m &&
          cached.streaming === willStream &&
          cached.thinking === willThink &&
          cached.clockFormat === clockFormat &&
          cached.showTimestamps === showTimestamps
        ) {
          return cached.line;
        }
        const line = toViewLine(m, streaming, isLast, clockFormat, showTimestamps, activeAgentIds);
        messageViewCache.set(m.id, {
          message: m,
          streaming: willStream,
          thinking: willThink,
          clockFormat,
          showTimestamps,
          line,
        });
        return line;
      }
      if (item.kind === 'tool') {
        const tool =
          item.tool.status === 'run' && pendingIds.has(item.tool.id)
            ? { ...item.tool, awaitingApproval: true }
            : item.tool;
        return {
          key: item.key,
          ts: item.ts,
          type: tool.status === 'err' ? 'err' : 'sys',
          content: `${tool.name} ${tool.target ?? tool.args}`,
          tool,
          meta:
            showTimestamps && tool.status === 'err' ? formatClock(item.ts, clockFormat) : undefined,
        };
      }
      const e = item.extra;
      return {
        key: item.key,
        ts: item.ts,
        type: e.type,
        content: e.content,
        ...(e.retry ? { retry: e.retry } : {}),
        ...(e.emphasis ? { emphasis: true } : {}),
        meta:
          showTimestamps && (e.type === 'err' || e.type === 'warn' || e.type === 'user')
            ? formatClock(e.ts, clockFormat)
            : undefined,
      };
    });
  }, [
    session,
    extras,
    clearedBefore,
    streaming,
    clockFormat,
    showTimestamps,
    pendingIds,
    timelineModel,
    messageViewCache,
    activeAgentIds,
  ]);

  // Faz 5: render → commit süresi ve görünüm satırı sayısı `/perf` raporuna girer.
  useLayoutEffect(() => {
    if (renderStartRef.current <= 0) return;
    perfRecordTerminal({
      ms: perfNow() - renderStartRef.current,
      lines: view.length,
      optimized: cvEnabled && view.length >= CV_MIN_LINES,
    });
    renderStartRef.current = 0;
  });

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    setShowJump(false);
    el.scrollTop = el.scrollHeight;
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const stuck = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    stickRef.current = stuck;
    setShowJump(!stuck && el.scrollHeight > el.clientHeight + 40);
  };

  // Yeni onay kartı geldiğinde alta kaydır: kart uzun geçmişin altında
  // görünmez kalıp agent'ın sessizce beklemesine yol açıyordu.
  const prevPendingCountRef = useRef(0);
  useEffect(() => {
    const n = pending?.length ?? 0;
    const prev = prevPendingCountRef.current;
    prevPendingCountRef.current = n;
    if (n > prev && n > 0) scrollToBottom();
  }, [pending, scrollToBottom]);

  // Satırlar değiştikçe (streaming/yeni mesaj) alta yapışmayı korur.
  // Faz 3: kare başına en fazla bir kez ölç/scroll (her delta'da zorunlu
  // layout yerine rAF'a birleştirilir).
  const scrollRafRef = useRef<number | null>(null);
  useEffect(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = scrollRef.current;
      if (!el) return;
      if (stickRef.current) {
        el.scrollTop = el.scrollHeight;
      } else {
        const shouldShow = el.scrollHeight > el.clientHeight + 40;
        setShowJump((prev) => (prev === shouldShow ? prev : shouldShow));
      }
    });
  }, [view]);

  useEffect(
    () => () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    stickRef.current = true;
    setShowJump(false);
    // Faz 3: oturum değişince önbellekler eski oturumun satırlarını tutmasın.
    timelineModel.reset();
    messageViewCache.clear();
  }, [session?.id, timelineModel, messageViewCache]);

  // ── Konuşma içi arama (Ctrl+F): satır bazlı — lib/search.ts saf fonksiyonları ──
  const copy = useCopy();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hitIdx, setHitIdx] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const hits = useMemo(() => {
    // Boş sorguda eşleşme yok: her delta'da tüm satırlar için yeni arama metni
    // kurmak (tool çıktıları 12 KB'a kadar) en pahalı türev işiydi → atla.
    if (!query.trim()) return [];
    return findHits(
      // Araç çıktısı ve reasoning metni de aranabilir olsun (vurgu yine satır bazlı).
      view.map((l) => ({
        key: l.key,
        text: [l.content, l.reasoning ?? '', l.tool?.output ?? '', l.tool?.args ?? '']
          .filter(Boolean)
          .join('\n'),
      })),
      query,
    );
  }, [view, query]);
  // Yazarken satırlar azalabilir (streaming/extras) — indeks güvenli tutulur.
  const curHit = hits.length === 0 ? -1 : Math.min(hitIdx, hits.length - 1);

  const scrollToKey = useCallback((key: string) => {
    const el = scrollRef.current;
    if (!el) return;
    const target = el.querySelector(`[data-line-key="${CSS.escape(key)}"]`);
    if (!(target instanceof HTMLElement)) return;
    // Streaming yapışması arama sırasında kapatılır ki autoscroll yarışmasın.
    stickRef.current = false;
    target.scrollIntoView({ block: 'center' });
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setQuery('');
    setHitIdx(0);
    onFocusInput?.();
  }, [onFocusInput]);

  // Ctrl+F: global yakalanır (giriş alanı odakta bile); ayarlar modalı açıkken pasif.
  useEffect(() => {
    if (!searchEnabled) return;
    const onKey = (e: KeyboardEvent) => {
      // IME bestesi sırasında kısayollar tetiklenmez (Faz 4).
      if (e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchRef.current?.select());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchEnabled]);

  // Oturum değişince arama kapanır (eski oturumun eşleşmeleri anlamsız).
  useEffect(() => {
    setSearchOpen(false);
    setQuery('');
    setHitIdx(0);
  }, [session?.id]);

  // Eşleşme değişimi → aktif satır ortalanır (yazarken ilk eşleşmeye atlar).
  useEffect(() => {
    if (!searchOpen || curHit < 0) return;
    scrollToKey(hits[curHit].key);
  }, [searchOpen, curHit, hits, scrollToKey]);

  /** Satır vurgusu: eşleşen satır `match-hit`, aktif eşleşme `match-current` (O(1) lookup). */
  const hitMap = useMemo(() => {
    const m = new Map<string, 'hit' | 'current'>();
    hits.forEach((h, i) => m.set(h.key, i === curHit ? 'current' : 'hit'));
    return m;
  }, [hits, curHit]);

  const rowMarks = useCallback(
    (key: string): string | undefined => {
      const v = hitMap.get(key);
      return v === 'current' ? 'match-hit match-current' : v === 'hit' ? 'match-hit' : undefined;
    },
    [hitMap],
  );

  // Boş oturum → karşılama ekranı.
  // Görev listesi artık sohbette çizilmez (sağ dock → Özet sekmesinde);
  // bu yüzden boşluk kararı yalnız satır ve onay kuyruğuna bakar.
  // Oturum hiç yoksa da karşılama gösterilir: kapsam geçişi sonrası "oturum
  // yok" sistem satırı yerine temiz bir başlangıç ekranı görünür.
  const isEmpty = (!session || view.length === 0) && (pending ?? []).length === 0;

  // ── Faz 3 — turn gruplama (saf motor) ──
  // Görünüm satırları konuşma turlarına bölünür; içerik/memo/arama bozulmaz.
  const turnsModel = useRef(createTurnsModel<ViewLine>()).current;
  const turns = useMemo(() => turnsModel.build(view), [view, turnsModel]);

  /**
   * Faz 6 — uzun konuşmalarda pencereleme. Son `TURN_WINDOW` turu çizilir;
   * daha eskileri kullanıcı isteğiyle (tek tıkla 100'er tur) eklenir.
   * Oturum değişince pencere sıfırlanır.
   */
  const [visibleTurnCount, setVisibleTurnCount] = useState(TURN_WINDOW);
  const olderHeightRef = useRef<number | null>(null);
  const { visible: visibleTurns, hidden: hiddenTurns } = windowTurns(turns, visibleTurnCount);

  useEffect(() => {
    setVisibleTurnCount(TURN_WINDOW);
    olderHeightRef.current = null;
  }, [session?.id]);

  const showOlder = useCallback(() => {
    olderHeightRef.current = scrollRef.current?.scrollHeight ?? null;
    setVisibleTurnCount((n) => n + TURN_WINDOW);
  }, []);

  //Eklenen eski turlar yukarıya girdiği için aynı görünüm noktasını koru;
  //alta yapışık kullanıcıda ise en sona dön.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const prev = olderHeightRef.current;
    if (!el || prev === null) return;
    olderHeightRef.current = null;
    if (stickRef.current) el.scrollTop = el.scrollHeight;
    else el.scrollTop += el.scrollHeight - prev;
  }, [visibleTurnCount]);

  // Arama eşleşmesi gizli (pencere dışı) turdaysa pencereyi o tura kadar genişlet;
  // genişletme commit olunca hedefe kaydır (önceden scrollToKey sessizce no-op'tu).
  const pendingSearchKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!searchOpen || curHit < 0) return;
    const key = hits[curHit].key;
    const turnIdx = turns.findIndex((turn) =>
      turn.segments.some((seg) =>
        seg.kind === 'line' ? seg.line.key === key : seg.lines.some((l) => l.key === key),
      ),
    );
    if (turnIdx < 0) return;
    const needed = turns.length - turnIdx;
    if (needed > visibleTurnCount) {
      pendingSearchKeyRef.current = key;
      setVisibleTurnCount(needed);
    }
  }, [searchOpen, curHit, hits, turns, visibleTurnCount]);
  useLayoutEffect(() => {
    const key = pendingSearchKeyRef.current;
    if (!key) return;
    pendingSearchKeyRef.current = null;
    scrollToKey(key);
  }, [visibleTurnCount, scrollToKey]);

  // ── Faz 3 — gerçek veriden diff ──
  // Her asistan turu kendi diff kartını taşır; böylece kullanıcı yeni mesaj
  // yazsa da önceki yama önizlemesi kaybolmaz. Kart uydurulmaz; yalnız gerçek
  // araç çıktısı ayrıştırılabilirse çizilir.
  //
  // Snapshot şeridi kaldırıldı (kullanıcı isteği): "snapshot #id · geri
  // alınabilir" ibaresi her turda kalıcı duruyordu. Geri yükleme artık yalnız
  // `/restore <id>` komutuyla yapılır (Snapshot'lar penceresi ve Artifacts
  // paneli isteğe bağlı yollar olarak kalır).
  const turnArtifacts = useMemo(() => {
    const map = new Map<string, { diff: DiffPreview | null }>();
    for (const turn of turns) {
      if (turn.role !== 'assistant') continue;
      // Faz 7 (P0-C): tur nesnesi değişmedikçe tarama yok (WeakMap önbelleği).
      const diff = turnDiffPreview(turn);
      if (diff) map.set(turn.key, { diff });
    }
    return map;
  }, [turns]);

  /**
   * Checkpoint şeridi için bekleyen yama sayısı.
   *
   * Onay bekleyen `propose_patch`/`edit_file` çağrıları gerçek kuyruktan
   * sayılır — prototipteki "2 onay bekliyor" ifadesi buradan gelir.
   */
  const pendingCountForCheckpoint = useMemo(
    () =>
      (pending ?? []).filter((p) => p.call.name === 'propose_patch' || p.call.name === 'edit_file')
        .length,
    [pending],
  );

  /**
   * Kullanıcı avatarı baş harfleri KALDIRILDI (Faz 3): uygulama yerel bir
   * masaüstü uygulaması ve **kullanıcı hesabı yoktur**; oturum adı kullanıcı
   * adı değildir. Prototip de avatar yerine tek karakterlik mono prefix (`❯`)
   * kullanır — `AgentTurn` bunu çizer.
   */

  return (
    <div className="terminal-wrap">
      {/* `key`: boş karşılama → sohbet geçişinde (veya oturum değişiminde)
          katman remount olur, neon giriş ışıması yeniden oynar. */}
      <ChatBackground key={isEmpty ? 'welcome' : `chat-${session?.id ?? 'none'}`} />
      {/* Konuşma içi arama (Ctrl F) — prototip `.searchbar`: terminalin üstünde
          yapışkan şerit. Mantık değişmedi: `lib/search.ts` + stepHit; yalnız
          görünüm mockup'a hizalandı (önceki/sonraki düğmeleri + kapat). */}
      {searchEnabled && searchOpen && (
        <div className="term-search" role="search">
          <Icon name="search" size="sm" className="term-search-icon" />
          <input
            ref={searchRef}
            className="term-search-field"
            type="text"
            value={query}
            spellCheck={false}
            autoComplete="off"
            aria-label={t('terminal.searchAria')}
            placeholder={t('terminal.searchPlaceholder')}
            onChange={(e) => {
              setQuery(e.target.value);
              setHitIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hits.length > 0) {
                e.preventDefault();
                setHitIdx(stepHit(hits, curHit, e.shiftKey ? -1 : 1));
              } else if (e.key === 'Escape') {
                e.preventDefault();
                closeSearch();
              }
            }}
          />
          <span className="term-search-count" aria-live="polite">
            {t('terminal.searchCount', {
              current: hits.length === 0 ? 0 : curHit + 1,
              total: hits.length,
            })}
          </span>
          <button
            className="term-search-nav"
            type="button"
            disabled={hits.length === 0}
            title={t('terminal.searchPrev')}
            aria-label={t('terminal.searchPrev')}
            onClick={() => setHitIdx(stepHit(hits, curHit, -1))}
          >
            <Icon name="chevron-up" size="sm" />
          </button>
          <button
            className="term-search-nav"
            type="button"
            disabled={hits.length === 0}
            title={t('terminal.searchNext')}
            aria-label={t('terminal.searchNext')}
            onClick={() => setHitIdx(stepHit(hits, curHit, 1))}
          >
            <Icon name="chevron-down" size="sm" />
          </button>
          <span className="term-search-hint" aria-hidden="true">
            {t('terminal.searchHint')}
          </span>
          <button
            className="term-search-close"
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={closeSearch}
          >
            <Icon name="x" size="sm" />
          </button>
        </div>
      )}

      <div className="terminal" ref={scrollRef} onScroll={onScroll}>
        {isEmpty ? (
          <Welcome onRootCommand={onRootCommand} />
        ) : (
          <div
            className={`terminal-view${cvEnabled && view.length >= CV_MIN_LINES ? ' terminal-view-cv' : ''}`}
            key={session?.id ?? 'none'}
          >
            {!session && (
              <div className="msg msg-sys">
                <div className="gutter" aria-hidden="true">
                  ·
                </div>
                <div className="body-col">
                  <div className="logline">{t('terminal.noSession')}</div>
                </div>
                <div className="meta-col" />
              </div>
            )}

            {/* Görev başlığı canlı bölge DIŞINDA: streaming sırasında her
                deltada yeniden duyurulmaz (Faz 7 aria-live kuralı). */}
            {session ? (
              <TaskHeader
                session={session}
                pendingCount={(pending ?? []).length}
                clockFormat={clockFormat}
              />
            ) : null}

            <div role="log" aria-live="polite" aria-relevant="additions">
              {hiddenTurns > 0 ? (
                <div className="term-older">
                  <button type="button" className="ghost-btn" onClick={showOlder}>
                    {t('terminal.showOlder', { count: hiddenTurns })}
                  </button>
                </div>
              ) : null}
              {visibleTurns.map((turn, turnIdx) => {
                const marks = turn.segments
                  .flatMap((seg) =>
                    seg.kind === 'line' ? [seg.line.key] : seg.lines.map((l) => l.key),
                  )
                  .map((k) => rowMarks(k))
                  .find(Boolean);

                // Turun metin gövdesi: kopyalama TÜM metin segmentlerini kapsar
                // (araç satırları arasındaki ikinci metin de dahil — yalnız ilk
                // segmenti kopyalamak yanıtı sessizce kırpıyordu).
                const textParts = turn.segments.flatMap((seg) =>
                  seg.kind === 'line' && seg.line.content.trim() ? [seg.line.content] : [],
                );
                const canCopy = textParts.length > 0;
                const copyTextFull = textParts.join('\n\n');
                const retryFn = turn.segments.find(
                  (seg) => seg.kind === 'line' && seg.line.retry,
                ) as { kind: 'line'; line: ViewLine } | undefined;
                const onRetry = retryFn ? retryFn.line.retry : undefined;

                const isLastTurn = turnIdx === visibleTurns.length - 1;
                const artifacts = turnArtifacts.get(turn.key);
                const time = formatClock(turn.ts, clockFormat);

                // Assistant turunda model görünen adı (gerçek oturum modeli).
                // Faz 1: worker turunda kendi modeli, lead turunda oturum modeli.
                const turnModel = turn.model ?? session?.model ?? '';
                const modelName =
                  turn.role === 'assistant'
                    ? (getModel(turnModel, customModels)?.name ?? turnModel)
                    : undefined;

                const footer = (() => {
                  if (turn.role !== 'assistant') return undefined;
                  const usage = turn.segments.reduce<{
                    input: number;
                    output: number;
                    reasoning: number;
                    total: number;
                  }>(
                    (acc, seg) => {
                      if (seg.kind !== 'line' || !seg.line.usage) return acc;
                      return {
                        input: acc.input + seg.line.usage.input,
                        output: acc.output + seg.line.usage.output,
                        reasoning: acc.reasoning + (seg.line.usage.reasoning ?? 0),
                        total: acc.total + seg.line.usage.total,
                      };
                    },
                    { input: 0, output: 0, reasoning: 0, total: 0 },
                  );
                  // Faz 3: turun gerçek süresi (ilk → son satır zaman damgası).
                  // Akış sürerken süre anlamlı değil; yalnız tamamlanmış turda.
                  const isLiveTurn = turn === visibleTurns[visibleTurns.length - 1] && streaming;
                  const duration = isLiveTurn ? 0 : turnDuration(turn);
                  const durationText = formatDuration(duration);
                  // Tamamlanmış turun ortalama hızı: turun üretilen (çıktı +
                  // reasoning) token'ı / süresi. Süre 0 ise hesaplanmaz.
                  const avgSpeed = isLiveTurn
                    ? null
                    : averageTokensPerSec(usage.output + (usage.reasoning ?? 0), duration);
                  // Akış sürerken anlık hız canlı sayaçtan gelir.
                  const speed = isLiveTurn ? liveSpeed : avgSpeed;
                  if (usage.total <= 0 && !durationText && speed === null) return undefined;
                  return (
                    <div className="turn-foot">
                      <div className="turn-usage">
                        {usage.total > 0 ? (
                          <span title={t('turn.usageTitle')}>
                            <Icon name="spark" size="sm" />
                            {t('turn.usage', { tokens: formatCount(usage.total) })}
                          </span>
                        ) : null}
                        {speed !== null && speed > 0 ? (
                          <span
                            className={`turn-speed${isLiveTurn ? ' is-live' : ''}`}
                            title={isLiveTurn ? t('turn.speedLiveTitle') : t('turn.speedAvgTitle')}
                          >
                            <Icon name="activity" size="sm" />
                            {t('turn.speed', { speed: formatTokensPerSec(speed) })}
                          </span>
                        ) : null}
                        {durationText ? (
                          <span title={t('turn.durationTitle')}>
                            <Icon name="clock" size="sm" />
                            {t('turn.duration', { time: durationText })}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })();

                return (
                  <AgentTurn
                    key={turn.key}
                    role={turn.role}
                    time={time}
                    modelName={modelName}
                    agentName={turn.agentName}
                    mode={turn.role === 'assistant' ? (session?.agentMode ?? 'build') : undefined}
                    className={marks}
                    isStreaming={turn.role === 'assistant' && isLastTurn && streaming}
                    canCopy={canCopy}
                    onCopy={canCopy ? () => copy(copyTextFull) : undefined}
                    onRetry={onRetry}
                    footer={footer}
                  >
                    {turn.segments.map((seg) => {
                      if (seg.kind === 'tools') {
                        const toolEvents = seg.lines
                          .map((l) => l.tool)
                          .filter((x): x is ToolEvent => Boolean(x));
                        return (
                          <div key={seg.key} className="turn-tools">
                            <ToolStream tools={toolEvents} />
                          </div>
                        );
                      }

                      const l = seg.line;
                      const lineMarks = rowMarks(l.key);

                      // NOT: araç satırları `buildTurns` tarafından her zaman
                      // `tools` segmentine konur — burada `l.tool` görülmez.
                      return (
                        <MessageLine
                          key={l.key}
                          variant="turn"
                          type={l.type}
                          content={l.content}
                          images={l.images}
                          isStreaming={l.isStreaming}
                          thinking={l.thinking}
                          reasoning={l.reasoning}
                          showThinking={showThinking}
                          onRetry={l.retry}
                          emphasis={l.emphasis}
                          className={lineMarks}
                          dataLineKey={l.key}
                        />
                      );
                    })}

                    {/* Gerçek diff her asistan turunda, yalnız gerçek araç
                      çıktısından ayrıştırılabildiyse çizilir. Snapshot ibaresi
                      (kalıcı "geri alınabilir" şeridi) kaldırıldı: geri yükleme
                      yalnız `/restore <id>` komutuyla yapılır. Bekleyen onay
                      şeridi yalnız son turda gösterilir (kuyruk tekildir). */}
                    {turn.role === 'assistant' && (artifacts || isLastTurn) ? (
                      <>
                        {artifacts?.diff ? (
                          <DiffCard preview={artifacts.diff} onInspect={onInspectChanges} />
                        ) : null}
                        {isLastTurn && pendingCountForCheckpoint > 0 ? (
                          <CheckpointBar
                            pendingPatches={pendingCountForCheckpoint}
                            onInspect={onInspectChanges}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </AgentTurn>
                );
              })}

              {(pending ?? []).length > 1 && (
                <div className="msg msg-warn" key="pending-bulk-bar">
                  <div className="gutter" aria-hidden="true">
                    ⚠
                  </div>
                  <div className="body-col approval-bulk-bar">
                    <span className="muted">
                      {t('approval.bulkHint', { count: (pending ?? []).length })}
                    </span>
                    <button className="btn btn-sm" onClick={onRejectAll}>
                      {t('approval.rejectAll')}
                    </button>
                    <button className="btn btn-primary btn-sm" onClick={onApproveAll}>
                      {t('approval.approveAll')}
                    </button>
                  </div>
                </div>
              )}

              {(pending ?? []).map((p) => {
                // O1 (Faz 4): exec'te komut kırpmadan, cmd + args ayrı gösterilir;
                // yapı gereği kod çalıştıran komutlarda açık uyarı satırı var.
                const isExec = p.call.name === 'exec' || p.call.name === 'exec_readonly';
                const eArgs = p.call.args ?? {};
                const execCmd = typeof eArgs.cmd === 'string' ? eArgs.cmd : '';
                const execArgList = Array.isArray(eArgs.args)
                  ? (eArgs.args as unknown[]).filter((a): a is string => typeof a === 'string')
                  : [];
                const warning = isExec ? execApprovalWarning(execCmd, execArgList) : null;
                // İzin listesinde olmayan komut: onay kartında uyarıyla görünür,
                // kullanıcı onaylarsa çalıştırılır.
                const unlisted = isExec ? !isExecAllowed(execCmd, execArgList, extraAllow) : false;
                // L4: tam argüman görünürlüğü — 240 karakter kırpması kaldırıldı.
                // Helper özet + tam gövdeyi üretir; kart uzun gövdeyi kullanıcı
                // isterse genişletir (exec her zaman tam satır).
                const detail = formatApprovalDetail(p.call, p.baseContent);
                return (
                  <div className="msg msg-warn" key={`pending-${p.id}`}>
                    <div className="gutter" aria-hidden="true">
                      !
                    </div>
                    <div className="body-col">
                      <ApprovalCard
                        callName={String(p.call.name)}
                        detail={detail}
                        warning={warning}
                        unlisted={unlisted}
                        // B2: onayı isteyen ajan etiketi (lead = koordinatör).
                        agentLabel={approvalAgentLabel(p.agentId)}
                        // M1: kısayol ipucu yalnız tek bekleyende görünür
                        // (Enter/Esc artık toplu işlem yapmıyor).
                        showKeys={(pending ?? []).length === 1}
                        onApprove={() => onApprove?.(p.id)}
                        onReject={() => onReject?.(p.id)}
                        onAlways={
                          isExec && onAlwaysAllow
                            ? // O7 düzeltmesi: yalnız komut adı DEĞİL, tam satır
                              // (`git commit -m x`) allowlist'e yazılır. Eskiden
                              // `execCmd` (örn. "git") yazılıyordu → tüm argümanlar
                              // kalıcı olarak onaysız geçer oluyordu.
                              () => onAlwaysAllow(detail.summary)
                            : undefined
                        }
                        // Komut kademesi bu çağrıyı engelliyorsa kart kilitlidir
                        // (`off` → iki araç, `readonly` → exec): onayla da çalışmaz.
                        lockedReason={commandPolicyLockReason(commandPolicy, p.call.name)}
                      />
                    </div>
                    <div className="meta-col" />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {showJump && (
        <button className="jump-latest" onClick={scrollToBottom} title={t('terminal.jumpTitle')}>
          <Icon name="chevron-down" size="sm" />
          {t('terminal.newMessage')}
        </button>
      )}
    </div>
  );
}
