import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_APPROVAL_MODE,
  RECENT_MAX,
  applyWorkspaceSwitch,
  deriveApprovalMode,
  pushRecent,
  useWorkspaceStore,
  withScopeMode,
  type ScopeMap,
} from './workspace';
import type { ApprovalMode } from '../lib/engine/types';

/** Store'u bilinen boş duruma döndürür (persist localStorage'a yazmaz). */
function resetStore() {
  useWorkspaceStore.setState({
    root: '',
    label: '',
    approvalMode: DEFAULT_APPROVAL_MODE,
    recent: [],
    activeByScope: {},
    approvalModeByScope: {},
  });
}

describe('withScopeMode — kapsam → onay modu kaydı', () => {
  it('varsayılan mod kayda YAZILMAZ (persist yalnız sapanları tutar)', () => {
    expect(withScopeMode({}, '/p/a', 'manual')).toEqual({});
  });

  it('varsayılan moda dönüş kaydı SİLER', () => {
    const map: ScopeMap<ApprovalMode> = { '/p/a': 'auto-edit' };
    expect(withScopeMode(map, '/p/a', 'manual')).toEqual({});
  });

  it('varsayılandan sapan mod kaydedilir', () => {
    expect(withScopeMode({}, '/p/a', 'auto-edit')).toEqual({ '/p/a': 'auto-edit' });
    expect(withScopeMode({}, '/p/a', 'auto-read')).toEqual({ '/p/a': 'auto-read' });
  });

  it('kapsam normalize edilerek anahtarlanır (tek kayıt)', () => {
    expect(withScopeMode({}, '/p/a/', 'auto-read')).toEqual({ '/p/a': 'auto-read' });
    expect(withScopeMode({}, 'C:\\Proje\\', 'auto-read')).toEqual({ 'c:/proje': 'auto-read' });
  });

  it('aynı değer tekrar yazılırsa aynı referans döner (gereksiz kopya yok)', () => {
    const map: ScopeMap<ApprovalMode> = { '/p/a': 'auto-edit' };
    expect(withScopeMode(map, '/p/a/', 'auto-edit')).toBe(map);
  });

  it('diğer kapsamların kaydı korunur', () => {
    const map: ScopeMap<ApprovalMode> = { '/p/a': 'auto-edit', '/p/b': 'auto-read' };
    expect(withScopeMode(map, '/p/c', 'auto-edit')).toEqual({
      '/p/a': 'auto-edit',
      '/p/b': 'auto-read',
      '/p/c': 'auto-edit',
    });
  });

  it('girdi haritasını mutasyona uğratmaz', () => {
    const map: ScopeMap<ApprovalMode> = { '/p/a': 'auto-edit' };
    withScopeMode(map, '/p/a', 'manual');
    expect(map).toEqual({ '/p/a': 'auto-edit' });
  });
});

describe('deriveApprovalMode — türetilmiş onay modu', () => {
  it('kayıt yoksa güvenli varsayılan (manual)', () => {
    expect(deriveApprovalMode({}, '/p/a')).toBe('manual');
    expect(deriveApprovalMode({}, '')).toBe('manual');
  });

  it('kapsamın kaydını döndürür', () => {
    const map: ScopeMap<ApprovalMode> = { '/p/a': 'auto-edit' };
    expect(deriveApprovalMode(map, '/p/a')).toBe('auto-edit');
    expect(deriveApprovalMode(map, '/p/a/')).toBe('auto-edit');
  });

  it('başka kapsamın modu sızmaz', () => {
    // A'da auto-edit var; B'ye geçilince manual olmalı (karar 2).
    const map: ScopeMap<ApprovalMode> = { '/p/a': 'auto-edit' };
    expect(deriveApprovalMode(map, '/p/b')).toBe('manual');
    expect(deriveApprovalMode(map, '')).toBe('manual');
  });
});

describe('applyWorkspaceSwitch — kök değişimi', () => {
  const base = () => ({ recent: [], approvalModeByScope: {} as ScopeMap<ApprovalMode> });

  it('kök/ad yazılır, recents güncellenir, mod varsayılana döner', () => {
    const out = applyWorkspaceSwitch(base(), '/p/a', 'a');
    expect(out.root).toBe('/p/a');
    expect(out.label).toBe('a');
    expect(out.recent[0]).toEqual({ root: '/p/a', label: 'a' });
    expect(out.approvalMode).toBe('manual');
  });

  it('kapsamın ÖNCEKİ modu geri gelir (klasöre dönüş)', () => {
    const state = {
      recent: [],
      approvalModeByScope: { '/p/a': 'auto-edit' } as ScopeMap<ApprovalMode>,
    };
    const out = applyWorkspaceSwitch(state, '/p/a/', 'a');
    expect(out.approvalMode).toBe('auto-edit');
    expect(out.approvalModeByScope).toEqual({ '/p/a': 'auto-edit' });
  });

  it('başka kapsama geçişte mod sızmaz', () => {
    const state = {
      recent: [],
      approvalModeByScope: { '/p/a': 'auto-edit' } as ScopeMap<ApprovalMode>,
    };
    const out = applyWorkspaceSwitch(state, '/p/b', 'b');
    expect(out.approvalMode).toBe('manual');
    // A'nın kaydı silinmez — geri dönünce geri gelir.
    expect(out.approvalModeByScope).toEqual({ '/p/a': 'auto-edit' });
  });

  it('kök kanonikleştirilir (mükerrer recent/kapsam kaydı oluşmaz)', () => {
    const state = {
      recent: [{ root: '/p/a', label: 'a' }],
      approvalModeByScope: { '/p/a': 'auto-edit' } as ScopeMap<ApprovalMode>,
    };
    const out = applyWorkspaceSwitch(state, '/p/a/', 'a');
    expect(out.root).toBe('/p/a');
    expect(out.recent).toEqual([{ root: '/p/a', label: 'a' }]);
    expect(out.approvalMode).toBe('auto-edit');
  });
});

describe('pushRecent', () => {
  it('aynı kökü başa taşır ve tavanı kırpar', () => {
    let list = pushRecent([], '/p/1');
    for (let i = 2; i <= RECENT_MAX + 2; i++) list = pushRecent(list, `/p/${i}`);
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0].root).toBe(`/p/${RECENT_MAX + 2}`);
  });

  it('aynı kökün tekrar eklenmesi mükerrer kayıt üretmez', () => {
    const list = pushRecent(pushRecent([], '/p/a'), '/p/b');
    expect(pushRecent(list, '/p/a').map((e) => e.root)).toEqual(['/p/a', '/p/b']);
  });
});

describe('useWorkspaceStore — kapsam davranışı', () => {
  beforeEach(resetStore);

  it('kapsam başına onay modu ayrı tutulur (karar 2)', () => {
    const st = useWorkspaceStore.getState();
    st.setWorkspace('/p/a', 'a');
    st.setApprovalMode('auto-edit');
    expect(useWorkspaceStore.getState().approvalMode).toBe('auto-edit');

    // B klasöründe onay modu PAYLAŞILMAZ.
    st.setWorkspace('/p/b', 'b');
    expect(useWorkspaceStore.getState().approvalMode).toBe('manual');

    // A'ya dönüşte mod geri gelir.
    st.setWorkspace('/p/a', 'a');
    expect(useWorkspaceStore.getState().approvalMode).toBe('auto-edit');
    expect(useWorkspaceStore.getState().approvalModeByScope).toEqual({ '/p/a': 'auto-edit' });
  });

  it('genel kova (kök yok) ayrı bir kapsamdır', () => {
    const st = useWorkspaceStore.getState();
    st.setWorkspace('/p/a', 'a');
    st.setApprovalMode('auto-read');
    st.clearWorkspace();
    expect(useWorkspaceStore.getState().root).toBe('');
    expect(useWorkspaceStore.getState().approvalMode).toBe('manual');

    // Klasör kayıtları silinmez: geri dönünce mod yerinde.
    st.setWorkspace('/p/a', 'a');
    expect(useWorkspaceStore.getState().approvalMode).toBe('auto-read');
  });

  it('switchWorkspace ve setWorkspace aynı yolu kullanır', () => {
    const st = useWorkspaceStore.getState();
    st.switchWorkspace('/p/a', 'a');
    st.setApprovalMode('auto-edit');
    st.setWorkspace('/p/b', 'b');
    expect(useWorkspaceStore.getState().approvalMode).toBe('manual');
    expect(useWorkspaceStore.getState().recent.map((r) => r.root)).toEqual(['/p/b', '/p/a']);
  });

  it('rememberActive kapsam anahtarına yazar; boş oturumu yok sayar, genel kovayı saklar', () => {
    const st = useWorkspaceStore.getState();
    st.rememberActive('/p/a/', 's1');
    expect(useWorkspaceStore.getState().activeByScope).toEqual({ '/p/a': 's1' });
    // Genel kova (`''`) da hatırlanır; yalnız boş oturum kimliği yok sayılır.
    st.rememberActive('', 's2');
    st.rememberActive('/p/b', '');
    expect(useWorkspaceStore.getState().activeByScope).toEqual({ '/p/a': 's1', '': 's2' });
  });

  it('aynı değer tekrar yazılırsa durum referansı korunur', () => {
    const st = useWorkspaceStore.getState();
    st.rememberActive('/p/a', 's1');
    const before = useWorkspaceStore.getState();
    st.rememberActive('/p/a/', 's1');
    expect(useWorkspaceStore.getState().activeByScope).toBe(before.activeByScope);
  });

  it('forgetSession yalnız o oturumun kayıtlarını siler', () => {
    const st = useWorkspaceStore.getState();
    st.rememberActive('/p/a', 's1');
    st.rememberActive('/p/b', 's2');
    st.rememberActive('/p/c', 's1');
    st.forgetSession('s1');
    expect(useWorkspaceStore.getState().activeByScope).toEqual({ '/p/b': 's2' });
  });

  it('bilinmeyen oturum unutulurken durum değişmez', () => {
    const st = useWorkspaceStore.getState();
    st.rememberActive('/p/a', 's1');
    const before = useWorkspaceStore.getState().activeByScope;
    st.forgetSession('yok');
    expect(useWorkspaceStore.getState().activeByScope).toBe(before);
  });
});
