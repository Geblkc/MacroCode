/**
 * MacroCode — İkon seti
 *
 * Tek kaynak: 16×16 ızgara, 1.5px stroke, `currentColor`, dolgu yok.
 * Emoji KULLANILMAZ (tutarlı tipografik dil için).
 *
 * Kullanım:  <Icon name="wrench" />  ·  <Icon name="copy" size="sm" />
 */

import type { ReactNode } from 'react';

export type IconName =
  | 'chevron-down'
  | 'chevron-right'
  | 'chevron-up'
  | 'arrow-up'
  | 'search'
  | 'plus'
  | 'x'
  | 'check'
  | 'copy'
  | 'trash'
  | 'pencil'
  | 'settings'
  | 'eye'
  | 'eye-off'
  | 'alert-triangle'
  | 'circle-dot'
  | 'terminal'
  | 'folder'
  | 'file-code'
  | 'wrench'
  | 'list-checks'
  | 'cpu'
  | 'key'
  | 'activity'
  | 'bar-chart'
  | 'coins'
  | 'image'
  | 'play'
  | 'square'
  | 'download'
  | 'upload'
  | 'eraser'
  | 'globe'
  | 'refresh'
  | 'clock'
  | 'archive'
  | 'spark'
  | 'user'
  | 'message'
  | 'branch'
  | 'info'
  | 'panel'
  | 'sliders'
  | 'users'
  | 'fullscreen'
  | 'fullscreen-exit'
  | 'more-horizontal';

const P: Record<IconName, ReactNode> = {
  'chevron-down': <path d="M4 6.5 8 10.5 12 6.5" />,
  'chevron-right': <path d="M6.5 4 10.5 8 6.5 12" />,
  'chevron-up': <path d="M4 9.5 8 5.5 12 9.5" />,
  'arrow-up': <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </>
  ),
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  x: <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />,
  check: <path d="M3 8.5 6.2 11.7 13 4.9" />,
  copy: (
    <>
      <path d="M5.5 3.5h7v7" />
      <path d="M3.5 5.5v7h7" />
    </>
  ),
  trash: <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5M6.5 7v4M9.5 7v4" />,
  pencil: (
    <>
      <path d="M11.2 2.8l2 2L6 12H4v-2z" />
      <path d="M9.4 4.6l2 2" />
    </>
  ),
  settings: (
    <>
      <path d="M6.78 1.06 9.22 1.06 9.59 3.1 10.34 3.41 12.04 2.22 13.78 3.96 12.59 5.66 12.9 6.41 14.94 6.78 14.94 9.22 12.9 9.59 12.59 10.34 13.78 12.04 12.04 13.78 10.34 12.59 9.59 12.9 9.22 14.94 6.78 14.94 6.41 12.9 5.66 12.59 3.96 13.78 2.22 12.04 3.41 10.34 3.1 9.59 1.06 9.22 1.06 6.78 3.1 6.41 3.41 5.66 2.22 3.96 3.96 2.22 5.66 3.41 6.41 3.1Z" />
      <circle cx="8" cy="8" r="2.15" />
    </>
  ),
  eye: (
    <>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="1.9" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="1.9" />
      <path d="M2.5 2.5l11 11" />
    </>
  ),
  'alert-triangle': (
    <>
      <path d="M8 2.2 1.8 13.2h12.4z" />
      <path d="M8 6.4v3.2M8 11.4h.01" />
    </>
  ),
  'circle-dot': (
    <>
      <circle cx="8" cy="8" r="6.2" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  terminal: <path d="M3 2.5v11M3 2.5h6.5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3M5.8 6 7.6 8l-1.8 2" />,
  folder: (
    <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3L8 4.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />
  ),
  'file-code': (
    <>
      <path d="M5 1.8H3.5A1.5 1.5 0 0 0 2 3.3v9.4A1.5 1.5 0 0 0 3.5 14h9a1.5 1.5 0 0 0 1.5-1.5V3.3A1.5 1.5 0 0 0 12.5 1.8H11" />
      <path d="M8 1.8v4M6 3.8h4" />
    </>
  ),
  wrench: (
    <path d="M10.8 2.2a3.1 3.1 0 0 0-2.9 4.2L2.3 11.9a1.4 1.4 0 0 0 2 2l5.5-5.6a3.1 3.1 0 0 0 4.2-2.9l-2 2-1.9-1.9z" />
  ),
  'list-checks': <path d="M2.5 4.5h2v2h-2zM2.5 9.5h2v2h-2zM7 5.5h7M7 10.5h7" />,
  cpu: <path d="M5 2.5v3M11 2.5v3M3.5 5.5h9v5a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 10.5z" />,
  key: <path d="M4 7V5a4 4 0 0 1 8 0v2M3 7h10v7H3z" />,
  activity: <path d="M1.5 8h3l2-5 3 10 2-5h3" />,
  'bar-chart': (
    <>
      <path d="M2.5 13.5h11" />
      <path d="M4 13.5V9" />
      <path d="M8 13.5V5" />
      <path d="M12 13.5V7.5" />
    </>
  ),
  coins: (
    <>
      <path d="M8 2.5c3 0 5.5 1 5.5 2.2S11 7 8 7 2.5 6 2.5 4.7 5 2.5 8 2.5z" />
      <path d="M2.5 4.7v6.6c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2V4.7" />
    </>
  ),
  image: (
    <>
      <path d="M2.5 3.5h11v9h-11z" />
      <path d="M2.5 10 6 7l3 2.5L11 8l2.5 2.5" />
      <circle cx="5.5" cy="6" r="0.9" />
    </>
  ),
  play: <path d="M5 3.5 12 8l-7 4.5z" />,
  square: <path d="M4 4h8v8H4z" />,
  download: <path d="M8 2v8M5 7l3 3 3-3M3 12.5h10" />,
  upload: <path d="M8 11V3M5 6l3-3 3 3M3 12.5h10" />,
  eraser: (
    <>
      <path d="M6.2 3.4 2.8 6.8a1.6 1.6 0 0 0 0 2.3l3.2 3.2a1.6 1.6 0 0 0 2.3 0l4.8-4.8a1.6 1.6 0 0 0 0-2.3L11.6 3.4a1.6 1.6 0 0 0-2.3 0z" />
      <path d="M5.4 8.2 9.8 3.9M8.2 12.6H14" />
    </>
  ),
  globe: (
    <>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M1.8 8h12.4M8 1.8c1.7 1.9 2.6 3.9 2.6 6.2S9.7 12.3 8 14.2C6.3 12.3 5.4 10.3 5.4 8S6.3 3.7 8 1.8z" />
    </>
  ),
  refresh: <path d="M13.5 8a5.5 5.5 0 1 1-1.7-4M13.5 2v3.5H10" />,
  clock: (
    <>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M8 4.5V8l2.5 1.5" />
    </>
  ),
  // Arşiv kutusu: oturumu "kenara alma" (geri alınabilir) eylemi.
  archive: (
    <>
      <path d="M2 4.5h12V6H2z" />
      <path d="M3.2 6h9.6l-.7 7.5H3.9z" />
      <path d="M6.4 8.6h3.2" />
    </>
  ),
  spark: <path d="M8 1.8l1.5 3.7 3.7 1.5-3.7 1.5L8 12.2 6.5 8.5 2.8 7l3.7-1.5z" />,
  user: (
    <>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 13.5a5 5 0 0 1 10 0" />
    </>
  ),
  message: <path d="M2.5 3.5h11v8h-6l-3 2.5v-2.5h-2z" />,
  branch: (
    <>
      <circle cx="4.5" cy="4" r="1.8" />
      <circle cx="4.5" cy="12" r="1.8" />
      <circle cx="11.5" cy="6.5" r="1.8" />
      <path d="M4.5 5.8v4.4M11.5 8.3c0 2-2 2.2-3.6 2.6" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M8 7.2v4M8 4.9h.01" />
    </>
  ),
  panel: <path d="M2.5 3.5h11v9h-11zM6.5 3.5v9" />,
  fullscreen: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  'fullscreen-exit': <path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5" />,
  'more-horizontal': (
    <>
      <circle cx="3.5" cy="8" r="1.1" />
      <circle cx="8" cy="8" r="1.1" />
      <circle cx="12.5" cy="8" r="1.1" />
    </>
  ),
  sliders: (
    <>
      <path d="M2.5 5h1.9M7.6 5h5.9M2.5 11h5.9M11.6 11h1.9" />
      <circle cx="6" cy="5" r="1.6" />
      <circle cx="10" cy="11" r="1.6" />
    </>
  ),
  users: (
    <>
      <circle cx="5.5" cy="5" r="2.2" />
      <path d="M1.5 13a4 4 0 0 1 8 0" />
      <path d="M10.5 3.2a2.2 2.2 0 0 1 0 4.1" />
      <path d="M11.5 9.4a4 4 0 0 1 3 3.6" />
    </>
  ),
};

export interface IconProps {
  name: IconName;
  /** 'sm' = 13px, 'lg' = 20px, 'md' = 16px (varsayılan) */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  title?: string;
}

export function Icon({ name, size = 'md', className, title }: IconProps) {
  const cls = size === 'md' ? 'icon' : `icon icon-${size}`;
  return (
    <svg
      className={className ? `${cls} ${className}` : cls}
      viewBox="0 0 16 16"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {P[name]}
    </svg>
  );
}

/** Model/araç yetenek rozetleri için ikon eşlemesi. */
export const CAP_ICON = {
  tools: 'wrench',
  vision: 'eye',
  reasoning: 'spark',
} as const;
