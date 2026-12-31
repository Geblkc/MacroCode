import { memo, useEffect, useRef, useState } from 'react';
import { createMarkdownRenderer, type MarkdownRenderer } from '../lib/markdown';
import { stripSysMarks } from '../lib/sysMarks';
import type { LineType } from '../types';
import { useT } from '../lib/i18n';
import { useResolvedImages } from '../hooks/useResolvedImages';
import { Icon } from './icons';

interface Props {
  type: LineType;
  content: string;
  images?: string[];
  isStreaming?: boolean;
  thinking?: boolean;
  meta?: string;
  reasoning?: string;
  showThinking?: boolean;
  /** Mesaj eylemleri (kopyala / yeniden üret). */
  onCopy?: (text: string) => void;
  /** Faz 4: hata satırında "tekrar dene" (aynı girdiyi yeniden gönderir). */
  onRetry?: () => void;
  /** Satır arama vurgusu (Terminal ekler: match-hit / match-current). */
  className?: string;
  /** /help grup başlığı gibi vurgulu sistem satırı. */
  emphasis?: boolean;
  /** Arama kaydırma hedefi için DOM çapası (`data-line-key`). */
  dataLineKey?: string;
  /**
   * Faz 3 — turn içi görünüm: sol gutter sütunu ve sağ meta sütunu çizilmez
   * (avatar/başlık/altlık `AgentTurn` tarafından sağlanır). Varsayılan: `row`.
   */
  variant?: 'row' | 'turn';
}

/**
 * Faz 4: streaming sırasında markdown render'ı en fazla ~50ms'de bir yapılır
 * (her delta'da tam parse değil); akış bitince anlık senkronlanır.
 *
 * Faz 3: uzun yanıtlarda tam parse maliyeti içerikle birlikte büyür; pencere
 * kademeli olarak genişletilir (yine de saniyede ≥6 güncelleme kalır).
 */
const STREAM_RENDER_MS = 20;

function streamRenderDelay(length: number): number {
  if (length > 24_000) return 160;
  if (length > 8_000) return 100;
  return STREAM_RENDER_MS;
}

// user/ai prefixleri burada eklenir; sys/err/warn icerigi isaretini tasir.
const PREFIX: Record<LineType, string> = {
  user: '❯',
  ai: '◆',
  sys: '',
  err: '',
  warn: '',
};

function MessageLineInner({
  type,
  content,
  images,
  isStreaming,
  thinking,
  meta,
  reasoning,
  showThinking,
  onCopy,
  onRetry,
  className,
  emphasis,
  dataLineKey,
  variant = 'row',
}: Props) {
  const t = useT();
  // Faz 10: `images` referans (`img:<hash>`) taşıyabilir → görüntülemeden
  // önce data URL'ye çözülür (bellekte base64 tutulmaz).
  const resolvedImages = useResolvedImages(images);
  const mdRef = useRef<HTMLDivElement>(null);
  const compact = variant === 'turn';
  // Kök satır sınıfı: satır varyantında `msg msg-<tip>`, turn varyantında sade
  // blok (`turn-line`). Arama vurgu sınıfı (`match-hit`) her iki varyantta da
  // aynı şekilde eklenir — `Terminal` üzerinden gelir.
  const rootClass = compact
    ? `turn-line turn-line-${type}${emphasis ? ' help-group' : ''}${className ? ` ${className}` : ''}`
    : `msg msg-${type}${emphasis ? ' help-group' : ''}${className ? ` ${className}` : ''}`;

  // ── Kopyalama geri bildirimi ──
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(id);
  }, [copied]);

  const handleCopy = () => {
    if (!onCopy) return;
    onCopy(content);
    setCopied(true);
  };

  // ── Faz 4: stream throttle (trailing-edge) ──
  // İçerik her delta'da değişir; render yalnız STREAM_RENDER_MS gecikmeyle yapılır.
  const [rendered, setRendered] = useState(content);
  const latestRef = useRef(content);
  const lastRenderRef = useRef(0);
  latestRef.current = content;

  useEffect(() => {
    if (!isStreaming) {
      // Akış bitti (veya hiç başlamadı) → içerik anlık yansır (eşitse yarışır).
      setRendered((prev) => (prev === content ? prev : content));
      return;
    }
    const wait = Math.max(
      0,
      streamRenderDelay(content.length) - (Date.now() - lastRenderRef.current),
    );
    const id = window.setTimeout(() => {
      lastRenderRef.current = Date.now();
      setRendered(latestRef.current);
    }, wait);
    return () => window.clearTimeout(id);
  }, [content, isStreaming]);

  /**
   * Faz 7 (P1-A) — blok bazlı artımlı markdown.
   *
   * Önceden her render'da `host.replaceChildren()` + tam `renderMarkdown`
   * yapılıyordu: uzun yanıtta kod blokları ve highlight dahil her blok sıfırdan
   * kuruluyordu. Artık yalnız değişen kuyruk (son blok) yeniden kurulur,
   * tamamlanmış blokların DOM düğümleri yerinde kalır.
   */
  const mdRendererRef = useRef<MarkdownRenderer | null>(null);
  const mdHostRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (type !== 'ai' || thinking || !mdRef.current) return;
    const host = mdRef.current;
    // `thinking` true → false geçişinde host DOM yeniden yaratılır: eski
    // düğüm önbelleği geçersizdir, renderer sıfırlanır.
    if (!mdRendererRef.current || mdHostRef.current !== host) {
      mdRendererRef.current = createMarkdownRenderer(host.ownerDocument);
      mdHostRef.current = host;
      host.replaceChildren();
    }
    mdRendererRef.current.render(rendered, host);
  }, [type, rendered, thinking]);

  // Unmount: renderer önbelleği bırakılır (satır başına DOM referansı tutmasın).
  useEffect(
    () => () => {
      mdRendererRef.current?.reset();
      mdRendererRef.current = null;
    },
    [],
  );

  const showReasoning = type === 'ai' && showThinking !== false && !!reasoning?.trim();

  // sys/err/warn satırları kendi gövde biçimini taşır.
  // İşaret içerikte gelir; gövdeden ayıklanır. Gutter'da `///` yerine sade bir
  // nokta (sistem) / `✗` (hata) / `!` (uyarı) durur: sistem satırı hâlâ
  // asistan metninden ayrışır ama ekranda `///` görünmez.
  if (type === 'sys' || type === 'err' || type === 'warn') {
    const prefix = type === 'err' ? '✗' : type === 'warn' ? '!' : '·';
    const body = stripSysMarks(content);
    const inner = (
      <>
        <div className={type === 'sys' ? 'logline' : `log-${type}`}>{body}</div>
        {type === 'err' && onRetry && (
          <button type="button" className="retry-btn" onClick={onRetry}>
            <Icon name="refresh" size="sm" />
            <span>{t('message.retry')}</span>
          </button>
        )}
      </>
    );
    // Turn varyantı: gutter/meta sütunları yok, işaret satır içinde küçük bir
    // rozet olarak durur (turn zaten kendi başlığını taşır).
    if (compact) {
      return (
        <div className={rootClass} data-line-key={dataLineKey}>
          <span className="turn-line-mark" aria-hidden="true">
            {prefix}
          </span>
          <div className="body-col">{inner}</div>
        </div>
      );
    }
    return (
      <div className={rootClass} data-line-key={dataLineKey}>
        <div className="gutter" aria-hidden="true">
          {prefix}
        </div>
        <div className="body-col">{inner}</div>
        {meta ? <div className="meta-col">{meta}</div> : <div className="meta-col" />}
      </div>
    );
  }

  const bodyInner = (
    <>
      {showReasoning && (
        <details className="reasoning">
          <summary>
            <Icon name="spark" size="sm" />
            {t('message.thinking')}
            <Icon name="chevron-down" size="sm" className="chev" />
          </summary>
          <pre className="reasoning-body">{reasoning}</pre>
        </details>
      )}

      {type === 'ai' ? (
        thinking ? (
          <span className="thinking">
            <span className="thinking-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="sr-only">{t('message.thinking')}</span>
          </span>
        ) : (
          <div ref={mdRef} className={`card-ai${isStreaming ? ' streaming' : ''}`} />
        )
      ) : (
        <div className="card-user">{content}</div>
      )}

      {resolvedImages.some((src) => src !== '') && (
        <div className="msg-images">
          {resolvedImages.map((src, i) =>
            src ? <img key={i} src={src} alt={t('message.imageAlt', { n: i + 1 })} /> : null,
          )}
        </div>
      )}
    </>
  );

  // Turn varyantı: kopyalama eylemi turn başlığında (AgentTurn) yaşar.
  if (compact) {
    return (
      <div className={rootClass} data-line-key={dataLineKey}>
        <div className="body-col">{bodyInner}</div>
        {isStreaming && !thinking ? <span className="caret" aria-hidden="true" /> : null}
      </div>
    );
  }

  return (
    <div className={rootClass} data-line-key={dataLineKey}>
      <div className="gutter" aria-hidden="true">
        {PREFIX[type]}
      </div>

      <div className="body-col">{bodyInner}</div>

      {meta ? <div className="meta-col">{meta}</div> : <div className="meta-col" />}

      {onCopy && content ? (
        <div className="msg-actions">
          <button
            className={`msg-action${copied ? ' is-copied' : ''}`}
            title={t('message.copy')}
            aria-label={t('message.copy')}
            onClick={handleCopy}
          >
            <Icon name={copied ? 'check' : 'copy'} size="sm" />
          </button>
        </div>
      ) : null}

      {isStreaming && !thinking ? <span className="caret" aria-hidden="true" /> : null}
    </div>
  );
}

/**
 * Tamamlanmış mesajlar yeniden render edilmesin (streaming sırasında
 * yalnız son mesaj değişir). `meta` ve `reasoning` de karşılaştırılır.
 */
export default memo(MessageLineInner, (a, b) => {
  return (
    a.type === b.type &&
    a.content === b.content &&
    a.isStreaming === b.isStreaming &&
    a.thinking === b.thinking &&
    a.meta === b.meta &&
    a.reasoning === b.reasoning &&
    a.showThinking === b.showThinking &&
    a.emphasis === b.emphasis &&
    a.images === b.images &&
    a.onCopy === b.onCopy &&
    a.onRetry === b.onRetry &&
    a.className === b.className &&
    a.dataLineKey === b.dataLineKey &&
    a.variant === b.variant
  );
});
