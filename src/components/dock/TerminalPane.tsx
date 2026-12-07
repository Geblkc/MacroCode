import { useMemo, useState } from 'react';
import { useT } from '../../lib/i18n';
import { useSessionStore } from '../../store/session';
import { collectCommands } from '../../lib/artifacts';
import { formatDuration } from '../../lib/turns';
import { Icon } from '../icons';

const NO_MESSAGES: never[] = [];

function formatClock(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Terminal sekmesi — **salt-okunur** komut çıktısı.
 *
 * Prototip `design/macrocode-desktop.html` `.exec-row` + `.exec-out`:
 * her komut bir satırda `komut · süre · çıkış N` olarak listelenir; seçili
 * komutun çıktısı altında `<pre>` içinde açılır.
 *
 * Yeni bir shell **başlatılmaz**; oturumdaki `exec` / `exec_readonly` araç
 * sonuçlarından türetilir (`collectCommands`). Komut metni, süre ve çıkış
 * kodu gerçek çağrı/sonuç kayıtlarından gelir — uydurulmaz.
 */
export default function TerminalPane() {
  const t = useT();
  const session = useSessionStore((s) =>
    s.activeSessionId ? (s.sessions.find((x) => x.id === s.activeSessionId) ?? null) : null,
  );
  const messages = session?.messages ?? NO_MESSAGES;
  const commands = useMemo(() => collectCommands(messages), [messages]);

  /** Açık komutun kimliği — prototip tek çıktı bloğu gösterir. */
  const [openId, setOpenId] = useState<string | null>(null);
  const active = commands.find((c) => c.id === openId) ?? commands[0] ?? null;

  if (commands.length === 0) {
    return (
      <div className="artifact-empty">
        <Icon name="terminal" size="lg" />
        <b>{t('terminalPanel.empty')}</b>
        <span>{t('terminalPanel.emptyHint')}</span>
      </div>
    );
  }

  return (
    <div className="artifact-terminal">
      <div className="artifact-sec-head artifact-terminal-head">
        <Icon name="terminal" size="sm" />
        <h3>{t('terminalPanel.title')}</h3>
        <span className="artifact-sec-count">
          {t('terminalPanel.count', { count: commands.length })}
        </span>
      </div>

      <p className="empty-note">{t('terminalPanel.hint')}</p>

      <div className="exec-rows">
        {commands.map((cmd) => {
          const isActive = active?.id === cmd.id;
          const failed = cmd.exitCode !== undefined ? cmd.exitCode !== 0 : cmd.isError;
          return (
            <button
              key={cmd.id}
              type="button"
              className={`exec-row${isActive ? ' active' : ''}${failed ? ' err' : ''}`}
              onClick={() => setOpenId(isActive ? null : cmd.id)}
              aria-expanded={isActive}
              title={cmd.command || cmd.output.split('\n')[0]}
            >
              <Icon name={failed ? 'x' : 'check'} size="sm" />
              <span className="exec-cmd">{cmd.command || t('terminalPanel.noCommand')}</span>
              <span className="exec-time">
                {cmd.ms !== undefined ? formatDuration(cmd.ms) : ''}
              </span>
              <span className="exec-ok">
                {cmd.exitCode !== undefined
                  ? t('terminalPanel.exit', { code: cmd.exitCode })
                  : formatClock(cmd.ts)}
              </span>
            </button>
          );
        })}
      </div>

      {active ? (
        <pre className="exec-out" aria-label={t('terminalPanel.outputAria')}>
          {active.output}
        </pre>
      ) : null}
    </div>
  );
}
