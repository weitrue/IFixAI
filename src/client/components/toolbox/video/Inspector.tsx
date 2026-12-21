import React, { useEffect, useRef, useState } from 'react';
import ColorSwatches from '../ColorSwatches';
import { CollageImage } from '../collage';
import RangeField from '../RangeField';
import SegmentedControl, { SegmentedOption } from '../SegmentedControl';
import { CaptionAnimationIcon, Icon, MotionIcon, TransitionIcon } from './icons';
import {
  BackgroundKind,
  Camera,
  CaptionAnimation,
  CaptionPosition,
  CaptionReveal,
  CaptionStyle,
  CardCover,
  CardShot,
  CardTextPosition,
  CoverFit,
  FitKind,
  FrameSize,
  ImageShot,
  MAX_NARRATED_SECONDS,
  MAX_SHOT_SECONDS,
  MIN_SHOT_SECONDS,
  MotionKind,
  ProjectSettings,
  ReadingOrder,
  Rect,
  SourceImage,
  TEMPLATES,
  TemplateKey,
  TransitionKind,
  fromFrames,
  scrollDuration,
  snapToFrame,
  templateOf,
  toFrames,
} from './model';
import NarrationList, { NarrationRow, NarrationStats } from './NarrationList';
import { BatchNarrationPanel, NarrationApi, NarrationPanel, VoiceSelector } from './NarrationPanel';
import { cameraAt, viewportOf } from './render';
import type { FocusSection } from './Timeline';

export type ImagePatch = Partial<Omit<ImageShot, 'kind' | 'id' | 'imageId'>>;
export type CardPatch = Partial<Omit<CardShot, 'kind' | 'id' | 'role'>>;

export interface FocusRequest {
  section: FocusSection;
  nonce: number;
}

const MOTIONS: { value: MotionKind; label: string }[] = [
  { value: 'none', label: '静止' },
  { value: 'zoomIn', label: '推近' },
  { value: 'zoomOut', label: '拉远' },
  { value: 'panLeft', label: '左移' },
  { value: 'panRight', label: '右移' },
  { value: 'panUp', label: '上移' },
  { value: 'panDown', label: '下移' },
  { value: 'scroll', label: '长图滚动' },
  { value: 'custom', label: '自定义' },
];

export const TRANSITIONS: { value: TransitionKind; label: string }[] = [
  { value: 'none', label: '无' },
  { value: 'fade', label: '淡化' },
  { value: 'dipBlack', label: '黑场' },
  { value: 'flash', label: '闪白' },
  { value: 'slideLeft', label: '左滑' },
  { value: 'slideUp', label: '上滑' },
  { value: 'zoom', label: '缩放' },
];

const FIT_OPTIONS: SegmentedOption<FitKind>[] = [
  { value: 'contain', label: '完整显示' },
  { value: 'cover', label: '铺满画面' },
];

const POSITION_OPTIONS: SegmentedOption<CaptionPosition>[] = [
  { value: 'top', label: '顶部' },
  { value: 'center', label: '居中' },
  { value: 'bottom', label: '底部' },
];

const REVEAL_OPTIONS: SegmentedOption<CaptionReveal>[] = [
  { value: 'sentence', label: '整句显示' },
  { value: 'word', label: '逐词显示' },
];

const ANIMATION_OPTIONS: { value: CaptionAnimation; label: string; title: string }[] = [
  { value: 'none', label: '无动画', title: '字幕直接出现，没有动画' },
  { value: 'fade', label: '淡入', title: '字幕渐渐显现' },
  { value: 'rise', label: '上滑', title: '字幕从下方滑入并渐显' },
  { value: 'bounce', label: '弹跳', title: '字幕弹跳着出现，略微超出再回落' },
  { value: 'zoom', label: '缩放', title: '字幕由小变大并渐显' },
];

const STYLE_OPTIONS: SegmentedOption<CaptionStyle>[] = [
  { value: 'subtitle', label: '描边字幕' },
  { value: 'bubble', label: '对话气泡' },
  { value: 'title', label: '大标题' },
];

const BACKGROUND_OPTIONS: SegmentedOption<BackgroundKind>[] = [
  { value: 'blur', label: '模糊画面' },
  { value: 'color', label: '纯色' },
  { value: 'gradient', label: '渐变' },
];

const ORDER_OPTIONS: SegmentedOption<ReadingOrder>[] = [
  { value: 'ltr', label: '从左到右' },
  { value: 'rtl', label: '从右到左（日漫）' },
];

const MIXED = '__mixed__';

// 多选时各镜头取值一致才显示该值，否则视为“混合”
const common = <T,>(list: T[], pick: (item: T) => string): string => {
  if (list.length === 0) return MIXED;
  const first = pick(list[0]);
  return list.every((item) => pick(item) === first) ? first : MIXED;
};

/*revealInPanel
 *@Description: 只滚动检查器自己的滚动区把元素露出来; 不用 scrollIntoView, 它会连带滚动外层 overflow:hidden 的容器, 把整个页面顶走
 */
const revealInPanel = (el: HTMLElement): void => {
  const panel = el.closest<HTMLElement>('.vm-side-body');
  if (!panel) return;
  const pr = panel.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  const margin = 12;
  let delta = 0;
  if (er.top < pr.top + margin) delta = er.top - pr.top - margin;
  else if (er.bottom > pr.bottom - margin) delta = Math.min(er.bottom - pr.bottom + margin, er.top - pr.top - margin);
  if (delta !== 0) panel.scrollBy({ top: delta, behavior: 'smooth' });
};

const Section: React.FC<{ id: string; title: string; extra?: React.ReactNode; children: React.ReactNode }> = ({ id, title, extra, children }) => (
  <section className="vm-sec" data-section={id}>
    <header className="vm-sec-head">
      <h4>{title}</h4>
      {extra}
    </header>
    {children}
  </section>
);

const Switch: React.FC<{ checked: boolean; label: string; hint?: string; onChange: (checked: boolean) => void }> = ({
  checked,
  label,
  hint,
  onChange,
}) => (
  <label className="vm-switch">
    <span className="vm-switch-text">
      <span>{label}</span>
      {hint && <small>{hint}</small>}
    </span>
    <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    <span className="vm-switch-ui" aria-hidden="true" />
  </label>
);

// ---------- 自定义运动：在格子缩略图上拖动起点/终点取景框 ----------

const THUMB_MAX_W = 292;
const THUMB_MAX_H = 200;

interface MotionEditorProps {
  image: CollageImage;
  crop: Rect;
  fit: FitKind;
  frame: FrameSize;
  start: Camera;
  end: Camera;
  onChange: (start: Camera, end: Camera, key: string) => void;
}

const MotionEditor: React.FC<MotionEditorProps> = ({ image, crop, fit, frame, start, end, onChange }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ which: 'start' | 'end'; x: number; y: number; cam: Camera } | null>(null);
  const sw = Math.max(1, crop.w * image.width);
  const sh = Math.max(1, crop.h * image.height);
  const scale = Math.min(THUMB_MAX_W / sw, THUMB_MAX_H / sh);
  const tw = Math.max(40, Math.round(sw * scale));
  const th = Math.max(40, Math.round(sh * scale));

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = tw;
    canvas.height = th;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image.source, crop.x * image.width, crop.y * image.height, sw, sh, 0, 0, tw, th);
  }, [image, crop, sw, sh, tw, th]);

  const boxes = { start: viewportOf(sw, sh, frame.width, frame.height, fit, start), end: viewportOf(sw, sh, frame.width, frame.height, fit, end) };
  const locked = boxes.start.w >= 0.999 && boxes.start.h >= 0.999 && boxes.end.w >= 0.999 && boxes.end.h >= 0.999;

  const handleDown = (which: 'start' | 'end') => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { which, x: e.clientX, y: e.clientY, cam: which === 'start' ? start : end };
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const box = viewportOf(sw, sh, frame.width, frame.height, fit, drag.cam);
    const nx = box.x + (e.clientX - drag.x) / tw;
    const ny = box.y + (e.clientY - drag.y) / th;
    const cam: Camera = {
      zoom: drag.cam.zoom,
      px: box.w < 0.999 ? Math.min(1, Math.max(0, nx / (1 - box.w))) : drag.cam.px,
      py: box.h < 0.999 ? Math.min(1, Math.max(0, ny / (1 - box.h))) : drag.cam.py,
    };
    if (drag.which === 'start') onChange(cam, end, 'custom-drag');
    else onChange(start, cam, 'custom-drag');
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const boxStyle = (r: Rect): React.CSSProperties => ({
    left: `${r.x * 100}%`,
    top: `${r.y * 100}%`,
    width: `${r.w * 100}%`,
    height: `${r.h * 100}%`,
  });

  return (
    <div className="vm-kb">
      <div className="vm-kb-stage" style={{ width: tw, height: th }}>
        <canvas ref={canvasRef} />
        {(['end', 'start'] as const).map((which) => (
          <div
            key={which}
            className={`vm-kb-box ${which}`}
            style={boxStyle(boxes[which])}
            onPointerDown={handleDown(which)}
            onPointerMove={handleMove}
            onPointerUp={handleUp}
            onPointerCancel={handleUp}
          >
            <span>{which === 'start' ? '起' : '止'}</span>
          </div>
        ))}
      </div>
      <div className="vm-kb-legend">
        <span>
          <i className="dot start" />
          起始取景
        </span>
        <span>
          <i className="dot end" />
          结束取景
        </span>
        <button type="button" className="vm-link" onClick={() => onChange(end, start, 'custom-swap')}>
          <Icon name="swap" size={14} />
          交换
        </button>
      </div>
      {locked && <div className="rf-hint">取景框占满整格，先调大缩放才能拖动位置。</div>}
      <RangeField
        label="起始缩放"
        value={Math.round(start.zoom * 100)}
        min={100}
        max={300}
        step={5}
        unit="%"
        onChange={(v) => onChange({ ...start, zoom: v / 100 }, end, 'custom-zs')}
      />
      <RangeField
        label="结束缩放"
        value={Math.round(end.zoom * 100)}
        min={100}
        max={300}
        step={5}
        unit="%"
        onChange={(v) => onChange(start, { ...end, zoom: v / 100 }, 'custom-ze')}
      />
    </div>
  );
};

// ---------- 转场选择（图片镜头与片头片尾共用） ----------

const TransitionPicker: React.FC<{
  value: string;
  duration: number;
  disabled: boolean;
  onKind: (kind: TransitionKind) => void;
  onDuration: (v: number) => void;
}> = ({ value, duration, disabled, onKind, onDuration }) => (
  <>
    {disabled ? (
      <div className="rf-hint">最后一个镜头之后没有转场。</div>
    ) : (
      <>
        <div className="vm-tiles cols-4">
          {TRANSITIONS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`vm-tile ${value === item.value ? 'active' : ''}`}
              aria-pressed={value === item.value}
              onClick={() => onKind(item.value)}
            >
              <TransitionIcon transition={item.value} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        {value !== 'none' && (
          <RangeField label="转场时长" value={duration} min={0.2} max={1.5} step={0.1} unit=" 秒" onChange={onDuration} />
        )}
      </>
    )}
  </>
);

// ---------- 时长：滑块 + 秒 / 帧 精确输入 ----------

interface DurationFieldProps {
  seconds: number;
  fps: number;
  min: number;
  sliderMax: number; // 滑块上限；输入框可以填到 inputMax
  inputMax: number;
  locked: boolean; // 时长跟随旁白时只读
  mixed: boolean; // 多选且时长不一致
  hint?: string;
  action?: React.ReactNode;
  onChange: (seconds: number, key: string) => void;
}

const clampNum = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

const DurationField: React.FC<DurationFieldProps> = ({ seconds, fps, min, sliderMax, inputMax, locked, mixed, hint, action, onChange }) => {
  // 输入中的草稿：允许暂时填出范围外或不完整的数字，失焦或回车时再校正
  const [secDraft, setSecDraft] = useState<string | null>(null);
  const [frameDraft, setFrameDraft] = useState<string | null>(null);
  const minFrames = Math.ceil(min * fps);
  const maxFrames = Math.floor(inputMax * fps);
  const frames = toFrames(seconds, fps);
  const secText = mixed ? '' : (Math.round(seconds * 100) / 100).toString();
  const frameText = mixed ? '' : String(frames);
  const sliderValue = Math.min(sliderMax, Math.max(min, seconds));
  const pct = ((sliderValue - min) / (sliderMax - min)) * 100;

  const commitFrames = (f: number) => onChange(fromFrames(clampNum(Math.round(f), minFrames, maxFrames), fps), 'duration-input');

  const onSecInput = (raw: string) => {
    setSecDraft(raw);
    const v = Number(raw);
    if (raw.trim() && Number.isFinite(v) && v >= min && v <= inputMax) onChange(snapToFrame(v, fps), 'duration-input');
  };

  const onFrameInput = (raw: string) => {
    setFrameDraft(raw);
    const v = Number(raw);
    if (raw.trim() && Number.isInteger(v) && v >= minFrames && v <= maxFrames) commitFrames(v);
  };

  const finishSec = () => {
    if (secDraft !== null) {
      const v = Number(secDraft);
      if (secDraft.trim() && Number.isFinite(v)) commitFrames(v * fps);
    }
    setSecDraft(null);
  };

  const finishFrames = () => {
    if (frameDraft !== null) {
      const v = Number(frameDraft);
      if (frameDraft.trim() && Number.isFinite(v)) commitFrames(v);
    }
    setFrameDraft(null);
  };

  // 方向键逐帧调整，按住 Shift 一次 1 秒
  const stepKeys = (e: React.KeyboardEvent<HTMLInputElement>, finish: () => void) => {
    if (e.key === 'Enter') {
      finish();
      e.currentTarget.blur();
      return;
    }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const delta = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? fps : 1);
    setSecDraft(null);
    setFrameDraft(null);
    commitFrames(frames + delta);
  };

  return (
    <div className={`range-field vm-duration ${locked ? 'disabled' : ''}`}>
      <div className="rf-head">
        <span className="rf-label">时长</span>
        <span className="rf-right">{action}</span>
      </div>
      <div className="vm-duration-inputs">
        <label className="vm-num">
          <input
            type="text"
            inputMode="decimal"
            aria-label="时长（秒）"
            disabled={locked}
            placeholder={mixed ? '多个值' : ''}
            value={secDraft ?? secText}
            onChange={(e) => onSecInput(e.target.value)}
            onBlur={finishSec}
            onKeyDown={(e) => stepKeys(e, finishSec)}
          />
          <span>秒</span>
        </label>
        <span className="vm-num-eq" aria-hidden="true">
          =
        </span>
        <label className="vm-num">
          <input
            type="text"
            inputMode="numeric"
            aria-label="时长（帧）"
            disabled={locked}
            placeholder={mixed ? '多个值' : ''}
            value={frameDraft ?? frameText}
            onChange={(e) => onFrameInput(e.target.value)}
            onBlur={finishFrames}
            onKeyDown={(e) => stepKeys(e, finishFrames)}
          />
          <span>帧</span>
        </label>
        <span className="vm-num-fps">@{fps}fps</span>
      </div>
      <input
        className="rf-slider"
        type="range"
        min={min}
        max={sliderMax}
        step={1 / fps}
        value={sliderValue}
        disabled={locked}
        aria-label="时长"
        style={{ '--rf-pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => {
          setSecDraft(null);
          setFrameDraft(null);
          onChange(snapToFrame(Number(e.target.value), fps), 'duration');
        }}
      />
      {hint && <div className="rf-hint">{hint}</div>}
      {!hint && !locked && seconds > sliderMax && (
        <div className="rf-hint">超过 {sliderMax} 秒的时长请直接在输入框里填写，最长 {inputMax} 秒。</div>
      )}
    </div>
  );
};

// ---------- 图片镜头 ----------

interface ShotInspectorProps {
  shots: ImageShot[];
  label: string; // “镜头 3” 或 “已选 4 个镜头”
  meta: string;
  lastSelected: boolean; // 选中的镜头里包含最后一个
  images: Map<string, SourceImage>;
  frame: FrameSize;
  secondsPerScreen: number;
  focus: FocusRequest | null;
  onPatch: (patch: ImagePatch | ((shot: ImageShot) => ImagePatch), key?: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onEditPanels: () => void;
  narration: NarrationApi;
  fps: number; // 项目帧率，用于按帧编辑时长
}

export const ShotInspector: React.FC<ShotInspectorProps> = ({
  shots,
  label,
  meta,
  lastSelected,
  images,
  frame,
  secondsPerScreen,
  focus,
  onPatch,
  onDuplicate,
  onDelete,
  onEditPanels,
  narration,
  fps,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLTextAreaElement>(null);
  const primary = shots[0];
  const single = shots.length === 1;
  const motion = common(shots, (s) => s.motion);
  const transition = common(shots, (s) => s.transition);
  const fit = common(shots, (s) => s.fit) as FitKind;
  const position = common(shots, (s) => s.caption.position) as CaptionPosition;
  const style = common(shots, (s) => s.caption.style) as CaptionStyle;
  const reveal = common(shots, (s) => s.caption.reveal) as CaptionReveal;
  const animation = common(shots, (s) => s.caption.animation);
  const primaryImage = images.get(primary.imageId);
  // 时长跟随旁白且已有音频的镜头，时长由旁白决定，滑块锁定
  const durationLocked = shots.every((s) => s.autoDuration && !!s.narration.audioId && narration.clips.has(s.narration.audioId));
  const followsNarration = single && primary.caption.followNarration && primary.narration.text.trim().length > 0;

  useEffect(() => {
    if (!focus) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-section="${focus.section}"]`);
    if (!el) return;
    revealInPanel(el);
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    if (focus.section === 'caption') captionRef.current?.focus({ preventScroll: true });
  }, [focus]);

  const setMotion = (next: MotionKind) =>
    onPatch((shot) => {
      const image = images.get(shot.imageId);
      if (next === 'scroll' && image) return { motion: next, duration: scrollDuration(image.full, shot.crop, frame, secondsPerScreen) };
      if (next === 'custom' && shot.motion !== 'custom') return { motion: next, customStart: cameraAt(shot, 0), customEnd: cameraAt(shot, 1) };
      return { motion: next };
    });

  return (
    <div className="vm-insp" ref={rootRef}>
      <div className="vm-insp-head">
        <div>
          <div className="vm-insp-title">{label}</div>
          <div className="vm-insp-meta">{meta}</div>
        </div>
        <div className="vm-icon-row">
          {single && (
            <button type="button" className="vm-icon-btn" title="调整分格" aria-label="调整分格" onClick={onEditPanels}>
              <Icon name="split" />
            </button>
          )}
          <button type="button" className="vm-icon-btn" title="复制镜头" aria-label="复制镜头" onClick={onDuplicate}>
            <Icon name="copy" />
          </button>
          <button type="button" className="vm-icon-btn danger" title="删除镜头（Delete）" aria-label="删除镜头" onClick={onDelete}>
            <Icon name="trash" />
          </button>
        </div>
      </div>

      {/* 旁白决定镜头时长和字幕，放在最前面 */}
      <Section id="narration" title="旁白配音">
        {single ? (
          <NarrationPanel
            shot={primary}
            api={narration}
            onPatch={(patch, key) => onPatch((shot) => ({ narration: { ...shot.narration, ...patch } }), key)}
            onAutoDuration={(on) => onPatch({ autoDuration: on })}
          />
        ) : (
          <BatchNarrationPanel
            shots={shots}
            api={narration}
            onPatch={(patch, key) => onPatch((shot) => ({ narration: { ...shot.narration, ...patch } }), key)}
          />
        )}
      </Section>

      <Section id="timing" title="时长与画面">
        <DurationField
          seconds={primary.duration}
          fps={fps}
          min={MIN_SHOT_SECONDS}
          sliderMax={MAX_SHOT_SECONDS}
          inputMax={MAX_NARRATED_SECONDS}
          locked={durationLocked}
          mixed={!single && shots.some((s) => toFrames(s.duration, fps) !== toFrames(primary.duration, fps))}
          hint={
            durationLocked
              ? '时长由旁白长度决定；要按帧手动设置，请在「旁白配音」里关闭「时长跟随旁白」。'
              : shots.length > 1
                ? '将统一设置所有选中镜头的时长。'
                : undefined
          }
          action={
            !durationLocked && motion === 'scroll' ? (
              <button
                type="button"
                className="rf-action"
                onClick={() =>
                  onPatch((shot) => {
                    const image = images.get(shot.imageId);
                    return image ? { duration: scrollDuration(image.full, shot.crop, frame, secondsPerScreen) } : {};
                  })
                }
              >
                按长度推荐
              </button>
            ) : undefined
          }
          onChange={(v, key) => onPatch({ duration: v }, key)}
        />
        {motion !== 'scroll' && (
          <SegmentedControl size="sm" ariaLabel="画面适配" value={fit} options={FIT_OPTIONS} onChange={(v) => onPatch({ fit: v })} />
        )}
      </Section>

      <Section id="motion" title="镜头运动">
        <div className="vm-tiles cols-3">
          {MOTIONS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={`vm-tile ${motion === item.value ? 'active' : ''}`}
              aria-pressed={motion === item.value}
              disabled={item.value === 'custom' && !single}
              title={item.value === 'custom' && !single ? '自定义运动一次只能编辑一个镜头' : undefined}
              onClick={() => setMotion(item.value)}
            >
              <MotionIcon motion={item.value} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
        {motion !== MIXED && motion !== 'none' && motion !== 'scroll' && motion !== 'custom' && (
          <RangeField
            label="运动幅度"
            value={Math.round(primary.motionAmount * 100)}
            min={4}
            max={40}
            unit="%"
            onChange={(v) => onPatch({ motionAmount: v / 100 }, 'amount')}
          />
        )}
        {motion === 'scroll' && <div className="rf-hint">按列宽铺开，从上往下滚动整格，适合条漫里的长格。</div>}
        {motion === 'custom' && single && primaryImage && (
          <MotionEditor
            image={primaryImage.preview}
            crop={primary.crop}
            fit={primary.fit}
            frame={frame}
            start={primary.customStart}
            end={primary.customEnd}
            onChange={(start, end, key) => onPatch({ customStart: start, customEnd: end }, key)}
          />
        )}
      </Section>

      <Section id="transition" title="转场到下一个镜头">
        <TransitionPicker
          value={transition}
          duration={primary.transitionDuration}
          disabled={single && lastSelected}
          onKind={(kind) => onPatch({ transition: kind })}
          onDuration={(v) => onPatch({ transitionDuration: v }, 'trans-dur')}
        />
      </Section>

      <Section id="caption" title="字幕">
        {single && primary.narration.text.trim() && (
          <Switch
            checked={primary.caption.followNarration}
            label="字幕跟随旁白"
            hint="按句显示旁白文字，和配音同步"
            onChange={(on) => onPatch({ caption: { ...primary.caption, followNarration: on } })}
          />
        )}
        {single ? (
          followsNarration ? (
            <div className="rf-hint">字幕将按句显示上面的旁白文字；关闭「字幕跟随旁白」可单独填写字幕。</div>
          ) : (
            <textarea
              ref={captionRef}
              className="vm-textarea"
              rows={3}
              maxLength={120}
              placeholder="输入这一格的台词，Enter 换行"
              value={primary.caption.text}
              onChange={(e) => onPatch({ caption: { ...primary.caption, text: e.target.value } }, `caption-${primary.id}`)}
            />
          )
        ) : (
          <div className="rf-hint">多选时可统一设置字幕位置和样式，文字请逐个镜头填写。</div>
        )}
        <div className="vm-field">
          <span className="vm-label">位置</span>
          <SegmentedControl
            size="sm"
            ariaLabel="字幕位置"
            value={position}
            options={POSITION_OPTIONS}
            onChange={(v) => onPatch((shot) => ({ caption: { ...shot.caption, position: v } }))}
          />
        </div>
        <div className="vm-field">
          <span className="vm-label">样式</span>
          <SegmentedControl
            size="sm"
            ariaLabel="字幕样式"
            value={style}
            options={STYLE_OPTIONS}
            onChange={(v) => onPatch((shot) => ({ caption: { ...shot.caption, style: v } }))}
          />
        </div>
        <div className="vm-field">
          <span className="vm-label">显示方式</span>
          <SegmentedControl
            size="sm"
            ariaLabel="字幕显示方式"
            value={reveal}
            options={REVEAL_OPTIONS}
            onChange={(v) => onPatch((shot) => ({ caption: { ...shot.caption, reveal: v } }))}
          />
          {reveal === 'word' && <div className="rf-hint">一个词一个词地依次出现，在这句字幕时长的前 85% 内出齐。</div>}
        </div>
        <div className="vm-field">
          <span className="vm-label">入场动画</span>
          <div className="vm-tiles cols-5" role="group" aria-label="字幕入场动画">
            {ANIMATION_OPTIONS.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`vm-tile ${animation === item.value ? 'active' : ''}`}
                aria-pressed={animation === item.value}
                title={item.title}
                onClick={() => onPatch((shot) => ({ caption: { ...shot.caption, animation: item.value } }))}
              >
                <CaptionAnimationIcon animation={item.value} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      </Section>
    </div>
  );
};

// ---------- 片头 / 片尾 ----------

interface CardInspectorProps {
  card: CardShot;
  isLast: boolean;
  images: SourceImage[];
  focus: FocusRequest | null;
  onPatch: (patch: CardPatch, key?: string) => void;
  onRemove: () => void;
  narration: NarrationApi;
  fps: number;
  onUploadCover: (file: File) => Promise<string>; // 读取图片并加入图片库，返回图片 id
}

// ---------- 封面选择 ----------

const COVER_FIT_OPTIONS: SegmentedOption<CoverFit>[] = [
  { value: 'cover', label: '铺满画面' },
  { value: 'contain', label: '完整显示' },
];

const TEXT_POSITION_OPTIONS: SegmentedOption<CardTextPosition>[] = [
  { value: 'bottom', label: '底部' },
  { value: 'center', label: '居中' },
  { value: 'none', label: '不显示' },
];

const ImageGrid: React.FC<{ images: SourceImage[]; value: string | null; onPick: (id: string) => void }> = ({ images, value, onPick }) => (
  <div className="vm-imgpick" role="radiogroup" aria-label="选择图片">
    {images.map((img) => (
      <button
        key={img.id}
        type="button"
        role="radio"
        aria-checked={value === img.id}
        className={`vm-imgpick-item ${value === img.id ? 'active' : ''}`}
        title={img.name}
        onClick={() => onPick(img.id)}
      >
        <img src={img.url} alt={img.name} draggable={false} />
        {value === img.id && (
          <span className="vm-imgpick-check" aria-hidden="true">
            <Icon name="check" size={12} />
          </span>
        )}
      </button>
    ))}
  </div>
);

const COVER_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif';

const CoverPicker: React.FC<{
  cover: CardCover;
  images: SourceImage[];
  onUpload: (file: File) => Promise<string>;
  onChange: (patch: Partial<CardCover>, key?: string) => void;
}> = ({ cover, images, onUpload, onChange }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const current = cover.imageId ? images.find((img) => img.id === cover.imageId) : undefined;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      setError('请选择 PNG、JPG、WebP 等图片');
      return;
    }
    setUploading(true);
    try {
      const id = await onUpload(file);
      onChange({ imageId: id });
      setBrowsing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="vm-cover">
      <input
        ref={inputRef}
        type="file"
        accept={COVER_ACCEPT}
        style={{ display: 'none' }}
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <div
        className={`vm-cover-drop ${current ? 'has' : ''} ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          if (!Array.from(e.dataTransfer.types).includes('Files')) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDragging(false);
          void upload(e.dataTransfer.files[0]);
        }}
      >
        {current ? (
          <>
            <img src={current.url} alt={current.name} draggable={false} />
            <span className="vm-cover-name" title={current.name}>
              {current.name}
            </span>
            <span className="vm-cover-actions">
              <button type="button" disabled={uploading} onClick={() => inputRef.current?.click()}>
                <Icon name="upload" size={14} />
                {uploading ? '读取中…' : '更换'}
              </button>
              <button type="button" aria-label="移除封面" title="移除封面" onClick={() => onChange({ imageId: null })}>
                <Icon name="trash" size={14} />
              </button>
            </span>
          </>
        ) : (
          <button type="button" className="vm-cover-empty" disabled={uploading} onClick={() => inputRef.current?.click()}>
            {uploading ? <span className="dz-spinner vm-spin" aria-hidden="true" /> : <Icon name="upload" size={20} />}
            <strong>{uploading ? '正在读取图片…' : '上传封面图'}</strong>
            <span>点击选择或拖入图片，建议与画面比例一致</span>
          </button>
        )}
      </div>
      {images.length > 0 && (
        <button type="button" className="vm-link vm-cover-browse" onClick={() => setBrowsing((v) => !v)}>
          {browsing ? '收起素材' : `从已导入的 ${images.length} 张图片中选择`}
        </button>
      )}
      {browsing && (
        <ImageGrid
          images={images}
          value={cover.imageId}
          onPick={(imageId) => {
            onChange({ imageId });
            setBrowsing(false);
          }}
        />
      )}
      {error && <div className="vm-error">{error}</div>}

      {current && (
        <>
          <div className="vm-field">
            <span className="vm-label">显示方式</span>
            <SegmentedControl size="sm" ariaLabel="封面显示方式" value={cover.fit} options={COVER_FIT_OPTIONS} onChange={(v) => onChange({ fit: v })} />
          </div>
          <div className="vm-field">
            <span className="vm-label">标题文字</span>
            <SegmentedControl
              size="sm"
              ariaLabel="标题文字位置"
              value={cover.textPosition}
              options={TEXT_POSITION_OPTIONS}
              onChange={(v) => onChange({ textPosition: v })}
            />
          </div>
          <RangeField
            label="暗化"
            value={Math.round(cover.dim * 100)}
            min={0}
            max={80}
            step={5}
            unit="%"
            hint={cover.textPosition === 'none' ? '封面上已有标题时选「不显示」，暗化可以调到 0。' : '调暗封面，让上面的文字更清楚。'}
            onChange={(v) => onChange({ dim: v / 100 }, 'cover-dim')}
          />
        </>
      )}
    </div>
  );
};

export const CardInspector: React.FC<CardInspectorProps> = ({ card, isLast, images, focus, onPatch, onRemove, narration, fps, onUploadCover }) => {
  const durationLocked = card.autoDuration && !!card.narration.audioId && narration.clips.has(card.narration.audioId);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-section="${focus.section}"]`);
    if (el) revealInPanel(el);
  }, [focus]);
  const intro = card.role === 'intro';
  const field = (label: string, value: string, key: 'title' | 'subtitle' | 'note', placeholder: string, max: number) => (
    <label className="vm-field">
      <span className="vm-label">{label}</span>
      <input
        className="vm-input"
        value={value}
        maxLength={max}
        placeholder={placeholder}
        onChange={(e) => {
          const v = e.target.value;
          onPatch(key === 'title' ? { title: v } : key === 'subtitle' ? { subtitle: v } : { note: v }, `card-${key}`);
        }}
      />
    </label>
  );

  return (
    <div className="vm-insp" ref={rootRef}>
      <div className="vm-insp-head">
        <div>
          <div className="vm-insp-title">{intro ? '片头' : '片尾'}</div>
          <div className="vm-insp-meta">{intro ? '视频开头的标题卡' : '视频结尾的引导卡'}</div>
        </div>
        <div className="vm-icon-row">
          <button type="button" className="vm-icon-btn danger" title={intro ? '移除片头' : '移除片尾'} aria-label="移除" onClick={onRemove}>
            <Icon name="trash" />
          </button>
        </div>
      </div>

      {/* 画面最显眼的是封面，放在最前；文字、时长依次往下 */}
      <Section id="background" title={intro ? '封面与背景' : '背景'}>
        <SegmentedControl
          size="sm"
          ariaLabel="卡片背景"
          value={card.background}
          options={[
            { value: 'cover', label: '封面图' },
            { value: 'blur', label: '画面模糊', disabled: images.length === 0 },
            { value: 'gradient', label: '渐变色' },
          ]}
          onChange={(v) =>
            onPatch(
              v === 'blur'
                ? { background: v, backdropImageId: card.backdropImageId ?? images[0]?.id ?? null }
                : { background: v }
            )
          }
        />
        {card.background === 'cover' && (
          <CoverPicker
            cover={card.cover}
            images={images}
            onUpload={onUploadCover}
            onChange={(patch, key) => onPatch({ cover: { ...card.cover, ...patch } }, key)}
          />
        )}
        {card.background === 'blur' && images.length > 1 && (
          <div className="vm-field">
            <span className="vm-label">模糊背景用哪张图</span>
            <ImageGrid images={images} value={card.backdropImageId} onPick={(imageId) => onPatch({ backdropImageId: imageId })} />
          </div>
        )}
      </Section>

      <Section id="text" title="文字">
        {field('标题', card.title, 'title', intro ? '例如：第 12 话 · 重逢' : '例如：感谢观看', 30)}
        {field('副标题', card.subtitle, 'subtitle', intro ? '例如：作品名' : '例如：下一话更精彩', 40)}
        {field('补充说明', card.note, 'note', intro ? '例如：作者 / 更新时间' : '例如：关注我，追更不迷路', 40)}
      </Section>

      <Section id="timing" title="时长与转场">
        <DurationField
          seconds={card.duration}
          fps={fps}
          min={1}
          sliderMax={8}
          inputMax={MAX_NARRATED_SECONDS}
          locked={durationLocked}
          mixed={false}
          hint={durationLocked ? '时长由旁白长度决定；要手动设置，请在「旁白配音」里关闭「时长跟随旁白」。' : undefined}
          onChange={(v, key) => onPatch({ duration: v }, `card-${key}`)}
        />
        {/* 时间轴上点转场标记会定位到这里 */}
        <div className="vm-field" data-section="transition">
          <span className="vm-label">{isLast ? '转场' : '转场到下一个镜头'}</span>
          <TransitionPicker
            value={card.transition}
            duration={card.transitionDuration}
            disabled={isLast}
            onKind={(kind) => onPatch({ transition: kind })}
            onDuration={(v) => onPatch({ transitionDuration: v }, 'card-trans')}
          />
        </div>
      </Section>

      <Section id="narration" title="旁白配音">
        <NarrationPanel
          shot={card}
          api={narration}
          onPatch={(patch, key) => onPatch({ narration: { ...card.narration, ...patch } }, key)}
          onAutoDuration={(on) => onPatch({ autoDuration: on })}
        />
        <div className="rf-hint">片头片尾的旁白不显示字幕，标题文字已在画面上。</div>
      </Section>
    </div>
  );
};

// ---------- 模板 ----------

const TRANSITION_NAME = Object.fromEntries(TRANSITIONS.map((t) => [t.value, t.label])) as Record<TransitionKind, string>;

export const TemplatePicker: React.FC<{ value: TemplateKey; onApply: (key: TemplateKey) => void }> = ({ value, onApply }) => (
  <div className="vm-templates" role="radiogroup" aria-label="模板">
    {TEMPLATES.map((tpl) => (
      <button
        key={tpl.key}
        type="button"
        role="radio"
        aria-checked={value === tpl.key}
        className={`vm-template tpl-${tpl.key} ${value === tpl.key ? 'active' : ''}`}
        onClick={() => onApply(tpl.key)}
      >
        <span className="vm-template-art" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="vm-template-body">
          <span className="vm-template-name">
            {tpl.name}
            {value === tpl.key && <Icon name="check" size={14} />}
          </span>
          <span className="vm-template-desc">{tpl.desc}</span>
          <span className="vm-template-meta">
            {tpl.duration} 秒/格 · {TRANSITION_NAME[tpl.transition]}
            {tpl.letterbox ? ' · 遮幅' : ''}
          </span>
        </span>
      </button>
    ))}
  </div>
);

// ---------- 全局 ----------

// ---------- 旁白配音：文稿 → 声音 → 生成 ----------

const Step: React.FC<{ n: number; title: string; meta?: string; children: React.ReactNode }> = ({ n, title, meta, children }) => (
  <div className="vm-step">
    <div className="vm-step-head">
      <span className="vm-step-no" aria-hidden="true">
        {n}
      </span>
      <strong>{title}</strong>
      {meta && <em>{meta}</em>}
    </div>
    {children}
  </div>
);

/*GenerateControl
 *@Description: 生成区: 主按钮按状态切换(生成缺少的 / 全部重新生成), 下拉里可选仅更新过期、重试失败项、全部重新生成; 批量进行时显示进度和停止
 */
const GenerateControl: React.FC<{ narration: NarrationApi; stats: NarrationStats }> = ({ narration, stats }) => {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // 下方放不下菜单（约 190px）就向上展开，避免被面板底部截掉
  const toggle = () => {
    if (!open && wrapRef.current) {
      const panel = wrapRef.current.closest<HTMLElement>('.vm-side-body');
      const below = (panel ? panel.getBoundingClientRect().bottom : window.innerHeight) - wrapRef.current.getBoundingClientRect().bottom;
      setUp(below < 190);
    }
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (narration.batch) {
    return (
      <div className="vm-batch">
        <div className="vm-engine-row">
          <span>
            正在生成配音 {narration.batch.done} / {narration.batch.total}
          </span>
          <button type="button" className="vm-link" onClick={narration.cancelBatch}>
            停止
          </button>
        </div>
        <div className="vm-progress thin">
          <span style={{ width: `${(narration.batch.done / Math.max(1, narration.batch.total)) * 100}%` }} />
        </div>
      </div>
    );
  }

  const loading = narration.engine.status === 'loading';
  const need = stats.needAudio.length;
  const mainIds = need > 0 ? stats.needAudio : stats.regenAll;
  const run = (ids: string[]) => {
    setOpen(false);
    narration.generate(ids);
  };
  const mainLabel = stats.withText === 0 ? '先导入文稿或填写文字' : need > 0 ? `为 ${need} 个镜头生成配音` : `全部重新生成（${stats.regenAll.length}）`;
  const items: { label: string; ids: string[] }[] = [
    { label: '仅更新已过期', ids: stats.stale },
    { label: '重试失败项', ids: stats.failed },
    { label: '全部重新生成', ids: stats.regenAll },
  ];

  return (
    <div className="vm-split" ref={wrapRef}>
      <button type="button" className={`vm-gen ${need > 0 ? 'primary' : ''}`} disabled={mainIds.length === 0 || loading} onClick={() => run(mainIds)}>
        <Icon name={need > 0 ? 'sparkle' : 'refresh'} size={16} />
        {mainLabel}
      </button>
      <button
        type="button"
        className={`vm-split-toggle ${need > 0 ? 'primary' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="更多生成方式"
        disabled={stats.regenAll.length === 0}
        onClick={toggle}
      >
        <Icon name="chevronDown" size={16} />
      </button>
      {open && (
        <div className={`vm-menu ${up ? 'up' : ''}`} role="menu">
          {items.map((item) => (
            <button key={item.label} type="button" role="menuitem" disabled={item.ids.length === 0 || loading} onClick={() => run(item.ids)}>
              <span>{item.label}</span>
              <em>{item.ids.length}</em>
            </button>
          ))}
          <div className="vm-menu-hint">新配音生成成功后才会替换旧的，可用 Ctrl+Z 撤销。</div>
        </div>
      )}
    </div>
  );
};

interface NarrationSectionProps {
  settings: ProjectSettings;
  onSettings: (patch: Partial<ProjectSettings>, key?: string) => void;
  narration: NarrationApi;
  stats: NarrationStats;
  rows: NarrationRow[];
  shotCount: number;
  onApplyVoiceToAll: () => void;
  onImportScript: () => void;
  onOpenShot: (id: string) => void;
}

const NarrationSection: React.FC<NarrationSectionProps> = ({ settings, onSettings, narration, stats, rows, shotCount, onApplyVoiceToAll, onImportScript, onOpenShot }) => {
  const [previewing, setPreviewing] = useState(false);
  const busy = !!narration.batch || narration.engine.status === 'loading';
  const filled = stats.imageWithText;
  return (
    <Section id="narration" title="旁白配音">
      <Step n={1} title="文稿" meta={shotCount > 0 ? `${filled} / ${shotCount} 个镜头有文字` : undefined}>
        <div className="vm-progress thin" aria-hidden="true">
          <span style={{ width: `${shotCount > 0 ? (filled / shotCount) * 100 : 0}%` }} />
        </div>
        <button type="button" className="vm-gen" disabled={shotCount === 0} onClick={onImportScript}>
          <Icon name="upload" size={16} />
          导入文稿（txt / 粘贴）
        </button>
        <div className="rf-hint">{shotCount === 0 ? '先添加图片，再导入文稿。' : '一段文字对应一个镜头；也可以在镜头面板里逐个填写。'}</div>
      </Step>

      <Step n={2} title="声音">
        <VoiceSelector
          spec={settings}
          api={narration}
          previewing={previewing}
          onPatch={(patch) => onSettings(patch)}
          onPreview={() => {
            setPreviewing(true);
            void narration.previewVoice(settings).finally(() => setPreviewing(false));
          }}
        />
        <RangeField label="语速" value={Math.round(settings.speed * 100)} min={70} max={150} step={5} unit="%" onChange={(v) => onSettings({ speed: v / 100 }, 'speed')} />
        <button type="button" className="vm-link vm-link-left" onClick={onApplyVoiceToAll}>
          把这个音色和语速应用到所有 AI 配音镜头
        </button>
      </Step>

      <Step n={3} title="生成">
        <GenerateControl narration={narration} stats={stats} />
        <NarrationList rows={rows} disabled={busy} onGenerate={narration.generate} onOpen={onOpenShot} />
        <div className="rf-hint">配音在本机生成，一句话通常需要几秒到十几秒，生成时可以继续编辑。</div>
      </Step>
    </Section>
  );
};

interface ProjectPanelProps {
  settings: ProjectSettings;
  hasIntro: boolean;
  hasOutro: boolean;
  onSettings: (patch: Partial<ProjectSettings>, key?: string) => void;
  onApplyTemplate: (key: TemplateKey) => void;
  onToggleCard: (role: 'intro' | 'outro', on: boolean) => void;
  onResplitAll: () => void;
  narration: NarrationApi;
  narrationStats: NarrationStats;
  narrationRows: NarrationRow[];
  shotCount: number; // 图片镜头数，用来显示几个镜头有文字
  onApplyVoiceToAll: () => void;
  onImportScript: () => void;
  onOpenShot: (id: string) => void;
  onOpenAI: () => void; // 打开 AI 制作方案
}

export const ProjectPanel: React.FC<ProjectPanelProps> = ({
  settings,
  hasIntro,
  hasOutro,
  onSettings,
  onApplyTemplate,
  onToggleCard,
  onResplitAll,
  narration,
  narrationStats,
  narrationRows,
  shotCount,
  onApplyVoiceToAll,
  onImportScript,
  onOpenShot,
  onOpenAI,
}) => (
  <div className="vm-insp">
    <button type="button" className="vm-ai-entry" disabled={shotCount === 0} onClick={onOpenAI}>
      <Icon name="sparkle" size={18} />
      <span>
        <strong>AI 制作方案</strong>
        <small>{shotCount === 0 ? '先添加图片' : '一键写旁白，推荐运镜、字幕效果和标题'}</small>
      </span>
    </button>
    <NarrationSection
      settings={settings}
      onSettings={onSettings}
      narration={narration}
      stats={narrationStats}
      rows={narrationRows}
      shotCount={shotCount}
      onApplyVoiceToAll={onApplyVoiceToAll}
      onImportScript={onImportScript}
      onOpenShot={onOpenShot}
    />

    <Section id="template" title="模板">
      <TemplatePicker value={settings.template} onApply={onApplyTemplate} />
      <div className="rf-hint">套用模板会重设所有镜头的时长、运动和转场，分格与字幕保留；可用 Ctrl+Z 撤销。</div>
    </Section>

    <Section id="cards" title="片头与片尾">
      <Switch checked={hasIntro} label="片头标题卡" hint="显示标题、第几话、作者" onChange={(on) => onToggleCard('intro', on)} />
      <Switch checked={hasOutro} label="片尾引导卡" hint="感谢观看、关注引导" onChange={(on) => onToggleCard('outro', on)} />
    </Section>

    <Section id="background" title="画面背景">
      <SegmentedControl size="sm" ariaLabel="背景" value={settings.background} options={BACKGROUND_OPTIONS} onChange={(v) => onSettings({ background: v })} />
      {settings.background !== 'blur' && (
        <ColorSwatches
          value={settings.backgroundColor}
          allowTransparent={false}
          label={settings.background === 'gradient' ? '渐变底色' : '背景颜色'}
          onChange={(v) => onSettings({ backgroundColor: v }, 'bg-color')}
        />
      )}
      <Switch checked={settings.letterbox} label="电影遮幅" hint="上下加黑边，营造电影感" onChange={(on) => onSettings({ letterbox: on })} />
    </Section>

    <Section id="split" title="自动分格">
      <Switch checked={settings.autoSplit} label="新图片自动分格" hint="按格间空白把长图拆成多个镜头" onChange={(on) => onSettings({ autoSplit: on })} />
      <div className="vm-field">
        <span className="vm-label">同一行多格的顺序</span>
        <SegmentedControl size="sm" ariaLabel="阅读方向" value={settings.readingOrder} options={ORDER_OPTIONS} onChange={(v) => onSettings({ readingOrder: v })} />
      </div>
      <button type="button" className="ghost-btn vm-block-btn" onClick={onResplitAll}>
        <Icon name="split" size={16} />
        全部图片重新分格
      </button>
      <div className="rf-hint">留白很少或画风复杂的漫画可能拆不准，可在镜头面板里点「调整分格」手动修改。</div>
    </Section>
  </div>
);

export const secondsPerScreenOf = (key: TemplateKey): number => templateOf(key).secondsPerScreen;
