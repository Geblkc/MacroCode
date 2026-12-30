import { useT } from '@/i18n';
import { useUiStore } from '@/store/ui';
import type { Tab } from '@/store/ui';
import { Icon } from './Icon';

export function BottomNav() {
  const t = useT();
  const tab = useUiStore((s) => s.tab);
  const setTab = useUiStore((s) => s.setTab);

  const items: Array<{ id: Tab; icon: 'chat' | 'desktop'; label: string }> = [
    { id: 'chat', icon: 'chat', label: t('nav.chat') },
    { id: 'desktop', icon: 'desktop', label: t('nav.desktop') },
  ];

  return (
    <nav className="bottom-nav" aria-label={t('a11y.menu')}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`nav-item${tab === item.id ? ' is-active' : ''}`}
          aria-current={tab === item.id ? 'page' : undefined}
          onClick={() => setTab(item.id)}
        >
          <Icon name={item.icon} size={22} />
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  );
}
