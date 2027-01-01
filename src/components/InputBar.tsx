import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useKeyHistory } from '../hooks/useKeyHistory';
import { useT } from '../lib/i18n';
import { filterCommands, type CommandSpec } from '../lib/commands';
import { getModel } from '../lib/providers';
import {
  normalizeThinkingLevel,
  parseThinkingCommand,
  supportedThinkingLevels,
} from '../lib/providers/thinking';
import { useSessionStore } from '../store/session';
import { useSettingsStore } from '../store/settings';
import { Icon } from './icons';
import AgentPresence from './AgentPresence';
import { loadComposerDraft, saveComposerDraft } from '../lib/composerDrafts';
import { useActiveAgentActivity } from '../hooks/useAgentActivity';
import { agentActivityLabelKey, composerPrefixState } from '../lib/agentActivity';
import ModeSelector from './ModeSelector';
import { canChangeAgentMode } from '../lib/engine/agentModes';
import EffortSelector from './EffortSelector';
import ChatModelSelector from './ChatModelSelector';
import { useSessionInsights } from '../hooks/useSessionInsights';
import { composerMetaParts } from '../lib/composerMeta';
import { formatCost, formatTokens } from '../lib/pricing';
import { formatTokensPerSec } from '../lib/liveUsage';
import { useLiveUsageStore } from '../store/liveUsage';
import { listSkills } from '../lib/engine/skills';
import type { AgentMode } from '../types';
import { toast } from '../lib/toast';

interface Props {
  /** Taslaklar oturum bazlı tutulur: geçişte başka oturuma mesaj sızmaz. */
  sessionId?: string | null;
  onSend: (text: string, images: string[]) => void;
  onAbort: () => void;
  onClear: () => void;
  streaming: boolean;
  pendingCount?: number;
  onApprove?: () => void;
  onReject?: () => void;
  /** Dışarıdan odak tetiklemesi (arama kapanınca giriş alanına dönüş vb.). */
  focusRef?: MutableRefObject<(() => void) | null>;
  mode?: AgentMode;
  onModeChange?: (mode: AgentMode) => void;
  /** Model seçicideki "anahtar ekle" satırı ayarları açar. */
  onOpenSettings?: () => void;
  /** Takım sekmesini açar (ekip kurma girişi — dock aksesuar butonu). */
  onOpenTeam?: () => void;
}

const MAX_HEIGHT = 160;
const MAX_IMAGES = 4;
const MAX_DIM = 1568;

/** Görseli küçültüp JPEG data URL yapar (token/maliyet güvenliği). */
function downscaleImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas yok');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch (e) {
        reject(e);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('görsel okunamadı'));
    };
    img.src = url;
  });
}

// Oturum bazlı taslaklar `lib/composerDrafts.ts`'e taşındı: oturum kalıcı
// silindiğinde (`purgeSession`) kaydın da düşmesi gerekiyor.

export default function InputBar({
  sessionId,
  onSend,
  onAbort,
  onClear,
  streaming,
  pendingCount,
  onApprove,
  onReject,
  focusRef,
  mode = 'build',
  onModeChange,
  onOpenSettings,
  onOpenTeam,
}: Props) {
  const t = useT();
  const agentActivity = useActiveAgentActivity();
  const draftKey = sessionId ?? '__no-session__';
  const activeDraftKeyRef = useRef(draftKey);
  const [value, setValueState] = useState(() => loadComposerDraft(draftKey).value);
  const [pending, setPendingState] = useState<string[]>(() => loadComposerDraft(draftKey).pending);
  const setValue = useCallback((next: string | ((prev: string) => string)) => {
    setValueState((prev) => {
      const v = typeof next === 'function' ? next(prev) : next;
      saveComposerDraft(activeDraftKeyRef.current, {
        value: v,
        pending: loadComposerDraft(activeDraftKeyRef.current).pending,
      });
      return v;
    });
  }, []);
  const setPending = useCallback((next: string[] | ((prev: string[]) => string[])) => {
    setPendingState((prev) => {
      const p = typeof next === 'function' ? next(prev) : next;
      saveComposerDraft(activeDraftKeyRef.current, {
        value: loadComposerDraft(activeDraftKeyRef.current).value,
        pending: p,
      });
      return p;
    });
  }, []);
  const [attachErr, setAttachErr] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [cmdIdx, setCmdIdx] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  // ── @skill mention önerisi (Faz 12) — cmd menüsüyle aynı desen ──
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const agentBlocked = agentActivity?.phase === 'awaiting_approval';
  // ── Composer alt bilgi satırı (Faz 3) ──
  // Tek kaynak: `useSessionInsights` (token/maliyet toplamları + bağlam
  // doluluğu). Yeni bir hesap yok; parçalara ayırma `lib/composerMeta.ts`'te
  // (saf, testli). Oturum yoksa çubuk hiç çizilmez.
  const { hasSession, insights, context } = useSessionInsights();
  // Canlı akış hızı: oturum başına ayrı sayaç (throttle'lı store). Akış
  // yokken `null` — alt satırda hız parçası hiç çizilmez.
  const live = useLiveUsageStore((s) => (sessionId ? s.entries[sessionId] : undefined));
  const metaParts = useMemo(
    () =>
      composerMetaParts({
        hasSession,
        totalTokens: insights.totals.tokens.total,
        cost: insights.totals.cost,
        unpricedModels: insights.totals.unpricedModels,
        context,
        diff: insights.diff,
        live: live
          ? {
              tokensPerSec: live.tokensPerSec,
              active: live.active,
              estimated: live.estimated,
            }
          : null,
      }),
    [
      hasSession,
      insights.totals.tokens.total,
      insights.totals.cost,
      insights.totals.unpricedModels,
      context,
      insights.diff,
      live,
    ],
  );
  const { push, move } = useKeyHistory();
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /** Sürükle-bırak derinliği: çocuk elemanlardan geçen dragleave ile titremesin. */
  const dragDepthRef = useRef(0);

  /** Popup yalnızca tek satırlık `'/' + komut adı` yazımında açıktır (boşluk = argüman aşaması). */
  const cmdQuery = useMemo(
    () => (/^\s*\/[^\s]*$/.test(value) ? value.trim().toLowerCase() : null),
    [value],
  );
  const cmdSuggestions = useMemo(
    () => (cmdQuery === null ? [] : filterCommands(cmdQuery)),
    [cmdQuery],
  );
  const cmdOpen = cmdQuery !== null && !dismissed && cmdSuggestions.length > 0;

  // Yeni sorgu → seçim başa döner, kapatma (dismiss) sıfırlanır; sorgu silinip
  // yeniden yazıldığında popup taze davranır.
  useEffect(() => {
    setCmdIdx(0);
    setDismissed(false);
  }, [cmdQuery]);

  /**
   * Faz 12 — `@<kısmi ad>` önerisi. Değerin SONU bu desene uyuyorsa açılır
   * (kelime sınırı: satır başı ya da boşluk/`(` sonrası) — `user@example.com`
   * gibi yazımlarda tetiklenmez. Tamamlama `@isim ` biçiminde boşluk bırakır,
   * böylece çağrı sözdizimi (`skillTokens`) karşılır.
   */
  const mentionQuery = useMemo(() => {
    const m = /(?:^|[\s(])@([a-z0-9-_]*)$/.exec(value);
    return m ? m[1].toLowerCase() : null;
  }, [value]);
  // Skill'ler `/skill refresh` ile registry'ye gelir; sorgu değiştikçe (yani
  // yazdıkça) taze okunur — ayrı store yok.
  const mentionSkills = useMemo(() => {
    if (mentionQuery === null) return [];
    return listSkills().filter((s) => s.name.includes(mentionQuery));
  }, [mentionQuery]);
  const mentionOpen = mentionQuery !== null && !mentionDismissed;
  useEffect(() => {
    setMentionIdx(0);
    setMentionDismissed(false);
  }, [mentionQuery]);
  // Seçili satırı yalnız menü listesinin içinde kaydır (scrollIntoView pencereyi/
  // terminali de kaydırıyordu). menuRef liste kapsayıcısına bağlıdır.
  const scrollOptionIntoView = useCallback((attr: 'data-cmd-i' | 'data-mention-i', idx: number) => {
    const list = menuRef.current;
    const el = list?.querySelector<HTMLElement>(`[${attr}="${idx}"]`);
    if (!list || !el) return;
    const lRect = list.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    if (eRect.top < lRect.top) list.scrollTop -= lRect.top - eRect.top;
    else if (eRect.bottom > lRect.bottom) list.scrollTop += eRect.bottom - lRect.bottom;
  }, []);

  useEffect(() => {
    if (mentionOpen) scrollOptionIntoView('data-mention-i', mentionIdx);
  }, [mentionIdx, mentionOpen, scrollOptionIntoView]);

  useEffect(() => {
    if (cmdOpen) scrollOptionIntoView('data-cmd-i', cmdIdx);
  }, [cmdIdx, cmdOpen, scrollOptionIntoView]);

  /** Tamamlama metni: komut + argüman alanı varsa boşluk bırakılır. */
  const fillOf = useCallback((c: CommandSpec) => `/${c.name}${c.args ? ' ' : ''}`, []);

  const autoresize = useCallback(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
  }, []);

  useEffect(() => {
    autoresize();
  }, [value, autoresize]);

  // Dışarıdan odak: arama kapanınca yazmaya doğrudan devam (Ctrl+F akışı).
  useEffect(() => {
    if (focusRef) focusRef.current = () => areaRef.current?.focus();
  }, [focusRef]);

  /** Efor menüsü kapandıktan sonra yazmaya dön. */
  const focusInput = useCallback(() => {
    requestAnimationFrame(() => areaRef.current?.focus());
  }, []);

  /**
   * Gönderi. Ham metin verilmezse alanın güncel değerini kullanır
   * (popup Enter birleştirmesi güncel state'i beklememesi için override'lı).
   */
  const submit = useCallback(
    (raw?: string) => {
      const text = (raw ?? value).trim();
      if (!text && pending.length === 0) return;
      // Engellenen gönderim sessiz yutulmaz — nedenini bildir, taslak kalsın.
      if (streaming) {
        toast.info(t('input.busy'));
        return;
      }
      if (agentBlocked) {
        toast.info(t('approval.pending'));
        return;
      }
      // `/thinking` (ve takma adları `/effort`…) mesaj olarak gönderilmez.
      // Argüman yoksa menü açılır; `high` gibi geçerli seviye doğrudan uygulanır.
      const thinkingCmd = text ? parseThinkingCommand(text) : null;
      if (thinkingCmd) {
        setValue('');
        setDismissed(true);
        if (!thinkingCmd.arg) {
          setEffortOpen(true);
          requestAnimationFrame(() => areaRef.current?.focus());
          return;
        }
        const sess =
          (sessionId
            ? useSessionStore.getState().sessions.find((s) => s.id === sessionId)
            : null) ?? useSessionStore.getState().getActiveSession();
        if (sess) {
          const settings = useSettingsStore.getState();
          const meta = getModel(sess.model, settings.customModels);
          const supported = supportedThinkingLevels(meta);
          const requested = normalizeThinkingLevel(thinkingCmd.arg);
          if (!requested || !supported.includes(requested)) {
            toast.info(
              t('effort.invalid', {
                value: thinkingCmd.arg,
                levels: supported.join(', '),
              }),
            );
          } else {
            useSessionStore.getState().setSessionThinkingLevel(sess.id, requested);
            toast.info(t('effort.set', { level: requested }));
          }
        }
        requestAnimationFrame(() => areaRef.current?.focus());
        return;
      }
      if (text) push(text);
      setValue('');
      setPending([]);
      setAttachErr(null);
      onSend(text, pending);
      requestAnimationFrame(() => areaRef.current?.focus());
    },
    [value, pending, streaming, agentBlocked, push, onSend, t, setValue, setPending, sessionId],
  );

  /** Öneriden seçim: zorunlu argümanlı komutlar tamamlanır, diğerleri doğrudan gönderilir. */
  const pickCommand = useCallback(
    (c: CommandSpec) => {
      if (c.requiresArg) {
        setValue(fillOf(c));
        requestAnimationFrame(() => {
          const el = areaRef.current;
          if (el) el.selectionStart = el.selectionEnd = fillOf(c).length;
        });
      } else {
        submit(fillOf(c));
      }
      setDismissed(true);
    },
    [fillOf, submit, setValue],
  );

  /**
   * Faz 12 — mention tamamlama: sondaki `@<kısmi ad>` parçasını `@isim `
   * (boşluklu) ile değiştirir. `@` konumu `lastIndexOf` ile bulunur; menü
   * yalnızca değer bu desenle bittiğinde açıldığından sondaki `@` daima
   * mention'ın kendisidir.
   */
  const pickMention = useCallback(
    (name: string) => {
      const at = value.lastIndexOf('@');
      if (at < 0) return;
      const next = `${value.slice(0, at)}@${name} `;
      setValue(next);
      setMentionDismissed(true);
      requestAnimationFrame(() => {
        const el = areaRef.current;
        if (el) el.selectionStart = el.selectionEnd = next.length;
      });
    },
    [value, setValue],
  );

  /**
   * Tek görsel ekleme hattı (Faz 5): buton dosya seçici, panodan yapıştırma
   * ve sürükle-bırak hep buradan geçer — kurallar tek yerde, çift davranış yok.
   * Kurallar: yalnız `image/*`, odaya göre dilim (max 4), ≤1568px JPEG.
   */
  const attachImages = useCallback(
    async (files: FileList | File[] | null) => {
      if (!files || files.length === 0) return;
      setAttachErr(null);
      const room = MAX_IMAGES - pending.length;
      if (room <= 0) {
        setAttachErr(t('input.maxImages', { count: MAX_IMAGES }));
        return;
      }
      const batch = [...files].filter((f) => f.type.startsWith('image/')).slice(0, room);
      if (batch.length === 0) {
        setAttachErr(t('input.onlyImages'));
        return;
      }
      try {
        const urls = await Promise.all(batch.map(downscaleImage));
        setPending((p) => [...p, ...urls].slice(0, MAX_IMAGES));
      } catch {
        setAttachErr(t('input.imageFailed'));
      }
    },
    [pending.length, t, setPending],
  );

  // ── Sürükle-bırak (Faz 5): yalnız dosya sürükleme vurgulanır. ──
  // preventDefault her koşulda yapılır — aksi hâlde webview dosyayı açmaya çalışır;
  // streaming'de buton gizliyken de bırakma yok sayılır.
  const onDragEnter = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      if (!streaming) setDragOver(true);
    },
    [streaming],
  );
  const onDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!streaming) setDragOver(true);
    },
    [streaming],
  );
  const onDragLeave = useCallback(() => {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  }, []);
  const onDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragOver(false);
      if (streaming) {
        setAttachErr(t('input.busy'));
        return;
      }
      void attachImages(e.dataTransfer.files);
    },
    [streaming, attachImages, t],
  );

  const moveHistory = useCallback(
    (dir: 'up' | 'down', current: string) => {
      const next = move(dir, current);
      setValue(next);
      requestAnimationFrame(() => {
        const el = areaRef.current;
        if (el) el.selectionStart = el.selectionEnd = next.length;
      });
    },
    [move, setValue],
  );

  // Oturum değişimi: eski taslağı sakla, yeni oturumunkini yükle (render sırasında
  // ayarlama — boyamadan önce yeniden render edilir, yanıp sönme olmaz).
  if (activeDraftKeyRef.current !== draftKey) {
    saveComposerDraft(activeDraftKeyRef.current, { value, pending });
    activeDraftKeyRef.current = draftKey;
    const loaded = loadComposerDraft(draftKey);
    setValueState(loaded.value);
    setPendingState(loaded.pending);
    setCmdIdx(0);
    setDismissed(false);
    setMentionIdx(0);
    setMentionDismissed(false);
    setAttachErr(null);
    setDragOver(false);
    dragDepthRef.current = 0;
  }

  const canSend = (value.trim().length > 0 || pending.length > 0) && !streaming && !agentBlocked;
  /** Composer önek durumu (saf türetme): agent yokken `❯`, çalışırken halka. */
  const prefixState = composerPrefixState(agentActivity);
  const hasPending = (pendingCount ?? 0) > 0;
  /** Bekleyen onay varken mod değişimi kapalı (engine ile aynı kural). */
  const modeChangeAllowed = canChangeAgentMode(pendingCount ?? 0);
  return (
    <div className="inputbar">
      <AgentPresence activity={agentActivity} />
      <div
        className={`inputbar-inner${dragOver ? ' dropping' : ''}`}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {dragOver && (
          <div className="drop-hint" role="status">
            {t('input.dropHint')}
          </div>
        )}
        {cmdOpen && (
          <div
            id="cmd-menu"
            className="cmd-menu"
            role="listbox"
            aria-label={t('input.slashMenuAria')}
          >
            <div className="cmd-menu-list" ref={menuRef}>
              {cmdSuggestions.map((c, i) => (
                <div
                  key={c.name}
                  id={`cmd-opt-${i}`}
                  data-cmd-i={i}
                  role="option"
                  aria-selected={i === cmdIdx}
                  className={`cmd-item${i === cmdIdx ? ' active' : ''}`}
                  onMouseDown={(e) => {
                    // Alan odaklanmayı korunsun (blur → kapanış yarışını engeller).
                    e.preventDefault();
                    setCmdIdx(i);
                    pickCommand(c);
                  }}
                  onMouseEnter={() => setCmdIdx(i)}
                >
                  <span className="cmd-name">/{c.name}</span>
                  {c.args ? <span className="cmd-args">{c.args}</span> : null}
                  <span className="cmd-desc">{t(c.descKey, c.descParams)}</span>
                </div>
              ))}
            </div>
            <div className="cmd-menu-foot" aria-hidden="true">
              {t('input.cmdHint')}
            </div>
          </div>
        )}
        {mentionOpen && (
          <div
            id="mention-menu"
            className="cmd-menu mention-menu"
            role="listbox"
            aria-label={t('input.mentionAria')}
          >
            <div className="cmd-menu-list" ref={menuRef}>
              {mentionSkills.length > 0 ? (
                mentionSkills.map((s, i) => (
                  <div
                    key={s.name}
                    id={`mention-opt-${i}`}
                    data-mention-i={i}
                    role="option"
                    aria-selected={i === mentionIdx}
                    className={`cmd-item${i === mentionIdx ? ' active' : ''}`}
                    onMouseDown={(e) => {
                      // Alan odaklanmayı korunsun (blur → kapanış yarışını engeller).
                      e.preventDefault();
                      setMentionIdx(i);
                      pickMention(s.name);
                    }}
                    onMouseEnter={() => setMentionIdx(i)}
                  >
                    <span className="cmd-name">@{s.name}</span>
                    {s.source === 'builtin' && (
                      <span className="cmd-badge">{t('input.mentionBuiltin')}</span>
                    )}
                    <span className="cmd-desc">{s.description}</span>
                  </div>
                ))
              ) : (
                <div className="cmd-item">
                  <span className="cmd-desc">
                    {mentionQuery ? t('input.mentionNoMatch') : t('input.mentionEmpty')}
                  </span>
                </div>
              )}
            </div>
            {mentionSkills.length > 0 && (
              <div className="cmd-menu-foot" aria-hidden="true">
                {t('input.mentionHint')}
              </div>
            )}
          </div>
        )}

        <div className={`composer${streaming ? ' is-streaming' : ''}`}>
          {pending.length > 0 && (
            <div className="pending-images">
              {pending.map((url, i) => (
                <span key={i} className="pending-thumb">
                  <img src={url} alt={t('input.imageAlt', { n: i + 1 })} />
                  <button
                    className="pending-remove"
                    title={t('input.removeImage')}
                    aria-label={t('input.removeImageAria', { n: i + 1 })}
                    onClick={() => setPending((p) => p.filter((_, j) => j !== i))}
                  >
                    <Icon name="x" size="sm" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="composer-row">
            {/* Önek: agent çalışırken `❯` yerinde dönen halka belirir.
                Glif gizlenir ama yerde kalır (genişlik korunur → layout
                kayması yok); halka mutlak konumlu, akışı etkilemez.
                Duyuru `AgentPresence` içindeki sr-only canlı bölgededir. */}
            <span
              className={`composer-prefix${prefixState !== 'idle' ? ' is-active' : ''}`}
              data-agent-state={prefixState}
              aria-hidden="true"
            >
              <span className="composer-prefix-glyph">❯</span>
              {prefixState !== 'idle' ? <span className="composer-prefix-ring" /> : null}
            </span>

            <textarea
              ref={areaRef}
              className="inputbar-field"
              value={value}
              rows={1}
              autoFocus
              spellCheck={false}
              autoComplete="off"
              aria-label={t('input.ariaLabel')}
              aria-expanded={cmdOpen || mentionOpen}
              aria-controls={cmdOpen ? 'cmd-menu' : mentionOpen ? 'mention-menu' : undefined}
              aria-activedescendant={
                cmdOpen
                  ? `cmd-opt-${Math.min(cmdIdx, cmdSuggestions.length - 1)}`
                  : mentionOpen && mentionSkills.length > 0
                    ? `mention-opt-${Math.min(mentionIdx, mentionSkills.length - 1)}`
                    : undefined
              }
              placeholder={
                agentActivity
                  ? `${t(agentActivityLabelKey(agentActivity.phase))}…`
                  : streaming
                    ? t('input.placeholderWaiting')
                    : t('input.placeholder')
              }
              onChange={(e) => setValue(e.target.value)}
              onPaste={(e) => {
                // Panoda görsel varsa düz metin yapıştırma yerine görsel hattı
                // çalışır (Faz 5) — streaming'de buton gizliyken de yok sayılır.
                const items = e.clipboardData?.items;
                if (!items) return;
                const imgs: File[] = [];
                for (let i = 0; i < items.length; i++) {
                  const item = items[i];
                  if (item.kind === 'file' && item.type.startsWith('image/')) {
                    const f = item.getAsFile();
                    if (f) imgs.push(f);
                  }
                }
                if (imgs.length === 0) return;
                e.preventDefault();
                if (streaming) {
                  setAttachErr(t('input.busy'));
                  return;
                }
                void attachImages(imgs);
              }}
              onKeyDown={(e) => {
                // IME bestesi sırasında tuşlar uygulamaya sızmasın:
                // Enter göndermesin, ↑↓ geçmişi çağırmasın (Faz 4).
                if (e.nativeEvent.isComposing) return;
                // K2: boş girişte Enter onayla / Esc reddet (döngü kırılmaz).
                // M1: Enter yalnız TEK bekleyende onaylar; çoklu bekleyende
                // toplu onay tuşu yok (kart üzerindeki "Tümünü onayla" kullanılır).
                // Esc de aynı kurala bağlıdır VE açık öneri menüsünü kapatma
                // önceliğini çalmaz: menü açıkken Esc önce menüyü kapatır.
                // Çoklu bekleyende Esc toplu reddetme YAPMAZ — toplu ret karta
                // ait açık "Tümünü reddet" düğmesinden olur (yanlışlıkla basılan
                // Esc tüm işi çöpe atıyordu).
                if (!cmdOpen && !mentionOpen && hasPending && e.key === 'Escape') {
                  e.preventDefault();
                  if ((pendingCount ?? 0) <= 1) onReject?.();
                  else toast.info(t('approval.bulkHint', { count: pendingCount ?? 0 }));
                  return;
                }
                if (!cmdOpen && !mentionOpen && hasPending && value.trim() === '') {
                  if (e.key === 'Enter' && !e.shiftKey && (pendingCount ?? 0) <= 1) {
                    e.preventDefault();
                    onApprove?.();
                    return;
                  }
                }
                // Faz 12 — mention önerisi: açıkken temel girişin tuşlarını devralır.
                if (mentionOpen) {
                  // Eşleşme yoksa yalnız ipucu satırı vardır: gezinme/Seç
                  // yok, yalnız Esc kapatır (Enter normal gönderir).
                  if (mentionSkills.length === 0) {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setMentionDismissed(true);
                      return;
                    }
                  } else {
                    const sel = mentionSkills[Math.min(mentionIdx, mentionSkills.length - 1)];
                    if (e.key === 'ArrowDown' && !e.shiftKey) {
                      e.preventDefault();
                      setMentionIdx((i) => Math.min(i + 1, mentionSkills.length - 1));
                      return;
                    }
                    if (e.key === 'ArrowUp' && !e.shiftKey) {
                      e.preventDefault();
                      setMentionIdx((i) => Math.max(i - 1, 0));
                      return;
                    }
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      pickMention(sel.name);
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setMentionDismissed(true);
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      pickMention(sel.name);
                      return;
                    }
                  }
                }
                // Slash önerisi: açıkken temel girişin tuşlarını devralır.
                if (cmdOpen) {
                  const sel = cmdSuggestions[Math.min(cmdIdx, cmdSuggestions.length - 1)];
                  if (e.key === 'ArrowDown' && !e.shiftKey) {
                    e.preventDefault();
                    setCmdIdx((i) => Math.min(i + 1, cmdSuggestions.length - 1));
                    return;
                  }
                  if (e.key === 'ArrowUp' && !e.shiftKey) {
                    e.preventDefault();
                    setCmdIdx((i) => Math.max(i - 1, 0));
                    return;
                  }
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    setValue(fillOf(sel));
                    setDismissed(true);
                    return;
                  }
                  if (
                    e.key === 'ArrowRight' &&
                    (e.currentTarget.selectionStart ?? 0) === value.length &&
                    (e.currentTarget.selectionEnd ?? 0) === value.length
                  ) {
                    // İmleç sonda: sağa hareket komut tamamlamaya döner (terminal davranışı).
                    e.preventDefault();
                    setValue(fillOf(sel));
                    setDismissed(true);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setDismissed(true);
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    pickCommand(sel);
                    return;
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                } else if (e.key === 'ArrowUp' && !e.shiftKey) {
                  const before = value.slice(0, e.currentTarget.selectionStart ?? 0);
                  if (before.includes('\n')) return;
                  e.preventDefault();
                  moveHistory('up', value);
                } else if (e.key === 'ArrowDown' && !e.shiftKey) {
                  const after = value.slice(e.currentTarget.selectionEnd ?? value.length);
                  if (after.includes('\n')) return;
                  e.preventDefault();
                  moveHistory('down', value);
                } else if (e.key === 'l' && e.ctrlKey) {
                  e.preventDefault();
                  onClear();
                }
              }}
            />
          </div>
          {attachErr ? <div className="composer-note warn-text">{attachErr}</div> : null}

          <div className="composer-bar">
            <div className="composer-tools">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  void attachImages(e.target.files);
                  e.target.value = '';
                }}
              />
              {/* Sıra prototiple aynı: mod → model → efor → görsel ekle.
                  (Efor ürün özelliği; prototipte yok ama düzeni bozmaz.) */}
              {/* Mod değişimi bekleyen onay varken kapalıdır: onay kartı
                  doğduğu moda (run state) aittir, kullanıcı ortada mod
                  değiştirirse onayın hangi modda çalışacağı belirsizleşir.
                  `streaming` kontrolü tek başına yetmez — run geri
                  yüklenemese bile kart DB'den gelebiliyor. */}
              {/* Akış sırasında gizlenmez (düzen kayması + mod görünmezliği);
                  devre dışı kalır — mod sonraki gönderimde geçerli, koşan turda değil. */}
              {onModeChange && (
                <ModeSelector
                  mode={mode}
                  onChange={onModeChange}
                  disabled={!modeChangeAllowed || streaming}
                />
              )}
              {/* Komut kademesi artık burada değil: yalnız Ayarlar → Gelişmiş. */}
              <ChatModelSelector onOpenSettings={onOpenSettings} onDone={focusInput} />
              <EffortSelector
                open={effortOpen}
                onOpenChange={setEffortOpen}
                onDone={focusInput}
                disabled={streaming}
              />
              {!streaming && (
                <button
                  type="button"
                  className="composer-icon-btn"
                  title={t('input.attachTitle', { count: MAX_IMAGES })}
                  aria-label={t('input.addImage')}
                  disabled={pending.length >= MAX_IMAGES}
                  onClick={() => fileRef.current?.click()}
                >
                  <Icon name="plus" size="sm" />
                </button>
              )}
              {/* Ekip kurma girişi — takım pane'ini açar (keşfedilebilirlik:
                  boş ekipte kompakt şerit gizlendiği için buradadır). */}
              {onOpenTeam ? (
                <button
                  type="button"
                  className="composer-icon-btn"
                  title={t('team.setup')}
                  aria-label={t('team.setup')}
                  onClick={onOpenTeam}
                >
                  <Icon name="users" size="sm" />
                </button>
              ) : null}
            </div>

            <div className="composer-actions">
              <span className="composer-hint" aria-hidden="true">
                {t('input.composerHint')}
              </span>
              {streaming ? (
                <button
                  type="button"
                  className="composer-stop"
                  onClick={onAbort}
                  title={t('input.stopTitle')}
                  aria-label={t('input.stop')}
                >
                  <Icon name="square" size="sm" />
                </button>
              ) : (
                <button
                  type="button"
                  className="composer-send"
                  disabled={!canSend}
                  onClick={() => submit()}
                  title={t('input.sendTitle')}
                  aria-label={t('input.send')}
                >
                  <Icon name="arrow-up" size="sm" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Composer alt bilgi satırı — prototip `.composer-meta`.
            Sol: klavye ipuçları · Sağ: bağlam %N · token · maliyet.
            Tüm değerler gerçek türetmelerden (`lib/composerMeta.ts`). */}
        <div className="composer-meta">
          <span className="composer-meta-hints">{t('input.metaHint')}</span>
          {metaParts.length > 0 ? (
            <span className="composer-meta-stats">
              {metaParts.map((part) => {
                if (part.kind === 'diff') {
                  return (
                    <span
                      key="diff"
                      className="meta-item diff"
                      title={t('input.metaDiffHint', { files: part.files })}
                    >
                      <i className="add">+{part.add}</i>
                      <i className="del">−{part.del}</i>
                    </span>
                  );
                }
                if (part.kind === 'context') {
                  return (
                    <span
                      key="ctx"
                      className={`meta-item${part.level !== 'ok' ? ` ${part.level}` : ''}`}
                      title={
                        context
                          ? [
                              t('input.metaContextHint', {
                                used: formatTokens(context.used),
                                window: formatTokens(context.window),
                              }),
                              part.estimated ? t('input.metaContextEstimatedHint') : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : undefined
                      }
                    >
                      {t(part.estimated ? 'input.metaContextEstimated' : 'input.metaContext', {
                        percent: part.percent,
                      })}
                    </span>
                  );
                }
                if (part.kind === 'tokens') {
                  return (
                    <span key="tokens" className="meta-item" title={t('input.metaTokensHint')}>
                      {t('input.metaTokens', { tokens: formatTokens(part.tokens) })}
                    </span>
                  );
                }
                if (part.kind === 'speed') {
                  return (
                    <span
                      key="speed"
                      className={`meta-item speed${part.active ? ' is-live' : ''}${
                        part.estimated ? ' estimated' : ''
                      }`}
                      title={
                        part.estimated
                          ? t('input.metaSpeedEstimatedHint')
                          : t('input.metaSpeedHint')
                      }
                    >
                      {t(part.estimated ? 'input.metaSpeedEstimated' : 'input.metaSpeed', {
                        speed: formatTokensPerSec(part.tokensPerSec),
                      })}
                    </span>
                  );
                }
                return (
                  <b
                    key="cost"
                    className={`meta-item cost${part.partial ? ' partial' : ''}`}
                    title={part.partial ? t('input.metaCostPartialHint') : t('input.metaCostHint')}
                  >
                    {part.partial
                      ? t('input.metaCostPartial', { cost: formatCost(part.cost) })
                      : formatCost(part.cost)}
                  </b>
                );
              })}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
