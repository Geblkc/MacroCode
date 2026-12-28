import { useMemo } from 'react';
import { useT, type TranslationKey } from '../../lib/i18n';
import { useSessionStore } from '../../store/session';
import { useSessionInsights } from '../../hooks/useSessionInsights';
import {
  artifactProgress,
  buildSessionArtifacts,
  fileStateLetter,
  nextTask,
} from '../../lib/artifacts';
import { shortId } from '../../lib/turns';
import type { ChangedFile } from '../../lib/sessionInsights';
import { useResolvedImages } from '../../hooks/useResolvedImages';
import { Icon } from '../icons';

/** Dosya durum harfinin tam açıklaması (hover `title`). */
const FILE_TOOL_KEY: Record<ChangedFile['tool'], TranslationKey> = {
  edit_file: 'artifacts.fileTool.edit_file',
  write_file: 'artifacts.fileTool.write_file',
  propose_patch: 'artifacts.fileTool.propose_patch',
};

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
  // Faz 10: `artifacts.images[].src` referans olabilir → görüntülemede çözülür.
  const imageSources = useMemo(() => artifacts.images.map((img) => img.src), [artifacts.images]);
  const resolvedSources = useResolvedImages(imageSources);

  const pct = artifactProgress(artifacts.done, artifacts.total);
  const upcoming = nextTask(artifacts.tasks);
  const isEmpty =
    artifacts.total === 0 &&
    artifacts.files.length === 0 &&
    artifacts.snapshots.length === 0 &&
    artifacts.images.length === 0 &&
    artifacts.patches === 0;

  if (!session) return null;

  /**
   * Prototip `.task-progress`: dairesel ilerleme (SVG ring) + "2 / 4 tamamlandı"
   * + sıradaki adım. Ring yarıçapı 15.5 → çevre 2πr ≈ 97.39; `strokeDashoffset`
   * ile yüzde gösterilir. Tamamlanan adım yoksa ring boş kalır.
   */
  const RING_R = 15.5;
  const RING_C = 2 * Math.PI * RING_R;

  return (
    <div className="artifacts">
      {isEmpty ? (
        <div className="artifact-empty">
          <Icon name="spark" size="lg" />
          <b>{t('artifacts.empty')}</b>
          <span>{t('artifacts.emptyHint')}</span>
        </div>
      ) : (
        <div className="artifact-body">
          {/* Görev ilerlemesi — prototip `.task-progress` + `.task-row` */}
          {artifacts.total > 0 ? (
            <section className="artifact-section">
              <div className="task-progress">
                <svg
                  className="task-ring"
                  viewBox="0 0 38 38"
                  role="img"
                  aria-label={t('artifacts.progress', {
                    done: artifacts.done,
                    total: artifacts.total,
                  })}
                >
                  <circle className="track" cx="19" cy="19" r={RING_R} />
                  <circle
                    className="bar"
                    cx="19"
                    cy="19"
                    r={RING_R}
                    strokeDasharray={RING_C}
                    strokeDashoffset={RING_C * (1 - pct / 100)}
                  />
                </svg>
                <div className="progress-main">
                  <strong>
                    {t('artifacts.progressDone', {
                      done: artifacts.done,
                      total: artifacts.total,
                    })}
                  </strong>
                  {upcoming ? (
                    <span title={upcoming.text}>
                      {t('artifacts.nextStep', { text: upcoming.text })}
                    </span>
                  ) : null}
                </div>
              </div>

              <ol className="task-rows">
                {artifacts.tasks.map((task) => {
                  const isNow = upcoming?.id === task.id;
                  return (
                    <li
                      key={task.id}
                      className={`task-row${task.done ? ' done' : ''}${isNow ? ' now' : ''}`}
                    >
                      <Icon name={task.done ? 'check' : 'circle-dot'} size="sm" />
                      <span className="task-row-text">{task.text}</span>
                      <span className="task-row-id">{task.id}</span>
                    </li>
                  );
                })}
              </ol>
            </section>
          ) : null}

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
                    title={`${file.path}\n${t(FILE_TOOL_KEY[file.tool])}`}
                    onClick={onOpenChanges}
                    disabled={!onOpenChanges}
                  >
                    <span className={`artifact-file-state ${file.status}`} aria-hidden="true">
                      {fileStateLetter(file.tool)}
                    </span>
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
                    <Icon name="clock" size="sm" />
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

          {/* Ekler — prototip bu bölümü boşken de gösterir ("Bu turda ek yok"). */}
          <section className="artifact-section">
            <div className="artifact-sec-head">
              <Icon name="image" size="sm" />
              <h3>{t('artifacts.media')}</h3>
              <span className="artifact-sec-count">{artifacts.images.length}</span>
            </div>
            {artifacts.images.length > 0 ? (
              <div className="artifact-media">
                {artifacts.images.map((img, i) => {
                  const src = resolvedSources[i];
                  if (!src) return null;
                  return (
                    <a
                      key={`${img.ts}-${i}`}
                      className="artifact-shot"
                      href={src}
                      target="_blank"
                      rel="noreferrer"
                      title={t('artifacts.media')}
                    >
                      <img src={src} alt={`${t('artifacts.media')} ${i + 1}`} loading="lazy" />
                    </a>
                  );
                })}
              </div>
            ) : (
              <p className="empty-note">{t('artifacts.noMedia')}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
