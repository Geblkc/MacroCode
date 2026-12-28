/**
 * ACP panel durumu — tek aktif ajan oturumu, transkript ve izin kuyruğu.
 *
 * Sohbet oturumundan (`store/session.ts`) ayrıdır: ACP ajanı harici bir
 * süreçtir, kendi protokolüyle akar. Kalıcı DEĞİLDİR — uygulama kapanınca
 * süreç zaten ölür.
 */
import { create } from 'zustand';
import type { AcpPermissionRequest } from '../lib/engine/acp/protocol';
import type { AcpSessionEvent, AcpSessionHandle } from '../lib/engine/acp/session';

export type AcpStatus = 'idle' | 'connecting' | 'connected' | 'error';

export interface AcpToolItem {
  kind: 'tool';
  toolCallId: string;
  title: string;
  toolKind?: string;
  status: string;
  summary?: string;
  locations?: Array<{ path: string; line?: number }>;
}

export type AcpTranscriptItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; text: string }
  | { kind: 'thought'; id: string; text: string }
  | AcpToolItem
  | {
      kind: 'plan';
      id: string;
      entries: Array<{ content: string; priority: string; status: string }>;
    }
  | { kind: 'notice'; id: string; text: string }
  | { kind: 'error'; id: string; text: string };

export interface AcpPendingPermission {
  request: AcpPermissionRequest;
  /** Çözüldüğünde seçilen optionId (null = iptal) ile çağrılır. */
  resolve: (optionId: string | null) => void;
}

interface AcpStore {
  status: AcpStatus;
  /** Bağlı ajanın adı (initialize agentInfo). */
  agentName: string;
  agentVersion: string;
  /** Hata mesajı (status === 'error'). */
  error: string | null;
  items: AcpTranscriptItem[];
  pending: AcpPendingPermission | null;
  /** Prompt turu sürüyor mu. */
  busy: boolean;
  /** Etkin oturum tutamacı (store dışı nesne; React'e yansımaz). */
  handle: AcpSessionHandle | null;

  reset: () => void;
  setStatus: (status: AcpStatus, error?: string | null) => void;
  setHandle: (handle: AcpSessionHandle | null) => void;
  setBusy: (busy: boolean) => void;
  setAgent: (name: string, version: string) => void;
  /** Oturum olayını transkripte uygular. */
  applyEvent: (e: AcpSessionEvent) => void;
  /** İzin isteğini kuyruğa koyar ve kullanıcı kararını bekleyen Promise döner. */
  requestPermission: (request: AcpPermissionRequest) => Promise<string | null>;
  /** Kullanıcı kararını uygular (null = iptal). */
  resolvePermission: (optionId: string | null) => void;
}

let seq = 0;
const nextId = (): string => `acp-item-${++seq}`;

/**
 * Faz 10 — ACP transkripti sınırı (RAM). Transkript kalıcı değildir (uygulama
 * kapanınca süreç ölür) ama uzun bir ACP oturumunda `items` dizisi sınırsız
 * büyüyordu: tüm metin, düşünme ve araç özetleri bellekte kalıyordu. En yeni
 * `MAX_ACP_TRANSCRIPT_ITEMS` öğe tutulur.
 */
export const MAX_ACP_TRANSCRIPT_ITEMS = 500;

/** Diziyi son `MAX_ACP_TRANSCRIPT_ITEMS` öğeyle sınırlar (gerekirse kopyalar). */
export function capAcpItems(items: readonly AcpTranscriptItem[]): AcpTranscriptItem[] {
  if (items.length <= MAX_ACP_TRANSCRIPT_ITEMS) return items as AcpTranscriptItem[];
  return items.slice(items.length - MAX_ACP_TRANSCRIPT_ITEMS);
}

function appendAcpItem(
  items: readonly AcpTranscriptItem[],
  item: AcpTranscriptItem,
): AcpTranscriptItem[] {
  return capAcpItems([...items, item]);
}

export const useAcpStore = create<AcpStore>((set, get) => ({
  status: 'idle',
  agentName: '',
  agentVersion: '',
  error: null,
  items: [],
  pending: null,
  busy: false,
  handle: null,

  reset: () => {
    // Askıda kalan izin kararı varsa iptal olarak çöz — aksi halde oturumdaki
    // `requestPermission` beklemesi sonsuza dek asılı kalır (dispose sonrası sızıntı).
    const p = get().pending;
    if (p) p.resolve(null);
    set({
      status: 'idle',
      agentName: '',
      agentVersion: '',
      error: null,
      items: [],
      pending: null,
      busy: false,
      handle: null,
    });
  },

  setStatus: (status, error = null) => set({ status, error }),
  setHandle: (handle) => set({ handle }),
  setBusy: (busy) => set({ busy }),
  setAgent: (agentName, agentVersion) => set({ agentName, agentVersion }),

  applyEvent: (e) => {
    const items = get().items;
    switch (e.k) {
      case 'user_message': {
        set({ items: appendAcpItem(items, { kind: 'user', id: nextId(), text: e.text }) });
        return;
      }
      case 'agent_message': {
        const last = items[items.length - 1];
        if (last && last.kind === 'assistant') {
          const next = [...items];
          next[next.length - 1] = { ...last, text: last.text + e.delta };
          set({ items: next });
        } else {
          set({ items: appendAcpItem(items, { kind: 'assistant', id: nextId(), text: e.delta }) });
        }
        return;
      }
      case 'agent_thought': {
        const last = items[items.length - 1];
        if (last && last.kind === 'thought') {
          const next = [...items];
          next[next.length - 1] = { ...last, text: last.text + e.delta };
          set({ items: next });
        } else {
          set({ items: appendAcpItem(items, { kind: 'thought', id: nextId(), text: e.delta }) });
        }
        return;
      }
      case 'tool_call': {
        if (items.some((i) => i.kind === 'tool' && i.toolCallId === e.toolCallId)) {
          set({
            items: items.map((i) =>
              i.kind === 'tool' && i.toolCallId === e.toolCallId
                ? {
                    ...i,
                    title: e.title ?? i.title,
                    toolKind: e.kind ?? i.toolKind,
                    status: e.status ?? i.status,
                    summary: e.summary ?? i.summary,
                    locations: e.locations ?? i.locations,
                  }
                : i,
            ),
          });
          return;
        }
        set({
          items: appendAcpItem(items, {
            kind: 'tool',
            toolCallId: e.toolCallId,
            title: e.title ?? e.toolCallId,
            toolKind: e.kind,
            status: e.status ?? 'pending',
            summary: e.summary,
            locations: e.locations,
          }),
        });
        return;
      }
      case 'tool_call_update': {
        const idx = items.findIndex((i) => i.kind === 'tool' && i.toolCallId === e.toolCallId);
        if (idx < 0) {
          set({
            items: appendAcpItem(items, {
              kind: 'tool',
              toolCallId: e.toolCallId,
              title: e.title ?? e.toolCallId,
              toolKind: e.kind,
              status: e.status ?? 'in_progress',
              summary: e.summary,
              locations: e.locations,
            }),
          });
          return;
        }
        const next = [...items];
        const cur = next[idx] as AcpToolItem;
        next[idx] = {
          ...cur,
          ...(e.title ? { title: e.title } : {}),
          ...(e.kind ? { toolKind: e.kind } : {}),
          ...(e.status ? { status: e.status } : {}),
          ...(e.summary !== undefined ? { summary: e.summary } : {}),
          ...(e.locations ? { locations: e.locations } : {}),
        };
        set({ items: next });
        return;
      }
      case 'plan':
        set({
          items: appendAcpItem(items, { kind: 'plan', id: nextId(), entries: e.entries }),
        });
        return;
      case 'notice':
        set({ items: appendAcpItem(items, { kind: 'notice', id: nextId(), text: e.text }) });
        return;
      case 'error':
        set({ items: appendAcpItem(items, { kind: 'error', id: nextId(), text: e.message }) });
        return;
      case 'permission': {
        // İzin isteği applyEvent'ten değil `requestPermission` üzerinden gelir;
        // burada yalnızca bilgi olarak akışa düşülür (UI kartı pending'ten çizer).
        return;
      }
      case 'permission_resolved':
      case 'prompt_done': {
        if (e.k === 'prompt_done') set({ busy: false });
        return;
      }
      case 'closed': {
        // Ajan izin beklerken ölürse izin kartı çakılı kalmasın: askıda kalan
        // kararı iptal olarak çöz (aksi halde oturumdaki `requestPermission`
        // beklemesi sonsuza dek asılı kalır).
        const pend = get().pending;
        if (pend) pend.resolve(null);
        set({
          status: 'idle',
          busy: false,
          handle: null,
          pending: null,
          items: appendAcpItem(get().items, { kind: 'notice', id: nextId(), text: e.reason }),
        });
        return;
      }
    }
  },

  requestPermission: (request) =>
    new Promise<string | null>((resolve) => {
      // Önceki bekleyen izin varsa iptal edilir (tek kullanıcı kararı kuyruğu).
      const prev = get().pending;
      if (prev) prev.resolve(null);
      set({ pending: { request, resolve } });
    }),

  resolvePermission: (optionId) => {
    const p = get().pending;
    if (!p) return;
    set({ pending: null });
    p.resolve(optionId);
  },
}));
