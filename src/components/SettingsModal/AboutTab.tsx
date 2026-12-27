import { useCallback, useEffect, useState } from 'react';
import { useT } from '../../lib/i18n';
import { APP_NAME, APP_VERSION, LICENSE, PLATFORMS, REPO_URL } from '../../lib/appInfo';
import { ALL_MODELS, PROVIDER_IDS } from '../../lib/providers';
import {
  checkForUpdate,
  openReleasePage,
  releasePageUrl,
  updateSupport,
  type UpdateInfo,
  type UpdateSupport,
} from '../../lib/update';
import { useSettingsStore } from '../../store/settings';
import { useUpdateStore } from '../../store/update';
import { copyText } from '../../lib/clipboard';
import {
  buildDiagnosticReport,
  clearCrashReports,
  getLastCrashReport,
  listCrashReports,
  formatCrashReport,
} from '../../lib/crashReports';
import { Icon } from '../icons';
import Switch from '../Switch';
import { toast } from '../../lib/toast';
import { openExternal } from '../../lib/openExternal';

type UpdateStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'uptodate' }
  | { kind: 'available'; info: UpdateInfo }
  | { kind: 'error'; message: string };

/**
 * Hakkında sekmesi — sürüm, lisans, kaynak bağlantısı, güncelleme.
 *
 * Sürüm **sabit değil**: `package.json`'dan build sırasında gömülür
 * (`lib/appInfo.ts` → `APP_VERSION`).
 */
export default function AboutTab() {
  const t = useT();
  const [status, setStatus] = useState<UpdateStatus>({ kind: 'idle' });
  const [support, setSupport] = useState<UpdateSupport | null>(null);
  const autoUpdateCheck = useSettingsStore((s) => s.autoUpdateCheck);
  const lastUpdateCheck = useSettingsStore((s) => s.lastUpdateCheck);
  const setAutoUpdateCheck = useSettingsStore((s) => s.setAutoUpdateCheck);
  const setLastUpdateCheck = useSettingsStore((s) => s.setLastUpdateCheck);
  const setIgnoredUpdateVersion = useSettingsStore((s) => s.setIgnoredUpdateVersion);
  /** Kurulum sürerken yeni kontrol başlatılamaz (ekran store tarafından sürülür). */
  const installing = useUpdateStore((s) => s.phase === 'installing' || s.phase === 'restarting');

  useEffect(() => {
    let alive = true;
    void updateSupport().then((s) => {
      if (alive) setSupport(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  const check = useCallback(async () => {
    setStatus({ kind: 'checking' });
    try {
      const info = await checkForUpdate();
      setLastUpdateCheck(Date.now());
      setIgnoredUpdateVersion('');
      setStatus(info ? { kind: 'available', info } : { kind: 'uptodate' });
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [setLastUpdateCheck, setIgnoredUpdateVersion]);

  /**
   * Kurulumu güncelleme ekranına devreder (`store/update.ts`).
   *
   * İndirme + kurulum tek yerde sürülür: sekme içi durum satırı yerine
   * uygulama kökündeki yükleme ekranı (ilerleme halkası) gösterilir. İki ayrı
   * kurulum akışı olsaydı aynı anda iki indirme başlatılabilirdi.
   */
  const install = useCallback(
    (info: UpdateInfo) => {
      setStatus({ kind: 'idle' });
      const store = useUpdateStore.getState();
      store.show(info, support);
      void store.startInstall();
    },
    [support],
  );

  const openPage = useCallback(
    async (url?: string) => {
      try {
        await openReleasePage(url);
      } catch {
        // Durum satırını bozmadan yalnızca toast göster.
        toast.err(t('update.openFailed', { url: url || releasePageUrl() }));
      }
    },
    [t],
  );

  const copyLink = useCallback(
    async (url: string) => {
      const ok = await copyText(url);
      if (ok) toast.ok(t('settings.about.copied'));
      else toast.err(t('settings.about.copyFailed'));
    },
    [t],
  );

  const copyVersion = () =>
    void copyText(`${APP_NAME} v${APP_VERSION} · ${LICENSE} · BYOK`).then((ok) => {
      if (ok) toast.ok(t('settings.about.copied'));
      else toast.err(t('settings.about.copyFailed'));
    });

  // Yerel tanılama raporları: hiçbir şey otomatik yüklenmez; kullanıcı
  // isterse redakte edilmiş metni panoya kopyalar.
  const [reportCount, setReportCount] = useState(() => listCrashReports().length);
  const copyDiagnostics = useCallback(async () => {
    const ok = await copyText(buildDiagnosticReport());
    if (ok) toast.ok(t('settings.about.copied'));
    else toast.err(t('settings.about.copyFailed'));
  }, [t]);
  const copyLastReport = useCallback(async () => {
    const last = getLastCrashReport();
    if (!last) {
      toast.info(t('settings.about.noReports'));
      return;
    }
    const ok = await copyText(formatCrashReport(last));
    if (ok) toast.ok(t('settings.about.copied'));
    else toast.err(t('settings.about.copyFailed'));
  }, [t]);
  const clearReports = useCallback(() => {
    clearCrashReports();
    setReportCount(0);
    toast.ok(t('settings.about.reportsCleared'));
  }, [t]);

  return (
    <div>
      <div className="sec" id="setting-about">
        <div className="about-row">
          <img className="about-logo" src="/macrocode-logo.svg" alt="" aria-hidden="true" />
          <div>
            <div className="about-name">
              {APP_NAME} <span className="about-ver">v{APP_VERSION}</span>
            </div>
            <div className="about-sub">{t('settings.about.subtitle')}</div>
          </div>
        </div>

        <div className="row mb-2">
          <button className="btn btn-sm" onClick={copyVersion}>
            <Icon name="copy" size="sm" />
            {t('settings.about.copyVersion')}
          </button>
          {REPO_URL ? (
            <a
              className="btn btn-sm"
              href={REPO_URL}
              target="_blank"
              rel="noreferrer noopener"
              onClick={(e) => {
                e.preventDefault();
                void openExternal(REPO_URL);
              }}
            >
              <Icon name="branch" size="sm" />
              {t('settings.about.source')}
            </a>
          ) : null}
          <a
            className="btn btn-sm"
            href="https://www.gnu.org/licenses/old-licenses/gpl-2.0.html"
            target="_blank"
            rel="noreferrer noopener"
            onClick={(e) => {
              e.preventDefault();
              void openExternal('https://www.gnu.org/licenses/old-licenses/gpl-2.0.html');
            }}
          >
            {t('settings.about.license')} · {LICENSE}
          </a>
        </div>

        <div className="info-grid">
          <div className="info-cell">
            <span className="info-key">{t('settings.about.version')}</span>
            <span className="info-val">{APP_VERSION}</span>
          </div>
          <div className="info-cell">
            <span className="info-key">{t('settings.about.license')}</span>
            <span className="info-val">{LICENSE}</span>
          </div>
          <div className="info-cell">
            <span className="info-key">{t('settings.about.platform')}</span>
            <span className="info-val">{PLATFORMS}</span>
          </div>
          <div className="info-cell">
            <span className="info-key">{t('settings.about.catalog')}</span>
            <span className="info-val">
              {t('settings.about.modelCount', {
                count: ALL_MODELS.length,
                providers: PROVIDER_IDS.length,
              })}
            </span>
          </div>
        </div>
      </div>

      <div className="sec" id="setting-update">
        <div className="sec-title">{t('update.title')}</div>
        <div className="row mb-2">
          <span className="info-key">{t('update.currentVersion')}</span>
          <span className="info-val">v{APP_VERSION}</span>
          <Switch
            checked={autoUpdateCheck}
            onChange={setAutoUpdateCheck}
            label={t('update.autoCheck')}
          />
          <span className="info-val">{t('update.autoCheck')}</span>
        </div>
        <div className="field-note mb-2">{t('update.autoCheckDesc')}</div>
        <div className="field-note mb-2">
          {lastUpdateCheck > 0
            ? t('update.lastChecked', {
                date: new Date(lastUpdateCheck).toLocaleString(),
              })
            : t('update.neverChecked')}
        </div>

        <div className="row mb-2">
          <button
            className="btn btn-sm"
            onClick={() => void check()}
            disabled={status.kind === 'checking' || installing}
          >
            <Icon name="refresh" size="sm" />
            {status.kind === 'checking' ? t('update.checkingShort') : t('update.checkNow')}
          </button>
          <button className="btn btn-sm" onClick={() => void openPage()}>
            <Icon name="branch" size="sm" />
            {t('update.manualInstall')}
          </button>
        </div>

        {status.kind === 'uptodate' ? (
          <div className="field-note">{t('update.upToDate', { current: APP_VERSION })}</div>
        ) : null}

        {status.kind === 'available' ? (
          <div className="mb-2">
            <div className="info-val">
              {t('update.available', {
                version: status.info.version,
                current: status.info.currentVersion,
              })}
            </div>
            {status.info.date ? (
              <div className="field-note">{t('update.releasedAt', { date: status.info.date })}</div>
            ) : null}
            {support && !support.supported ? (
              <div className="field-note mb-2">
                {t('update.unsupported', { kind: support.kind })}
              </div>
            ) : null}
            <div className="row">
              {support?.supported ? (
                <button className="btn btn-sm" onClick={() => install(status.info)}>
                  <Icon name="download" size="sm" />
                  {t('update.installNow')}
                </button>
              ) : null}
              <button className="btn btn-sm" onClick={() => void openPage(status.info.url)}>
                <Icon name="branch" size="sm" />
                {t('update.manualInstall')}
              </button>
              <button className="btn btn-sm" onClick={() => void copyLink(status.info.url)}>
                <Icon name="copy" size="sm" />
                {t('update.copyLink')}
              </button>
            </div>
          </div>
        ) : null}

        {status.kind === 'error' ? (
          <div className="field-note">{t('update.checkFailed', { message: status.message })}</div>
        ) : null}
      </div>

      <div className="sec" id="setting-diagnostics">
        <div className="sec-title">{t('settings.about.diagnostics')}</div>
        <div className="field-note mb-2">{t('settings.about.diagnosticsNote')}</div>
        <div className="field-note mb-2">
          {t('settings.about.crashCount', { count: reportCount })}
        </div>
        <div className="row">
          <button className="btn btn-sm" onClick={() => void copyDiagnostics()}>
            <Icon name="copy" size="sm" />
            {t('settings.about.copyDiagnostics')}
          </button>
          <button
            className="btn btn-sm"
            onClick={() => void copyLastReport()}
            disabled={reportCount === 0}
          >
            <Icon name="alert-triangle" size="sm" />
            {t('settings.about.copyLastReport')}
          </button>
          <button className="btn btn-sm" onClick={clearReports} disabled={reportCount === 0}>
            <Icon name="trash" size="sm" />
            {t('settings.about.clearReports')}
          </button>
        </div>
      </div>
    </div>
  );
}
