import { useT } from '@/i18n';
import { Icon } from './Icon';

/** Masaüstü MacroCode companion — eşleştirme ve uzaktan yönetim için ayrılmış yüzey. */
export function DesktopScreen() {
  const t = useT();
  return (
    <section className="screen screen--desktop" aria-label={t('nav.desktop')}>
      <header className="topbar topbar--simple">
        <span className="brand-mark" aria-hidden="true">
          m&lt;
        </span>
        <span className="topbar-title">{t('nav.desktop')}</span>
        <span className="badge-soon">{t('desktop.badge')}</span>
      </header>

      <div className="desktop-scroll">
        <div className="desktop-hero">
          <div className="desktop-visual" aria-hidden="true">
            <div className="desktop-orb desktop-orb--a" />
            <div className="desktop-orb desktop-orb--b" />
            <svg viewBox="0 0 280 160" className="desktop-svg">
              <defs>
                <linearGradient id="dg" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#00e5a0" />
                  <stop offset="100%" stopColor="#7eb8f7" />
                </linearGradient>
              </defs>
              <rect x="28" y="26" width="150" height="92" rx="10" className="desktop-screen" />
              <path d="M78 132h50M103 118v14" className="desktop-stand" />
              <rect x="60" y="48" width="82" height="8" rx="4" className="desktop-bar" />
              <rect
                x="60"
                y="64"
                width="54"
                height="8"
                rx="4"
                className="desktop-bar desktop-bar--dim"
              />
              <rect
                x="60"
                y="80"
                width="66"
                height="8"
                rx="4"
                className="desktop-bar desktop-bar--dim"
              />
              <rect x="188" y="64" width="54" height="92" rx="10" className="desktop-phone" />
              <rect x="199" y="78" width="32" height="6" rx="3" className="desktop-bar" />
              <rect
                x="199"
                y="92"
                width="24"
                height="6"
                rx="3"
                className="desktop-bar desktop-bar--dim"
              />
              <circle cx="215" cy="138" r="7" fill="url(#dg)" />
              <path d="M158 82c14 0 14 0 30 0" className="desktop-link" stroke="url(#dg)" />
            </svg>
          </div>
          <h1>{t('desktop.heroTitle')}</h1>
          <p>{t('desktop.heroText')}</p>
          <button type="button" className="btn btn--primary btn--block" disabled>
            <Icon name="link" size={18} />
            {t('desktop.pair')}
          </button>
          <p className="hint desktop-hint">{t('desktop.pairHint')}</p>
        </div>

        <ul className="desktop-features">
          {(
            [
              ['spark', t('desktop.soon1')],
              ['check', t('desktop.soon2')],
              ['key', t('desktop.soon3')],
            ] as const
          ).map(([icon, label]) => (
            <li key={label} className="desktop-feature">
              <span className="desktop-feature-icon">
                <Icon name={icon} size={18} />
              </span>
              <span>{label}</span>
              <Icon name="chevron-right" size={16} className="desktop-feature-chevron" />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
