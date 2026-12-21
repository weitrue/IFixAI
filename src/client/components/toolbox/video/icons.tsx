import React from 'react';
import { CaptionAnimation, MotionKind, TransitionKind } from './model';

// 编辑器用到的线性图标，统一 24 视口、1.8 线宽

type IconProps = { size?: number };

const svgProps = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
});

const PATHS = {
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
      <rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  prev: <path d="M7 6v12M18 6l-8 6 8 6z" />,
  next: <path d="M17 6v12M6 6l8 6-8 6z" />,
  undo: <path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />,
  redo: <path d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />,
  plus: <path d="M12 5v14M5 12h14" />,
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </>
  ),
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />,
  split: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M4 10h16M4 15h16" strokeDasharray="2 2" />
    </>
  ),
  safe: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <rect x="7" y="6" width="10" height="10" rx="1" strokeDasharray="2 2" />
    </>
  ),
  download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  film: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4" />
    </>
  ),
  text: <path d="M5 6V5h14v1M12 5v14M9 19h6" />,
  volume: <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />,
  sparkle: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />,
  upload: <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />,
  refresh: <path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    </>
  ),
  minus: <path d="M5 12h14" />,
  swap: <path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />,
};

export type IconName = keyof typeof PATHS;

export const Icon: React.FC<IconProps & { name: IconName }> = ({ name, size = 18 }) => <svg {...svgProps(size)}>{PATHS[name]}</svg>;

// 运动图标：外框代表画面，内框/箭头代表镜头的变化
const MOTION_PATHS: Record<MotionKind, React.ReactNode> = {
  none: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  zoomIn: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <rect x="8" y="9" width="8" height="6" rx="1" />
      <path d="M5.5 7.5l2.5 1.5M18.5 7.5L16 9M5.5 16.5L8 15M18.5 16.5L16 15" />
    </>
  ),
  zoomOut: (
    <>
      <rect x="8" y="9" width="8" height="6" rx="1" />
      <rect x="3" y="5" width="18" height="14" rx="2" strokeDasharray="2.5 2" />
      <path d="M8 9L5.5 7.5M16 9l2.5-1.5M8 15l-2.5 1.5M16 15l2.5 1.5" />
    </>
  ),
  panLeft: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M15 12H8M11 9l-3 3 3 3" />
    </>
  ),
  panRight: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M9 12h7M13 9l3 3-3 3" />
    </>
  ),
  panUp: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M12 16V9M9 11.5L12 8.5l3 3" />
    </>
  ),
  panDown: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M12 8v7M9 12.5l3 3 3-3" />
    </>
  ),
  scroll: (
    <>
      <rect x="6" y="2.5" width="12" height="19" rx="2" />
      <path d="M12 7v8M9.5 12.5L12 15l2.5-2.5" />
    </>
  ),
  custom: (
    <>
      <rect x="3" y="5" width="9" height="7" rx="1" />
      <rect x="12" y="12" width="9" height="7" rx="1" strokeDasharray="2.2 1.8" />
      <path d="M8 13.5l4.5 3" />
    </>
  ),
};

export const MotionIcon: React.FC<IconProps & { motion: MotionKind }> = ({ motion, size = 22 }) => (
  <svg {...svgProps(size)}>{MOTION_PATHS[motion]}</svg>
);

// 转场图标：左右两块代表前后两个镜头
const TRANSITION_PATHS: Record<TransitionKind, React.ReactNode> = {
  none: <path d="M12 4v16M5 7h4v10H5zM15 7h4v10h-4z" />,
  fade: (
    <>
      <rect x="3" y="7" width="11" height="10" rx="1.5" />
      <rect x="10" y="7" width="11" height="10" rx="1.5" strokeDasharray="2 2" />
    </>
  ),
  dipBlack: (
    <>
      <rect x="3" y="7" width="7" height="10" rx="1.5" />
      <rect x="14" y="7" width="7" height="10" rx="1.5" />
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
    </>
  ),
  flash: <path d="M13 3L6 13h5l-1 8 7-10h-5z" />,
  slideLeft: (
    <>
      <rect x="9" y="7" width="12" height="10" rx="1.5" />
      <path d="M7 12H2.5M4.5 10L2.5 12l2 2" />
    </>
  ),
  slideUp: (
    <>
      <rect x="5" y="9" width="14" height="11" rx="1.5" />
      <path d="M12 7V2.5M10 4.5l2-2 2 2" />
    </>
  ),
  zoom: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3.5" />
    </>
  ),
};

export const TransitionIcon: React.FC<IconProps & { transition: TransitionKind }> = ({ transition, size = 22 }) => (
  <svg {...svgProps(size)}>{TRANSITION_PATHS[transition]}</svg>
);

// 字幕入场动画图标：一条字幕条，加上它出现时的变化
const CAPTION_ANIMATION_PATHS: Record<CaptionAnimation, React.ReactNode> = {
  none: <rect x="3.5" y="9" width="17" height="6.5" rx="3.25" />,
  fade: (
    <>
      <rect x="3" y="9" width="11" height="6.5" rx="3.25" />
      <rect x="10" y="9" width="11" height="6.5" rx="3.25" strokeDasharray="2 2" />
    </>
  ),
  rise: (
    <>
      <rect x="3.5" y="5" width="17" height="6.5" rx="3.25" />
      <path d="M12 20v-5M9.5 17.5L12 15l2.5 2.5" />
    </>
  ),
  bounce: (
    <>
      <path d="M12 2.5v3M6.8 4l1.7 2.4M17.2 4l-1.7 2.4" />
      <rect x="5" y="9.5" width="14" height="6.5" rx="3.25" />
      <path d="M4 20h16" />
    </>
  ),
  zoom: (
    <>
      <rect x="2.5" y="6.5" width="19" height="11" rx="5.5" strokeDasharray="2.2 2" />
      <rect x="8" y="10.5" width="8" height="3" rx="1.5" />
    </>
  ),
};

export const CaptionAnimationIcon: React.FC<IconProps & { animation: CaptionAnimation }> = ({ animation, size = 22 }) => (
  <svg {...svgProps(size)}>{CAPTION_ANIMATION_PATHS[animation]}</svg>
);