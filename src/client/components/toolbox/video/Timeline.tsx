import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AudioClip } from './audio';
import { MotionIcon, TransitionIcon } from './icons';
import { Shot, SourceImage, Timeline as TimelineData, formatDuration, formatSeconds, narrationStale, narrationStart, toFrames } from './model';
import { Waveform } from './NarrationPanel';
import { shotThumb } from './render';

export type SelectMode = 'single' | 'toggle' | 'range';
export type FocusSection = 'transition' | 'caption' | 'narration';

interface TimelineProps {
  timeline: TimelineData;
  images: Map<string, SourceImage>;
  clips: Map<string, AudioClip>;
  busy: Set<string>; // 正在生成配音的镜头
  fps: number;
  selected: Set<string>;
  time: number;
  pps: number; // 每秒对应的像素宽度
  follow: boolean; // 播放时让播放头保持在可视区域
  disabled: boolean;
  actions: React.ReactNode;
  onPpsChange: (pps: number) => void;
  onSelect: (id: string, mode: SelectMode) => void;
  onSeek: (t: number) => void;
  onMove: (from: number, to: number) => void;
  onFocus: (id: string, section: FocusSection) => void;
}

const LEFT = 16; // 时间轴左侧留白
const DRAG_MIME = 'application/x-vm-shot';
export const MIN_PPS = 16;
export const MAX_PPS = 180;

const TRANSITION_LABEL: Record<string, string> = {
  none: '直接切换',
  fade: '淡化',
  dipBlack: '黑场',
  flash: '闪白',
  slideLeft: '左滑',
  slideUp: '上滑',
  zoom: '缩放',
};

// 字幕轨上显示的文字：跟随旁白时是旁白文字，否则是单独填写的字幕；片头片尾不显示字幕
const captionOf = (shot: Shot): string => {
  if (shot.kind !== 'image') return '';
  if (shot.caption.followNarration && shot.narration.text.trim()) return shot.narration.text.trim();
  return shot.caption.text.trim();
};

// 刻度间隔随缩放变化，保证标签之间至少约 56px
const tickStep = (pps: number): number => [1, 2, 5, 10, 15, 30, 60].find((s) => s * pps >= 56) ?? 60;

const Timeline: React.FC<TimelineProps> = ({
  timeline,
  images,
  clips,
  busy,
  fps,
  selected,
  time,
  pps,
  follow,
  disabled,
  actions,
  onPpsChange,
  onSelect,
  onSeek,
  onMove,
  onFocus,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const seekingRef = useRef(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  const { items, duration } = timeline;
  const width = LEFT * 2 + Math.max(duration, 1) * pps + 80;
  const step = tickStep(pps);

  // 镜头按“到下一个镜头开始”的长度紧挨排列，x = 时间 × pps，播放头位置与画面严格对应
  const spans = useMemo(
    () =>
      items.map((item, i) => {
        const next = items[i + 1];
        return { left: LEFT + item.start * pps, width: Math.max(6, ((next ? next.start : item.end) - item.start) * pps) };
      }),
    [items, pps]
  );

  const thumbs = useMemo(
    () =>
      items.map((item) => {
        if (item.shot.kind !== 'image') {
          // 片头片尾用了封面图时，时间轴上直接显示封面
          const { background, cover } = item.shot;
          const coverImage = background === 'cover' && cover.imageId ? images.get(cover.imageId) : undefined;
          return coverImage ? shotThumb(coverImage.preview, { x: 0, y: 0, w: 1, h: 1 }) : '';
        }
        const image = images.get(item.shot.imageId);
        return image ? shotThumb(image.preview, item.shot.crop) : '';
      }),
    [items, images]
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !follow) return;
    const x = LEFT + time * pps;
    if (x < el.scrollLeft + 40 || x > el.scrollLeft + el.clientWidth - 80) {
      el.scrollLeft = Math.max(0, x - el.clientWidth * 0.3);
    }
  }, [time, pps, follow]);

  const timeAt = (clientX: number): number => {
    const inner = innerRef.current;
    if (!inner) return 0;
    const x = clientX - inner.getBoundingClientRect().left - LEFT;
    return Math.min(duration, Math.max(0, x / pps));
  };

  const handleRulerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    seekingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    onSeek(timeAt(e.clientX));
  };

  const handleRulerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (seekingRef.current) onSeek(timeAt(e.clientX));
  };

  const handleRulerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    seekingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  // Ctrl/⌘ + 滚轮缩放时间轴
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      onPpsChange(Math.min(MAX_PPS, Math.max(MIN_PPS, Math.round(pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [pps, onPpsChange]);

  const ticks: number[] = [];
  for (let t = 0; t <= duration + step; t += step) ticks.push(t);

  return (
    <div className="vm-timeline">
      <div className="vm-tl-head">
        <div className="vm-tl-actions">{actions}</div>
        <div className="vm-tl-meta">
          <span>
            {items.length} 个镜头 · {formatDuration(duration)}
          </span>
          <div className="vm-tl-zoom" role="group" aria-label="时间轴缩放">
            <button type="button" aria-label="缩小时间轴" onClick={() => onPpsChange(Math.max(MIN_PPS, Math.round(pps / 1.3)))}>
              −
            </button>
            <input
              className="rf-slider"
              type="range"
              min={MIN_PPS}
              max={MAX_PPS}
              value={pps}
              aria-label="时间轴缩放"
              style={{ '--rf-pct': `${((pps - MIN_PPS) / (MAX_PPS - MIN_PPS)) * 100}%` } as React.CSSProperties}
              onChange={(e) => onPpsChange(Number(e.target.value))}
            />
            <button type="button" aria-label="放大时间轴" onClick={() => onPpsChange(Math.min(MAX_PPS, Math.round(pps * 1.3)))}>
              ＋
            </button>
          </div>
        </div>
      </div>

      <div className="vm-tl-scroll" ref={scrollRef}>
        <div className="vm-tl-inner" ref={innerRef} style={{ width }}>
          <div
            className="vm-tl-ruler"
            onPointerDown={handleRulerDown}
            onPointerMove={handleRulerMove}
            onPointerUp={handleRulerUp}
            onPointerCancel={handleRulerUp}
          >
            {ticks.map((t) => (
              <span key={t} className="vm-tick" style={{ left: LEFT + t * pps }}>
                {formatDuration(t)}
              </span>
            ))}
          </div>

          <div className="vm-tl-track vm-tl-clips">
            {items.map((item, i) => {
              const shot = item.shot;
              const isCard = shot.kind === 'card';
              const draggable = !disabled && !isCard;
              const classes = [
                'vm-clip',
                isCard ? 'card' : '',
                selected.has(shot.id) ? 'selected' : '',
                dragFrom === i ? 'dragging' : '',
                dragOver === i && dragFrom !== null && dragFrom !== i ? 'over' : '',
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <div
                  key={shot.id}
                  className={classes}
                  style={{
                    left: spans[i].left,
                    width: spans[i].width,
                    backgroundImage: thumbs[i] ? `url(${thumbs[i]})` : undefined,
                  }}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected.has(shot.id)}
                  aria-label={isCard ? (shot.role === 'intro' ? '片头' : '片尾') : `镜头 ${i + 1}`}
                  title={`${isCard ? (shot.role === 'intro' ? '片头' : '片尾') : `镜头 ${i + 1}`} · ${formatSeconds(item.end - item.start)} · ${toFrames(item.end - item.start, fps)} 帧`}
                  draggable={draggable}
                  onClick={(e) => onSelect(shot.id, e.shiftKey ? 'range' : e.metaKey || e.ctrlKey ? 'toggle' : 'single')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onSelect(shot.id, 'single');
                  }}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_MIME, String(i));
                    e.dataTransfer.effectAllowed = 'move';
                    setDragFrom(i);
                  }}
                  onDragOver={(e) => {
                    if (isCard || !Array.from(e.dataTransfer.types).includes(DRAG_MIME)) return;
                    e.preventDefault();
                    setDragOver(i);
                  }}
                  onDrop={(e) => {
                    const raw = e.dataTransfer.getData(DRAG_MIME);
                    if (raw === '' || isCard) return;
                    e.preventDefault();
                    onMove(Number(raw), i);
                    setDragFrom(null);
                    setDragOver(null);
                  }}
                  onDragEnd={() => {
                    setDragFrom(null);
                    setDragOver(null);
                  }}
                >
                  {isCard ? (
                    <span className="vm-clip-card">{shot.role === 'intro' ? '片头' : '片尾'}</span>
                  ) : (
                    <span className="vm-clip-motion" title="镜头运动">
                      <MotionIcon motion={shot.motion} size={14} />
                    </span>
                  )}
                  <span className="vm-clip-foot">
                    <span className="vm-clip-index">{i + 1}</span>
                    {spans[i].width > 56 && <span className="vm-clip-dur">{formatSeconds(item.end - item.start)}</span>}
                  </span>
                </div>
              );
            })}

            {items.slice(0, -1).map((item, i) => (
              <button
                key={`t-${item.shot.id}`}
                type="button"
                className={`vm-trans ${item.transOut > 0 ? 'on' : ''}`}
                style={{ left: LEFT + items[i + 1].start * pps }}
                title={`转场：${TRANSITION_LABEL[item.transOut > 0 ? item.shot.transition : 'none']}`}
                aria-label={`第 ${i + 1} 到第 ${i + 2} 个镜头的转场`}
                disabled={disabled}
                onClick={() => onFocus(item.shot.id, 'transition')}
              >
                <TransitionIcon transition={item.transOut > 0 ? item.shot.transition : 'none'} size={12} />
              </button>
            ))}
          </div>

          <div className="vm-tl-track vm-tl-voice">
            {!items.some((item) => item.shot.narration.text.trim() || item.shot.narration.audioId) && (
              <span className="vm-track-empty">旁白轨：选中镜头后，在右侧「旁白配音」里输入解说词并生成配音</span>
            )}
            {items.map((item, i) => {
              const n = item.shot.narration;
              const clip = n.audioId ? clips.get(n.audioId) : undefined;
              const generating = busy.has(item.shot.id);
              if (!clip && !n.text.trim() && !generating) return null;
              const start = narrationStart(timeline, i);
              // 镜头结束时旁白还没念完的部分会被截断，旁白块只画到镜头结束
              const playable = clip ? Math.max(0, Math.min(clip.duration, item.end - start)) : 0;
              const left = LEFT + (clip ? start : item.start) * pps;
              const w = clip ? Math.max(6, playable * pps) : Math.max(6, spans[i].width - 4);
              const cut = clip ? playable < clip.duration - 0.05 : false;
              const stale = narrationStale(n);
              const label = generating ? '生成中…' : clip ? formatSeconds(clip.duration) : '未配音';
              return (
                <button
                  key={`v-${item.shot.id}`}
                  type="button"
                  className={['vm-voiceclip', clip ? 'has' : 'empty', stale ? 'stale' : '', cut ? 'cut' : '', generating ? 'busy' : '', selected.has(item.shot.id) ? 'selected' : '']
                    .filter(Boolean)
                    .join(' ')}
                  style={{ left, width: w }}
                  title={cut ? '旁白比镜头长，超出部分会被截断' : stale ? '文字或音色已修改，需要重新生成' : n.text || label}
                  disabled={disabled}
                  onClick={() => onFocus(item.shot.id, 'narration')}
                >
                  {clip && <Waveform peaks={clip.peaks} bars={Math.max(4, Math.min(60, Math.round(w / 5)))} />}
                  {w > 40 && <span className="vm-voiceclip-label">{label}</span>}
                </button>
              );
            })}
          </div>

          <div className="vm-tl-track vm-tl-captions">
            {!items.some((item) => captionOf(item.shot)) && (
              <span className="vm-track-empty">字幕轨：填写旁白文字后自动按句显示，也可以在「字幕」里单独填写台词</span>
            )}
            {items.map((item, i) => {
              const text = captionOf(item.shot);
              if (!text) return null;
              const follows = item.shot.kind === 'image' && item.shot.caption.followNarration && !!item.shot.narration.text.trim();
              return (
                <button
                  key={`c-${item.shot.id}`}
                  type="button"
                  className={`vm-cap ${follows ? 'follow' : ''} ${selected.has(item.shot.id) ? 'selected' : ''}`}
                  style={{ left: spans[i].left, width: spans[i].width }}
                  title={follows ? `跟随旁白：${text}` : text}
                  disabled={disabled}
                  onClick={() => onFocus(item.shot.id, follows ? 'narration' : 'caption')}
                >
                  {text.replace(/\n/g, ' ')}
                </button>
              );
            })}
          </div>

          <div className="vm-playhead" style={{ left: LEFT + Math.min(time, duration) * pps }} aria-hidden="true" />
        </div>
      </div>
    </div>
  );
};

export default Timeline;
