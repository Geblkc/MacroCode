import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { useSettingsStore } from './store/settings';
import { applyAppearance } from './lib/appearance';
import { useSessionStore } from './store/session';
import { installPerf, perfMark, perfObserveSessionStore, perfSetSessionSource } from './lib/perf';
import { initSplash } from './lib/splash';
import { flushPendingLiveUsage } from './store/liveUsage';
import { installGlobalErrorReporting } from './lib/crashReports';
import './styles/fonts.css';
import './styles/global.css';
import './styles/high-contrast.css';
import './styles/shell.css';
import './styles/message.css';
import './styles/turn.css';
import './styles/markdown.css';
import './styles/agent.css';
import './styles/settings.css';
import './styles/git.css';
import './styles/dock.css';
import './styles/artifacts.css';
import './styles/agent-manager.css';
import './styles/team.css';
import './styles/acp.css';
import './styles/context.css';
import './styles/stats.css';
import './styles/session-history.css';
import './styles/toast.css';
import './styles/update-screen.css';
import './styles/utilities.css';
import './styles/appearance.css';

/**
 * Görünüm tercihlerini ilk React render'ından ÖNCE uygular.
 *
 * `index.html` statik olarak `data-contrast="normal"` + `data-uifont="inter"`
 * taşır (yeni kurulum varsayılanı: yüksek kontrast kapalı, FOUC yok).
 * Persist edilmiş bir tercihi olan kullanıcıda ise React mount'u beklemek
 * açılışta yanlış paletin bir an görünmesine yol açardı — store hidrasasyonu
 * senkron olduğu için burada gerçek değerleri hemen yazıyoruz. `App.tsx`
 * efektleri aynı nitelikleri sonraki değişikliklerde güncellemeye devam eder.
 */
function applyAppearanceToRoot() {
  const s = useSettingsStore.getState();
  const root = document.documentElement;
  root.setAttribute('data-contrast', s.contrast);
  root.setAttribute('data-uifont', s.uiFont);
  applyAppearance(root, s);
}

applyAppearanceToRoot();

/**
 * Belge gizliliğini `<html data-doc-hidden>` ile yansıtır.
 *
 * Pencere arka plana alındığında (WebView gizlediğinde) CSS `chat-bg` gibi
 * sonsuz animasyonların duraklatılabilmesi için tek kaynak nitelik. `App`ler
 * kendi rAF/timer'larında `document.hidden`'ı zaten okuyor; bu yalnız CSS
 * tarafını sürer. İlk değer senkron yazılır (FOUC yok).
 */
function observeDocumentVisibility() {
  const root = document.documentElement;
  const apply = () => {
    if (document.hidden) root.setAttribute('data-doc-hidden', '');
    else root.removeAttribute('data-doc-hidden');
  };
  apply();
  document.addEventListener('visibilitychange', apply);
  // Gizli sekmede ertelenen canlı tok/s yayınları görünür olunca tazelenir.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) flushPendingLiveUsage();
  });

  // Pencere odakta değilken tüm sonsuz CSS animasyonlarını duraklat (CPU).
  const applyFocus = () => {
    if (document.hasFocus()) root.removeAttribute('data-win-idle');
    else root.setAttribute('data-win-idle', '');
  };
  applyFocus();
  window.addEventListener('focus', applyFocus);
  window.addEventListener('blur', applyFocus);
}

observeDocumentVisibility();

// Faz 0 — ölçüm altyapısı: dev'de otomatik, release'te `macrocode-perf=1`
// (veya `/perf on`) ile. Kapalıyken tüm kancalar tek `if` ile döner.
installPerf();
perfMark('app:install');
perfObserveSessionStore((listener) =>
  useSessionStore.subscribe((s) => listener(s.streamingSessions)),
);
// `/perf` bellek dökümü oturum kaynağı (perf modülü store'u import etmez).
perfSetSessionSource(() => {
  const s = useSessionStore.getState();
  return { sessions: s.sessions, activeSessionId: s.activeSessionId };
});

// Splash süresi React mount'undan önce başlar; boot arka planda ilerler.
initSplash();

// Gizlilik dostu hata kaydı: yakalanmayan hatalar yalnız yerelde (redakte
// edilerek) tutulur; hiçbir rapor otomatik yüklenmez.
installGlobalErrorReporting();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
