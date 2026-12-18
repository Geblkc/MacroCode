import { useEffect, useMemo, useRef, useState } from 'react';
import type { ToolEvent } from '../types';
import { useT } from '../lib/i18n';
import { cancelExec } from '../lib/engine/tools/shell';
import { highlight, isKnownLang } from '../lib/highlight';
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
import { Icon } from './icons';

interface Props {
  tool: ToolEvent;
}

/** Açılan kartta varsayılan gösterilen satır sayısı (kalanı "tümünü göster"). */
const PREVIEW_LINES = 200;

/** İçeriği kod olarak renklendirilen araçlar (diğerleri düz metin kalır). */
const CODE_TOOLS = new Set(['read_file', 'write_file', 'edit_file']);

/** Hedef yoldan dil uzantısı; bilinmiyorsa null (renklendirme yok). */
function outputLang(tool: ToolEvent, kind: string): string | null {
  if (kind === 'json') return 'json';
  if (kind === 'diff' || !CODE_TOOLS.has(tool.name)) return null;
  const target = (tool.target || tool.args || '').split(' · ')[0].trim();
  const base = target.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = base.slice(dot + 1).toLowerCase();
  return isKnownLang(ext) ? ext : null;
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
  const label = tool.name;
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
  const lang = useMemo(() => outputLang(tool, kind), [tool, kind]);
  const highlighted = useMemo(() => {
    if (!lang) return null;
    try {
      return highlight(preview.lines.join('\n'), lang);
    } catch {
      return null;
    }
  }, [lang, preview.lines]);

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
          <span
            className={`tool-status${awaiting ? ' wait' : running ? ' run' : failed ? ' err' : ' ok'}`}
            title={statusLabel}
            aria-hidden="true"
          >
            {running ? (
              <i className="spin" />
            ) : (
              <Icon
                name={awaiting ? 'clock' : failed ? 'x' : 'check'}
                size="sm"
                className={failed ? 'is-err' : awaiting ? 'is-warn' : 'is-ok'}
              />
            )}
          </span>
          <span className="tool-name">{label}</span>
          {target ? (
            <span className="tool-target" title={target}>
              {compactToolTarget(tool.name, target)}
            </span>
          ) : null}
          {tool.ms !== undefined ? <span className="tool-dur">{formatMs(tool.ms)}</span> : null}
          <span className="tool-state-label">{statusLabel}</span>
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
                <Icon name={copied ? 'check' : 'copy'} size="sm" />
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
                    {highlighted && highlighted[i]
                      ? highlighted[i].map((tk, j) =>
                          tk.cls ? (
                            <span key={j} className={tk.cls}>
                              {tk.text}
                            </span>
                          ) : (
                            tk.text
                          ),
                        )
                      : line.length > 0
                        ? line
                        : ' '}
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
