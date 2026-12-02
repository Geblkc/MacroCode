import { useMemo } from 'react';
import { useT } from '../../lib/i18n';
import { useSessionStore } from '../../store/session';
import { collectCommands } from '../../lib/artifacts';
import { Icon } from '../icons';

const NO_MESSAGES: never[] = [];

function formatClock(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Terminal sekmesi — **salt-okunur** komut çıktısı özeti.
 *
 * Yeni bir shell başlatılmaz; oturumdaki `exec` / `exec_readonly` araç
 * sonuçlarının son 20 tanesi gösterilir. Komutların tamamı zaten sohbette
 * araç kartı olarak durur; bu panel hızlı bir bakış sağlar.
 */
export default function TerminalPane() {
  const t = useT();
  const session = useSessionStore((s) =>
    s.activeSessionId ? (s.sessions.find((x) => x.id === s.activeSessionId) ?? null) : null,
  );
  const messages = session?.messages ?? NO_MESSAGES;
  const commands = useMemo(() => collectCommands(messages), [messages]);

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
        <span className="artifact-sec-count">{commands.length}</span>
      </div>
      <p className="artifact-none">{t('terminalPanel.hint')}</p>
      <div className="artifact-cmds">
        {commands.map((cmd) => (
          <div key={cmd.id} className={`artifact-cmd${cmd.isError ? ' err' : ''}`}>
            <div className="artifact-cmd-head">
              <span className="artifact-cmd-name">{cmd.name}</span>
              <span className="artifact-cmd-time">{formatClock(cmd.ts)}</span>
            </div>
            <pre>{cmd.output}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}
