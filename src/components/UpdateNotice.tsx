import { useCallback, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useT } from '../lib/i18n';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { formatBytes, openReleasePage, releasePageUrl, type UpdateInfo } from '../lib/update';
import { copyText } from '../lib/clipboard';
import { toast } from '../lib/toast';
import { useSettingsStore } from '../store/settings';
import { useUpdateStore, type UpdateProgress } from '../store/update';
import { Icon } from './icons';

/** İlerleme halkası ölçüleri (viewBox 0 0 100 100). */
const RING_RADIUS = 44;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
/** Toplam boyut bilinmiyorken gösterilen sabit yay uzunluğu. */
const INDETERMINATE_DASH = RING_CIRCUMFERENCE * 0.3;

/** Yayın tarihini yerel biçimde gösterir; geçersizse ham metni korur. */
function formatDate(raw?: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

/**
 * Güncelleme bildirimi + kurulum ekranı.
 *
 * Tek yüzey iki işi yapar:
 *  - **Uyarı** (`available` / `error`): yeni sürüm varsa ekranda beliren kart;
 *    sürüm notları, kurulum başlatma, release sayfası, "bu sürümü yok say".
 *  - **Yükleme ekranı** (`installing` / `restarting`): ilerleme halkası,
 *    indirilen boyut ve "yeniden başlatılacak" bilgisi. Bu fazlarda kapatma
 *    kilitlidir (Esc / dış tıklama yok sayılır) — kurulum yarıda kalmasın.
 *
 * Durum `store/update.ts`'ten gelir; açılış kontrolü, `/update` komutu ve
 * Ayarlar → Hakkında aynı store'u sürer.
 */
export default function UpdateNotice() {
  const t = useT();
  const phase = useUpdateStore((s) => s.phase);
  const info = useUpdateStore((s) => s.info);
  const support = useUpdateStore((s) => s.support);
  const progress = useUpdateStore((s) => s.progress);
  const error = useUpdateStore((s) => s.error);
  const startInstall = useUpdateStore((s) => s.startInstall);
  const dismiss = useUpdateStore((s) => s.dismiss);

  const rootRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const open = phase !== 'idle' && info !== null;
  const locked = phase === 'installing' || phase === 'restarting';
  const trapKey = useFocusTrap(rootRef, open, primaryRef);

  /**
   * Kurulum başlarken odak, tıklanan "İndir ve kur" düğmesiyle birlikte
   * kaybolur (düğme DOM'dan çıkar) → odak kartın içine taşınır. Aksi halde
   * klavye kullanıcısı Tab'a bastığında odak modalın arkasına kaçardı.
   */
  useEffect(() => {
    if (!locked) return;
    const root = rootRef.current;
    if (!root) return;
    const active = document.activeElement;
    if (active && root.contains(active)) return;
    const target = root.querySelector<HTMLElement>('[data-autofocus]');
    target?.focus();
  }, [locked]);

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent) => {
      // Alttaki katmanların (terminal/composer) kısayollarına sızma.
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!locked) dismiss();
        return;
      }
      // Yükleme ekranında odaklanabilir öğe yok: Tab modalın arkasına kaçmasın.
      if (locked && e.key === 'Tab') {
        e.preventDefault();
        rootRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
        return;
      }
      trapKey(e);
    },
    [dismiss, locked, trapKey],
  );

  const install = useCallback(() => {
    void startInstall();
  }, [startInstall]);

  const openPage = useCallback(
    async (url?: string) => {
      try {
        await openReleasePage(url);
      } catch {
        toast.err(t('update.openFailed', { url: url || releasePageUrl() }));
      }
    },
    [t],
  );

  const copyLink = useCallback(
    async (url: string) => {
      const ok = await copyText(url);
      if (ok) toast.ok(t('common.copied'));
      else toast.err(t('common.copyFailed'));
    },
    [t],
  );

  const ignoreVersion = useCallback(
    (version: string) => {
      useSettingsStore.getState().setIgnoredUpdateVersion(version);
      dismiss();
    },
    [dismiss],
  );

  if (!open || !info) return null;

  const canInstall = support?.supported !== false;
  const date = formatDate(info.date);

  return (
    <div
      className="update-overlay"
      onClick={(e) => {
        e.stopPropagation();
        if (!locked) dismiss();
      }}
    >
      <div
        className="update-card"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={locked ? 'update-progress-title' : 'update-title'}
        ref={rootRef}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        {locked ? (
          <InstallScreen info={info} progress={progress} restarting={phase === 'restarting'} />
        ) : (
          <>
            <div className="update-banner">
              <span className={`update-banner-icon${phase === 'error' ? ' is-err' : ''}`}>
                <Icon name={phase === 'error' ? 'alert-triangle' : 'arrow-up'} size="lg" />
              </span>
              <div className="update-banner-text">
                <div className="update-title" id="update-title">
                  {phase === 'error'
                    ? t('update.screen.errorTitle')
                    : t('update.screen.availableTitle')}
                </div>
                <div className="update-sub">
                  {phase === 'error'
                    ? t('update.screen.errorSub', { version: info.version })
                    : t('update.screen.availableSub', {
                        version: info.version,
                        current: info.currentVersion,
                      })}
                </div>
              </div>
              <button
                className="modal-close"
                onClick={() => dismiss()}
                aria-label={t('common.close')}
                title={t('common.close')}
              >
                <Icon name="x" size="sm" />
              </button>
            </div>

            <div className="update-body">
              {phase === 'error' ? <div className="update-error">{error}</div> : null}

              <div className="update-versions">
                <span className="update-version-old">v{info.currentVersion}</span>
                <span className="update-arrow" aria-hidden="true">
                  →
                </span>
                <span className="update-version-new">v{info.version}</span>
                {date ? (
                  <span className="update-date">{t('update.screen.releaseDate', { date })}</span>
                ) : null}
              </div>

              {phase === 'error' ? null : (
                <div className="update-notes">
                  <div className="update-notes-title">{t('update.screen.notesTitle')}</div>
                  {info.notes.trim() ? (
                    <pre className="update-notes-text">{info.notes.trim()}</pre>
                  ) : (
                    <div className="update-notes-empty">{t('update.screen.noNotes')}</div>
                  )}
                </div>
              )}

              {support && !support.supported ? (
                <div className="update-warn">
                  {t('update.screen.unsupported', { kind: support.kind })}
                </div>
              ) : null}
            </div>

            <div className="update-foot">
              {phase === 'error' ? null : (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => ignoreVersion(info.version)}
                >
                  {t('update.screen.ignore')}
                </button>
              )}
              <span className="update-spacer" />
              <button className="btn btn-sm" onClick={() => void openPage(info.url)}>
                <Icon name="branch" size="sm" />
                {t('update.manualInstall')}
              </button>
              {phase === 'error' ? (
                <button className="btn btn-primary btn-sm" ref={primaryRef} onClick={install}>
                  <Icon name="refresh" size="sm" />
                  {t('update.screen.retry')}
                </button>
              ) : canInstall ? (
                <>
                  <button className="btn btn-sm" onClick={() => void copyLink(info.url)}>
                    <Icon name="copy" size="sm" />
                    {t('common.copy')}
                  </button>
                  <button className="btn btn-primary btn-sm" ref={primaryRef} onClick={install}>
                    <Icon name="download" size="sm" />
                    {t('update.installNow')}
                  </button>
                </>
              ) : (
                <button
                  className="btn btn-primary btn-sm"
                  ref={primaryRef}
                  onClick={() => void openPage(info.url)}
                >
                  <Icon name="download" size="sm" />
                  {t('update.manualInstall')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface InstallScreenProps {
  info: UpdateInfo;
  progress: UpdateProgress;
  restarting: boolean;
}

/**
 * Yükleme ekranı — ilerleme halkası + durum metni.
 *
 * Toplam boyut bilinmiyorsa (`percent < 0`) halka belirsiz moda geçer:
 * dolgu yayı kısadır ve CSS animasyonuyla döner.
 *
 * Bu fazda kartın içinde eylem düğmesi yoktur; odak kartın kendisine
 * verilir (`data-autofocus`) — aksi halde az önce tıklanan "İndir ve kur"
 * düğmesi kaybolunca odak `body`'ye düşer ve klavye kullanıcısı bağlamı
 * kaybederdi.
 */
function InstallScreen({ info, progress, restarting }: InstallScreenProps) {
  const t = useT();
  const knownTotal = progress.percent >= 0;
  const shown = restarting ? 100 : Math.max(0, Math.min(100, knownTotal ? progress.percent : 0));
  const indeterminate = !knownTotal && !restarting;
  const dashOffset = indeterminate
    ? RING_CIRCUMFERENCE - INDETERMINATE_DASH
    : RING_CIRCUMFERENCE * (1 - shown / 100);

  return (
    <div className="update-progress" data-autofocus="" tabIndex={-1}>
      <div
        className={`update-ring${indeterminate ? ' is-indeterminate' : ''}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={indeterminate ? undefined : shown}
        aria-label={t('update.screen.installingTitle')}
      >
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle className="update-ring-track" cx="50" cy="50" r={RING_RADIUS} />
          <circle
            className="update-ring-fill"
            cx="50"
            cy="50"
            r={RING_RADIUS}
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <span className="update-ring-label">
          {restarting ? (
            <Icon name="check" size="lg" />
          ) : indeterminate ? (
            <Icon name="download" size="lg" />
          ) : (
            `${shown}%`
          )}
        </span>
      </div>

      <div className="update-progress-text">
        <div className="update-progress-title" id="update-progress-title">
          {restarting ? t('update.screen.restarting') : t('update.screen.installingTitle')}
        </div>
        <div className="update-progress-sub" aria-live="polite">
          {restarting
            ? t('update.relaunching')
            : indeterminate
              ? t('update.screen.preparing')
              : t('update.screen.bytes', {
                  downloaded: formatBytes(progress.downloaded),
                  total: formatBytes(progress.total),
                })}
        </div>
        <div className="update-progress-hint">{t('update.screen.restartHint')}</div>
        <div className="update-progress-version">v{info.version}</div>
      </div>
    </div>
  );
}
