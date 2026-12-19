import { useEffect, useRef, useState } from 'react';
import {
  dismissToast,
  pauseToast,
  resumeToast,
  subscribeToasts,
  type ToastItem,
} from '../lib/toast';
import { Icon } from './icons';
import { useT } from '../lib/i18n';

const EXIT_MS = 180;

interface RenderedToast extends ToastItem {
  exiting: boolean;
}

/**
 * Toast konteyneri — uygulama kökünde bir kez mount edilir.
 *
 * `role="status"` + `aria-live="polite"`: ekran okuyucular bildirimi duyurur.
 * Kapanan toast'lar kısa bir çıkış animasyonu için `exiting` durumunda tutulur;
 * hover/focus sırasında hem sayaç hem alt süre çubuğu duraklatılır.
 */
export default function ToastHost() {
  const t = useT();
  const [rendered, setRendered] = useState<RenderedToast[]>([]);
  const [pausedIds, setPausedIds] = useState<number[]>([]);
  const exitTimers = useRef<Map<number, number>>(new Map());

  useEffect(() => {
    const timers = exitTimers.current;
    const unsubscribe = subscribeToasts((next) => {
      const nextIds = new Set(next.map((i) => i.id));
      setRendered((prev) => {
        const prevMap = new Map(prev.map((i) => [i.id, i]));
        const out: RenderedToast[] = [];
        for (const item of prev) {
          if (!nextIds.has(item.id)) {
            if (!item.exiting && !timers.has(item.id)) {
              const handle = window.setTimeout(() => {
                timers.delete(item.id);
                setRendered((cur) => cur.filter((x) => x.id !== item.id));
              }, EXIT_MS);
              timers.set(item.id, handle);
            }
            out.push({ ...item, exiting: true });
          } else {
            const pending = timers.get(item.id);
            if (pending !== undefined) {
              window.clearTimeout(pending);
              timers.delete(item.id);
            }
            const fresh = next.find((n) => n.id === item.id)!;
            out.push({ ...fresh, exiting: false });
          }
        }
        for (const item of next) {
          if (!prevMap.has(item.id)) out.push({ ...item, exiting: false });
        }
        return out;
      });
    });

    return () => {
      unsubscribe();
      for (const h of timers.values()) window.clearTimeout(h);
      timers.clear();
    };
  }, []);

  if (rendered.length === 0) return null;

  const setPaused = (id: number, paused: boolean) => {
    setPausedIds((prev) => {
      if (paused) return prev.includes(id) ? prev : [...prev, id];
      return prev.filter((x) => x !== id);
    });
  };

  return (
    <div className="toast-host" role="status" aria-live="polite">
      {rendered.map((item) => {
        const paused = pausedIds.includes(item.id);
        return (
          <div
            key={item.id}
            className={`toast toast-${item.kind}${item.exiting ? ' is-exiting' : ''}${
              paused ? ' is-paused' : ''
            }`}
            onMouseEnter={() => {
              pauseToast(item.id);
              setPaused(item.id, true);
            }}
            onMouseLeave={() => {
              resumeToast(item.id);
              setPaused(item.id, false);
            }}
            onFocus={() => {
              pauseToast(item.id);
              setPaused(item.id, true);
            }}
            onBlur={() => {
              resumeToast(item.id);
              setPaused(item.id, false);
            }}
          >
            <Icon
              name={item.kind === 'ok' ? 'check' : item.kind === 'err' ? 'alert-triangle' : 'info'}
              size="sm"
            />
            <span className="toast-msg">{item.message}</span>
            <button
              className="toast-close"
              onClick={() => dismissToast(item.id)}
              aria-label={t('common.close')}
              title={t('common.close')}
            >
              <Icon name="x" size="sm" />
            </button>
            {item.duration > 0 ? (
              <span
                className="toast-progress"
                aria-hidden="true"
                style={{ animationDuration: `${item.duration}ms` }}
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
