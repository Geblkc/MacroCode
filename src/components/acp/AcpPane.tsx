import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n';
import { useAcpStore, type AcpTranscriptItem, type AcpToolItem } from '../../store/acp';
import { useSettingsStore } from '../../store/settings';
import { useWorkspaceStore } from '../../store/workspace';
import {
  openAcpSession,
  type AcpSessionEvent,
  type AcpSessionHandle,
} from '../../lib/engine/acp/session';
import { createAcpStdioTransport } from '../../lib/engine/acp/transports/stdio';
import { rejectOptionId } from '../../lib/engine/acp/protocol';
import { normalizeCommandPolicy } from '../../lib/engine/commandPolicy';
import { Icon } from '../icons';

interface Props {
  onOpenSettings?: () => void;
}

const TOOL_KEY: Record<string, TranslationKey> = {
  read: 'acp.tool.read',
  edit: 'acp.tool.edit',
  delete: 'acp.tool.delete',
  move: 'acp.tool.move',
  search: 'acp.tool.search',
  execute: 'acp.tool.execute',
  think: 'acp.tool.think',
  fetch: 'acp.tool.fetch',
  other: 'acp.tool.other',
};

const STATUS_KEY: Record<string, TranslationKey> = {
  pending: 'acp.tool.pending',
  in_progress: 'acp.tool.in_progress',
  completed: 'acp.tool.completed',
  failed: 'acp.tool.failed',
};

function toolKindLabel(t: (k: TranslationKey) => string, kind?: string): string {
  const key = kind ? TOOL_KEY[kind] : undefined;
  return key ? t(key) : t('acp.tool.other');
}

function statusLabel(t: (k: TranslationKey) => string, status: string): string {
  const key = STATUS_KEY[status];
  return key ? t(key) : status;
}

/**
 * ACP paneli — sağ dock'un ACP sekmesi.
 *
 * Harici bir kodlama ajanını (Agent Client Protocol) stdio üzerinden bağlar:
 * ajan seç → `Bağlan` → `initialize` + `session/new` → görev yaz. Ajanın
 * metin/düşünme/araç akışı transkriptte, izin istekleri kartta görünür.
 */
export default function AcpPane({ onOpenSettings }: Props) {
  const t = useT();
  const acpAgents = useSettingsStore((s) => s.acpAgents);
  const acpSecrets = useSettingsStore((s) => s.acpSecrets);
  const root = useWorkspaceStore((s) => s.root);
  const approvalMode = useWorkspaceStore((s) => s.approvalMode);

  const status = useAcpStore((s) => s.status);
  const busy = useAcpStore((s) => s.busy);
  const items = useAcpStore((s) => s.items);
  const pending = useAcpStore((s) => s.pending);
  const error = useAcpStore((s) => s.error);
  const agentName = useAcpStore((s) => s.agentName);

  const enabled = useMemo(() => acpAgents.filter((a) => a.enabled), [acpAgents]);
  const [agentId, setAgentId] = useState<string>('');
  const selected = enabled.find((a) => a.id === agentId) ?? enabled[0] ?? null;
  const [prompt, setPrompt] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!selected && enabled.length > 0) setAgentId(enabled[0].id);
  }, [selected, enabled]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items.length, busy]);

  // Uygulama kapanırken/sekme kapatılırken oturumu kapat.
  useEffect(() => {
    return () => {
      void useAcpStore.getState().handle?.dispose();
    };
  }, []);

  const connect = useCallback(async () => {
    if (!selected) return;
    const store = useAcpStore.getState();
    if (!root) {
      store.setStatus('error', t('acp.needWorkspace'));
      return;
    }
    store.reset();
    store.setStatus('connecting');
    try {
      const env = acpSecrets[selected.id] ?? {};
      const transport = createAcpStdioTransport({
        agentId: selected.id,
        command: selected.command,
        args: selected.args,
        env,
        cwd: root,
      });
      let handle: AcpSessionHandle | null = null;
      // İzin istekleri `requestPermission` çağrısı üzerinden gelir (aşağıda);
      // onEvent yalnızca transkript olaylarını uygular — `permission` olayı
      // store'a bilgi olarak düşer, kuyruğa ikinci kez eklenmez.
      const onEvent = (e: AcpSessionEvent) => {
        useAcpStore.getState().applyEvent(e);
      };
      handle = await openAcpSession({
        command: selected.command,
        args: selected.args,
        env,
        cwd: root,
        approvalMode,
        // Komut kademesi `off`/`readonly` ise ajanın terminal ve komut
        // çağrıları kapalıdır; canlı okuyucu açık oturumda da geçerli olur.
        commandPolicy: normalizeCommandPolicy(useSettingsStore.getState().commandPolicy),
        getCommandPolicy: () => normalizeCommandPolicy(useSettingsStore.getState().commandPolicy),
        transport,
        onEvent,
        requestPermission: (req) => useAcpStore.getState().requestPermission(req),
      });
      const st = useAcpStore.getState();
      st.setHandle(handle);
      st.setAgent(handle.agentName, handle.agentVersion);
      st.setStatus('connected');
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      useAcpStore.getState().setStatus('error', t('acp.startFailed', { message }));
    }
  }, [selected, root, approvalMode, acpSecrets, t]);

  const disconnect = useCallback(async () => {
    const st = useAcpStore.getState();
    await st.handle?.dispose().catch(() => {});
    st.reset();
  }, []);

  const send = useCallback(async () => {
    const text = prompt.trim();
    const st = useAcpStore.getState();
    if (!text || !st.handle || st.busy) return;
    setPrompt('');
    st.setBusy(true);
    try {
      await st.handle.prompt(text);
    } catch {
      // Hata `error` olayıyla transkripte düştü.
    } finally {
      useAcpStore.getState().setBusy(false);
    }
  }, [prompt]);

  const cancel = useCallback(() => {
    void useAcpStore.getState().handle?.cancel();
  }, []);

  const decidePermission = useCallback((allow: boolean) => {
    const st = useAcpStore.getState();
    const p = st.pending;
    if (!p) return;
    if (allow) {
      const opt =
        p.request.options.find((o) => o.kind === 'allow_once') ??
        p.request.options.find((o) => o.kind === 'allow_always') ??
        p.request.options[0];
      st.resolvePermission(opt?.optionId ?? null);
    } else {
      st.resolvePermission(rejectOptionId(p.request));
    }
  }, []);

  const connected = status === 'connected';

  return (
    <div className="acp-pane">
      <div className="acp-head">
        <div className="acp-agent-row">
          <Icon name="spark" size="sm" />
          <select
            className="input acp-agent-select"
            value={selected?.id ?? ''}
            disabled={connected || status === 'connecting'}
            aria-label={t('acp.agent')}
            onChange={(e) => setAgentId(e.target.value)}
          >
            {enabled.length === 0 ? <option value="">{t('acp.empty')}</option> : null}
            {enabled.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          {connected ? (
            <button className="mini-btn" onClick={() => void disconnect()}>
              {t('acp.stop')}
            </button>
          ) : (
            <button
              className="mini-btn"
              disabled={!selected || status === 'connecting'}
              onClick={() => void connect()}
            >
              {status === 'connecting' ? t('acp.connecting') : t('acp.start')}
            </button>
          )}
        </div>
        <div className="acp-status-row">
          <span className={`acp-dot ${connected ? 'on' : ''}`} aria-hidden="true" />
          <span className="acp-status-text">
            {connected
              ? `${agentName || t('acp.agentLabel')} · ${t('acp.connected')}`
              : t('acp.disconnected')}
          </span>
          <span className="acp-mode">
            {t('acp.modeLabel')}: {approvalMode}
          </span>
        </div>
      </div>

      {enabled.length === 0 ? (
        <div className="acp-empty">
          <div className="acp-empty-title">{t('acp.empty')}</div>
          <div className="acp-empty-hint">{t('acp.emptyHint')}</div>
          {onOpenSettings ? (
            <button className="mini-btn" onClick={onOpenSettings}>
              {t('acp.openSettings')}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="acp-transcript" ref={scrollRef}>
            {items.map((item) => (
              <AcpItem key={itemKey(item)} item={item} t={t} />
            ))}
            {busy ? <div className="acp-busy">{t('acp.connecting')}</div> : null}
          </div>

          {pending ? (
            <div className="acp-permission">
              <div className="acp-permission-title">
                <Icon name="alert-triangle" size="sm" />
                {t('acp.permission.title')}
              </div>
              <div className="acp-permission-subject">
                {pending.request.toolCall.title ?? pending.request.toolCall.toolCallId}
              </div>
              <div className="acp-permission-actions">
                <button className="btn btn-primary btn-sm" onClick={() => decidePermission(true)}>
                  {t('acp.permission.allow')}
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => decidePermission(false)}>
                  {t('acp.permission.reject')}
                </button>
              </div>
            </div>
          ) : null}

          {error ? <div className="acp-error">{error}</div> : null}

          <div className="acp-composer">
            <textarea
              className="input acp-input"
              value={prompt}
              rows={2}
              placeholder={t('acp.promptPlaceholder')}
              disabled={!connected || busy}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            {busy ? (
              <button className="mini-btn" onClick={cancel} title={t('acp.cancel')}>
                <Icon name="square" size="sm" />
                {t('acp.cancel')}
              </button>
            ) : (
              <button
                className="mini-btn"
                disabled={!connected || !prompt.trim()}
                onClick={() => void send()}
              >
                {t('acp.send')}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function itemKey(item: AcpTranscriptItem): string {
  if (item.kind === 'tool') return `tool-${item.toolCallId}`;
  return item.id;
}

function AcpItem({
  item,
  t,
}: {
  item: AcpTranscriptItem;
  t: (k: TranslationKey, p?: Record<string, string | number>) => string;
}) {
  switch (item.kind) {
    case 'user':
      return (
        <div className="acp-msg acp-msg-user">
          <div className="acp-msg-role">{t('acp.you')}</div>
          <div className="acp-msg-body">{item.text}</div>
        </div>
      );
    case 'assistant':
      return (
        <div className="acp-msg acp-msg-agent">
          <div className="acp-msg-role">{t('acp.agentLabel')}</div>
          <div className="acp-msg-body">{item.text}</div>
        </div>
      );
    case 'thought':
      return (
        <div className="acp-msg acp-msg-thought">
          <div className="acp-msg-role">{t('acp.thought')}</div>
          <div className="acp-msg-body">{item.text}</div>
        </div>
      );
    case 'tool':
      return <AcpToolCard item={item} t={t} />;
    case 'plan':
      return (
        <div className="acp-plan">
          <div className="acp-plan-title">{t('acp.plan.title')}</div>
          <ul>
            {item.entries.map((e, i) => (
              <li key={i} className={`acp-plan-item ${e.status}`}>
                {e.content}
              </li>
            ))}
          </ul>
        </div>
      );
    case 'notice':
      return <div className="acp-notice">{item.text}</div>;
    case 'error':
      return <div className="acp-error">{item.text}</div>;
  }
}

function AcpToolCard({ item, t }: { item: AcpToolItem; t: (k: TranslationKey) => string }) {
  return (
    <div className={`acp-tool ${item.status}`}>
      <div className="acp-tool-head">
        <span className="acp-tool-kind">{toolKindLabel(t, item.toolKind)}</span>
        <span className="acp-tool-title">{item.title}</span>
        <span className="acp-tool-status">{statusLabel(t, item.status)}</span>
      </div>
      {item.summary ? <pre className="acp-tool-summary">{item.summary}</pre> : null}
      {item.locations && item.locations.length > 0 ? (
        <div className="acp-tool-locs">
          {item.locations.map((l, i) => (
            <span key={i} className="acp-tool-loc">
              {l.path}
              {l.line !== undefined ? `:${l.line}` : ''}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
