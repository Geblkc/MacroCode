import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import { useT } from '../../lib/i18n';
import { useSessionStore } from '../../store/session';
import { useSessionInsights } from '../../hooks/useSessionInsights';
import { artifactProgress, buildSessionArtifacts } from '../../lib/artifacts';
import { shortId } from '../../lib/turns';
import { Icon } from '../icons';

interface Props {
  /** "Değişikliklerde aç" — Changes sekmesine geçer. */
  onOpenChanges?: () => void;
  /** Snapshot geri yükleme — mevcut onay akışından geçer. */
  onRestoreSnapshot?: (id: string) => void;
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Artifacts sekmesi — oturumun gerçek çıktıları.
 *
 * Veri kaynakları: görev listesi (`deriveTodoState`), değişen dosyalar
 * (`collectChangedFiles`), `create_snapshot` sonuçları, mesaj ekleri ve yama
 * sayısı. Panelde **mock kart yoktur**; veri yoksa bölüm çizilmez.
 */
export default function ArtifactsPane({ onOpenChanges, onRestoreSnapshot }: Props) {
  const t = useT();
  const { insights } = useSessionInsights();
  const session = useSessionStore((s) =>
    s.activeSessionId ? (s.sessions.find((x) => x.id === s.activeSessionId) ?? null) : null,
  );

  const artifacts = useMemo(() => buildSessionArtifacts(session, insights), [session, insights]);

  const pct = artifactProgress(artifacts.done, artifacts.total);
  const isEmpty =
    artifacts.total === 0 &&
    artifacts.files.length === 0 &&
    artifacts.snapshots.length === 0 &&
    artifacts.images.length === 0 &&
    artifacts.patches === 0;

  if (!session) return null;

  return (
    <div className="artifacts">
      <header className="artifact-head">
        <div className="artifact-head-main">
          <span className="artifact-kicker">{t('artifacts.kicker')}</span>
          <h2 className="artifact-title" title={artifacts.title}>
            {artifacts.title}
          </h2>
          <div className="artifact-meta">
            <span>{formatClock(artifacts.updatedAt)}</span>
            <span className="artifact-dot" aria-hidden="true" />
            <span>
              {artifacts.files.length} {t('artifacts.filesUnit')}
            </span>
            {artifacts.patches > 0 ? (
              <>
                <span className="artifact-dot" aria-hidden="true" />
                <span>
                  {artifacts.patches} {t('artifacts.patchUnit')}
                </span>
              </>
            ) : null}
          </div>
        </div>
        <div
          className="artifact-ring"
          style={{ '--pct': `${pct}%` } as CSSProperties}
          role="img"
          aria-label={t('artifacts.progress', { done: artifacts.done, total: artifacts.total })}
        >
          <span>{pct}%</span>
        </div>
      </header>

      {isEmpty ? (
        <div className="artifact-empty">
          <Icon name="spark" size="lg" />
          <b>{t('artifacts.empty')}</b>
          <span>{t('artifacts.emptyHint')}</span>
        </div>
      ) : (
        <div className="artifact-body">
          <section className="artifact-section">
            <div className="artifact-sec-head">
              <Icon name="list-checks" size="sm" />
              <h3>{t('artifacts.plan')}</h3>
              {artifacts.total > 0 ? (
                <span className="artifact-sec-count">
                  {t('artifacts.progress', {
                    done: artifacts.done,
                    total: artifacts.total,
                  })}
                </span>
              ) : null}
            </div>
            {artifacts.tasks.length === 0 ? (
              <p className="artifact-none">{t('artifacts.noTasks')}</p>
            ) : (
              <ol className="artifact-tasks">
                {artifacts.tasks.map((task) => (
                  <li key={task.id} className={`artifact-task${task.done ? ' done' : ''}`}>
                    <span className="artifact-check" aria-hidden="true">
                      {task.done ? <Icon name="check" size="sm" /> : null}
                    </span>
                    <span className="artifact-task-text">{task.text}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {artifacts.files.length > 0 ? (
            <section className="artifact-section">
              <div className="artifact-sec-head">
                <Icon name="file-code" size="sm" />
                <h3>{t('artifacts.files')}</h3>
                <span className="artifact-sec-count">{artifacts.files.length}</span>
              </div>
              <div className="artifact-files">
                {artifacts.files.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    className="artifact-file"
                    title={file.path}
                    onClick={onOpenChanges}
                    disabled={!onOpenChanges}
                  >
                    <span className={`artifact-file-dot ${file.status}`} aria-hidden="true" />
                    <span className="artifact-file-path">{file.path}</span>
                    {file.count > 1 ? (
                      <span className="artifact-file-count">×{file.count}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {artifacts.snapshots.length > 0 ? (
            <section className="artifact-section">
              <div className="artifact-sec-head">
                <Icon name="clock" size="sm" />
                <h3>{t('artifacts.snapshots')}</h3>
                <span className="artifact-sec-count">{artifacts.snapshots.length}</span>
              </div>
              <ul className="artifact-snaps">
                {artifacts.snapshots.map((snap) => (
                  <li key={`${snap.id}-${snap.ts}`} className="artifact-snap">
                    <div className="artifact-snap-main">
                      <b>{shortId(snap.id)}</b>
                      {snap.label ? <span>{snap.label}</span> : null}
                      <span className="artifact-snap-time">{formatClock(snap.ts)}</span>
                    </div>
                    {onRestoreSnapshot ? (
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => onRestoreSnapshot(snap.id)}
                      >
                        {t('artifacts.restore')}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {artifacts.images.length > 0 ? (
            <section className="artifact-section">
              <div className="artifact-sec-head">
                <Icon name="eye" size="sm" />
                <h3>{t('artifacts.media')}</h3>
                <span className="artifact-sec-count">{artifacts.images.length}</span>
              </div>
              <div className="artifact-media">
                {artifacts.images.map((img, i) => (
                  <a
                    key={`${img.ts}-${i}`}
                    className="artifact-shot"
                    href={img.src}
                    target="_blank"
                    rel="noreferrer"
                    title={t('artifacts.media')}
                  >
                    <img src={img.src} alt={`${t('artifacts.media')} ${i + 1}`} loading="lazy" />
                  </a>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
