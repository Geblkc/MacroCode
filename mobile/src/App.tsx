import { useEffect } from 'react';
import { resolveLocale, setLocale } from '@/i18n';
import { BottomNav } from '@/components/BottomNav';
import { ChatScreen } from '@/components/ChatScreen';
import { DesktopScreen } from '@/components/DesktopScreen';
import { ModelSheet } from '@/components/ModelSheet';
import { SessionsDrawer } from '@/components/SessionsDrawer';
import { SettingsSheet } from '@/components/SettingsSheet';
import { Toast } from '@/components/Toast';
import { useSettingsStore } from '@/store/settings';
import { flushPersistence, initPersistence } from '@/lib/persistence';
import { abortStream } from '@/lib/chat';
import { useSessionStore } from '@/store/session';
import { useUiStore } from '@/store/ui';

export default function App() {
  const theme = useSettingsStore((s) => s.theme);
  const fontSize = useSettingsStore((s) => s.fontSize);
  const language = useSettingsStore((s) => s.language);
  const loadKeys = useSettingsStore((s) => s.loadKeys);
  const tab = useUiStore((s) => s.tab);

  // Tema, yazı boyutu ve tarayıcı çubuğu rengi
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.setProperty('--content-size', `${fontSize}px`);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#08090b' : '#f4f5f7');
  }, [theme, fontSize]);

  // Dil ayarı → modül locale'i + <html lang>
  useEffect(() => {
    setLocale(resolveLocale(language));
  }, [language]);

  // Anahtarları platform güvenli deposundan, oturum/ayarları SQLite'tan yükle
  useEffect(() => {
    void loadKeys();
    void initPersistence();
  }, [loadKeys]);

  // Arka plana geçerken bekleyen yazımı diske indir ve süren akışı güvenli biçimde durdur
  // (kısmi yanıt korunur, "İstek durduruldu" işaretiyle).
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') return;
      flushPersistence();
      if (useSessionStore.getState().streaming) abortStream();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  return (
    <div className="app-shell" data-tab={tab}>
      <div className="app-content">{tab === 'chat' ? <ChatScreen /> : <DesktopScreen />}</div>
      <BottomNav />
      <SessionsDrawer />
      <ModelSheet />
      <SettingsSheet />
      <Toast />
    </div>
  );
}
