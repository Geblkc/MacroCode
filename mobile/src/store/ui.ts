import { create } from 'zustand';

export type Tab = 'chat' | 'desktop';

export interface Toast {
  id: string;
  text: string;
}

interface UiState {
  tab: Tab;
  sessionsOpen: boolean;
  settingsOpen: boolean;
  modelPickerOpen: boolean;
  toast: Toast | null;
  setTab: (tab: Tab) => void;
  setSessionsOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setModelPickerOpen: (open: boolean) => void;
  showToast: (text: string) => void;
  clearToast: (id?: string) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useUiStore = create<UiState>()((set, get) => ({
  tab: 'chat',
  sessionsOpen: false,
  settingsOpen: false,
  modelPickerOpen: false,
  toast: null,
  setTab: (tab) => set({ tab }),
  setSessionsOpen: (sessionsOpen) => set({ sessionsOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setModelPickerOpen: (modelPickerOpen) => set({ modelPickerOpen }),
  showToast: (text) => {
    const id = String(Date.now());
    set({ toast: { id, text } });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 2200);
  },
  clearToast: (id) => set((s) => (!id || s.toast?.id === id ? { toast: null } : s)),
}));
