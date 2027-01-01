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
import { initPersistence } from '@/lib/persistence';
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

  // Anahtarları platform güvenli deposundan yükle
  useEffect(() => {
    void loadKeys();
    void initPersistence();
  }, [loadKeys]);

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
