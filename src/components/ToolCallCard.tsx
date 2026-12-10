import { useEffect, useMemo, useRef, useState } from 'react';
import type { ToolEvent } from '../types';
import { useT } from '../lib/i18n';
import { AGENT_TOOL_LABEL } from '../lib/agentActivity';
import { cancelExec } from '../lib/engine/tools/shell';
import {
  compactToolTarget,
  detectOutputKind,
  formatBytes,
  normalizeOutput,
  outputStats,
  previewLines,
  prettyJson,
  splitExecOutput,
} from '../lib/toolOutputDisplay';
import { Icon, type IconName } from './icons';

interface Props {
  tool: ToolEvent;
}

/** Açılan kartta varsayılan gösterilen satır sayısı (kalanı "tümünü göster"). */
const PREVIEW_LINES = 200;

/** Araç adı → ikon eşlemesi. */
const TOOL_ICON: Record<string, IconName> = {
  read_file: 'file-code',
  write_file: 'file-code',
  edit_file: 'file-code',
  propose_patch: 'wrench',
  exec: 'terminal',
  grep: 'search',
  glob: 'folder',
  list_dir: 'folder',
  todo: 'list-checks',
  plan: 'list-checks',
  subagent: 'cpu',
  create_snapshot: 'clock',
};

function toolIcon(name: string): IconName {
  return TOOL_ICON[name] ?? 'wrench';
}

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1).replace(/\.0$/, '')}s` : `${ms}ms`;
}

/** Diff görünümünde satır tonu (`+++` / `---` başlıkları nötr kalır). */
function diffLineClass(line: string): string {
  if (/^(\+\+\+|---)\s/.test(line)) return 'ctx';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  if (line.startsWith('@@')) return 'hunk';
  return 'ctx';
}

export default function ToolCallCard({ tool }: Props) {
  const t = useT();
  // Çalışan exec otomatik açılır → canlı çıktı görünür olur.
  const isExecTool = tool.name === 'exec' || tool.name === 'exec_readonly';
  const [open, setOpen] = useState(() => isExecTool && tool.status === 'run');
  const [showAll, setShowAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const outRef = useRef<HTMLPreElement>(null);
  const copyTimer = useRef<number | null>(null);

  const raw = tool.output ?? '';
  const hasOutput = raw.trim().length > 0;
  const failed = tool.status === 'err';
  const awaiting = tool.awaitingApproval === true;
  const running = tool.status === 'run' && !awaiting;
  const canCancel = running && isExecTool;
  const statusLabel = awaiting
    ? t('approval.pending')
    : running
      ? t('tool.running')
      : failed
        ? t('tool.failed')
        : t('tool.done');
  const labelKey = AGENT_TOOL_LABEL[tool.name];
  const label = labelKey ? t(labelKey) : tool.name;
  const target = tool.target || tool.args;

  // Ham çıktıyı bir kez çöz: exec işaretleri, ANSI, JSON/diff türü.
  const exec = useMemo(() => (isExecTool ? splitExecOutput(raw) : null), [isExecTool, raw]);
  const body = useMemo(() => (exec ? exec.stdout : normalizeOutput(raw)), [exec, raw]);
  const kind = useMemo(() => detectOutputKind(body), [body]);
  const text = kind === 'json' ? prettyJson(body) : body;
  const stats = useMemo(() => outputStats(text), [text]);
  const preview = useMemo(
    () => previewLines(text, showAll ? Number.MAX_SAFE_INTEGER : PREVIEW_LINES),
    [text, showAll],
  );

  // Hata sonradan geldiğinde çıktıyı kendiliğinden aç (sebep görünür olsun).
  useEffect(() => {
    if (failed && hasOutput) setOpen(true);
  }, [failed, hasOutput]);

  // Canlı exec'te yeni çıktı geldikçe en alta kaydır.
  useEffect(() => {
    if (running && outRef.current) {
      outRef.current.scrollTop = outRef.current.scrollHeight;
    }
  }, [raw, running]);

  // Kopyalama geri bildirimi zamanlayıcısını temizle.
  useEffect(
    () => () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const copyOutput = () => {
    void (async () => {
      try {
        // İşaretleri değil, ekranda görünen gövdeyi kopyala.
        const copyText = exec ? [text, exec.stderr].filter(Boolean).join('\n') : text;
        await navigator.clipboard.writeText(copyText);
        setCopied(true);
        if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(false), 1200);
      } catch {
        // Pano erişimi yoksa sessizce geç.
      }
    })();
  };

  return (
    <div
      className={`tool${failed ? ' tool-failed' : ''}${running ? ' tool-running' : ''}${awaiting ? ' tool-awaiting' : ''}`}
    >
      <div className="tool-head">
        <button
          className="tool-toggle"
          onClick={() => hasOutput && setOpen((v) => !v)}
          aria-expanded={hasOutput ? open : undefined}
          aria-label={`${label}${target ? ` — ${target}` : ''} — ${statusLabel}`}
        >
          <span className="tool-ico">
            <Icon name={toolIcon(tool.name)} size="sm" />
          </span>
          <span className="tool-name">{label}</span>
          {target ? (
            <span className="tool-target" title={target}>
              {compactToolTarget(tool.name, target)}
            </span>
          ) : null}
          {tool.ms !== undefined ? <span className="tool-dur">{formatMs(tool.ms)}</span> : null}
          <span className="tool-state">
            <span
              className={`tool-status${awaiting ? ' wait' : running ? ' run' : failed ? ' err' : ' ok'}`}
              title={statusLabel}
              aria-hidden="true"
            >
              <Icon
                name={awaiting ? 'clock' : running ? 'refresh' : failed ? 'x' : 'check'}
                size="sm"
              />
            </span>
            <span className="tool-state-label">{statusLabel}</span>
          </span>
          {hasOutput ? <Icon name="chevron-down" size="sm" className="tool-chev" /> : null}
        </button>
        {canCancel ? (
          <button
            className="tool-stop"
            onClick={() => void cancelExec(tool.id)}
            title={t('common.cancel')}
            aria-label={t('common.cancel')}
          >
            <Icon name="x" size="sm" />
          </button>
        ) : null}
      </div>

      {hasOutput && open ? (
        <div className="tool-out-wrap">
          <div className="tool-out-meta">
            <span className="tool-out-label">{t('tool.output')}</span>
            <span className="tool-out-facts">
              {exec && exec.exitCode !== null ? (
                <span className={`tool-exit ${exec.exitCode === 0 ? 'ok' : 'err'}`}>
                  {t('tool.exitCode', { code: exec.exitCode })}
                </span>
              ) : null}
              {stats.lines > 0 ? <span>{t('tool.lineCount', { count: stats.lines })}</span> : null}
              {stats.bytes > 0 ? <span>{formatBytes(stats.bytes)}</span> : null}
              <button
                type="button"
                className={`tool-copy${copied ? ' copied' : ''}`}
                onClick={copyOutput}
                title={t('tool.copyOutput')}
                aria-label={t('tool.copyOutput')}
              >
                {copied ? t('common.copied') : t('common.copy')}
              </button>
            </span>
          </div>

          {body ? (
            <div className={`tool-out-body${kind === 'diff' ? ' is-diff' : ''}`}>
              <pre className="tool-out" ref={outRef}>
                {preview.lines.map((line, i) => (
                  <span
                    key={i}
                    className={`tool-line${kind === 'diff' ? ` ${diffLineClass(line)}` : ''}`}
                  >
                    {line.length > 0 ? line : ' '}
                  </span>
                ))}
              </pre>
              {preview.hidden > 0 ? (
                <button type="button" className="tool-out-more" onClick={() => setShowAll(true)}>
                  {t('tool.showAllLines', { count: preview.hidden })}
                </button>
              ) : showAll && stats.lines > PREVIEW_LINES ? (
                <button type="button" className="tool-out-more" onClick={() => setShowAll(false)}>
                  {t('tool.showLess')}
                </button>
              ) : null}
            </div>
          ) : running ? (
            <div className="tool-out-waiting">{t('tool.waitingOutput')}</div>
          ) : null}

          {exec && exec.stderr ? (
            <div className="tool-out-err">
              <div className="tool-out-err-head">{t('tool.stderrLabel')}</div>
              <pre className="tool-out">
                {exec.stderr.split('\n').map((line, i) => (
                  <span key={i} className="tool-line err">
                    {line.length > 0 ? line : ' '}
                  </span>
                ))}
              </pre>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
