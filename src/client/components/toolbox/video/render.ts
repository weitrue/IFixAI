// 图片转视频：逐帧绘制。预览与导出共用同一套绘制，只是图片清晰度和画布尺寸不同

import { CollageImage } from '../collage';
import {
  CENTER_CAMERA,
  Camera,
  Caption,
  CardShot,
  FitKind,
  ImageShot,
  ProjectSettings,
  ClipDuration,
  NARRATION_LEAD,
  NARRATION_TAIL,
  Rect,
  TimedShot,
  Timeline,
  captionCues,
  cueWeight,
  splitWords,
  itemIndexAt,
} from './model';

export interface RenderScene {
  width: number;
  height: number;
  settings: ProjectSettings;
  timeline: Timeline;
  images: Map<string, CollageImage>; // 图片 id -> 用于绘制的图（预览副本或原图）
  clipDuration: ClipDuration; // 旁白音频 id -> 时长，用于按句显示字幕
}

export interface DrawOptions {
  safeArea?: boolean; // 仅预览：显示字幕安全区
}

const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", sans-serif';
const LETTERBOX = 0.09; // 遮幅：上下各占画面高度的 9%
const BACKDROP_DOWNSCALE = 24; // 模糊背景先缩小再放大，代替逐帧高斯模糊
const CAPTION_FADE = 0.3;
const REVEAL_SHARE = 0.85; // 逐词显示：整句在显示时长的前 85% 内出齐
const REVEAL_SECONDS_PER_CHAR = 0.3; // 逐词显示：每个字最多花这么久，避免长时间的静态字幕出得太慢

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const easeSine = (t: number): number => -(Math.cos(Math.PI * t) - 1) / 2;
const easeCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t: number): number => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t: number): number => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2);

// ---------- 取景 ----------

export interface Placement {
  scale: number;
  dx: number; // 格子左上角在画面中的位置
  dy: number;
  dw: number;
  dh: number;
}

/*placePanel
 *@Description: 计算一格画面的摆放: 按适配方式求基础缩放, 乘以取景放大倍数, 再在可移动范围内按 px/py 定位
 *@param scroll 滚动镜头按列宽铺开(竖屏为画面宽, 横屏为画面高)
 */
export const placePanel = (sw: number, sh: number, W: number, H: number, fit: FitKind, cam: Camera, scroll = false): Placement => {
  const base = scroll ? Math.min(W, H) / sw : fit === 'cover' ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh);
  const scale = base * Math.max(1, cam.zoom);
  const dw = sw * scale;
  const dh = sh * scale;
  const dx = dw > W ? (W - dw) * clamp01(cam.px) : (W - dw) / 2;
  const dy = dh > H ? (H - dh) * clamp01(cam.py) : (H - dh) / 2;
  return { scale, dx, dy, dw, dh };
};

/*viewportOf
 *@Description: 取景在格子里看到的区域(按格子宽高归一化), 用于自定义运动编辑器显示取景框
 */
export const viewportOf = (sw: number, sh: number, W: number, H: number, fit: FitKind, cam: Camera): Rect => {
  const p = placePanel(sw, sh, W, H, fit, cam);
  const x = Math.max(0, -p.dx) / p.dw;
  const y = Math.max(0, -p.dy) / p.dh;
  return { x, y, w: Math.min(p.dw, W) / p.dw, h: Math.min(p.dh, H) / p.dh };
};

/*cameraAt
 *@Description: 镜头在进度 p(0~1) 时的取景; 预设运动统一用缓入缓出, 自定义运动在起止取景之间插值
 */
export const cameraAt = (shot: ImageShot, p: number): Camera => {
  const e = easeSine(clamp01(p));
  const z = 1 + shot.motionAmount;
  let a: Camera = CENTER_CAMERA;
  let b: Camera = CENTER_CAMERA;
  switch (shot.motion) {
    case 'zoomIn':
      b = { px: 0.5, py: 0.5, zoom: z };
      break;
    case 'zoomOut':
      a = { px: 0.5, py: 0.5, zoom: z };
      break;
    case 'panLeft':
      a = { px: 1, py: 0.5, zoom: z };
      b = { px: 0, py: 0.5, zoom: z };
      break;
    case 'panRight':
      a = { px: 0, py: 0.5, zoom: z };
      b = { px: 1, py: 0.5, zoom: z };
      break;
    case 'panUp':
      a = { px: 0.5, py: 1, zoom: z };
      b = { px: 0.5, py: 0, zoom: z };
      break;
    case 'panDown':
    case 'scroll':
      a = { px: 0.5, py: 0, zoom: shot.motion === 'scroll' ? 1 : z };
      b = { px: 0.5, py: 1, zoom: shot.motion === 'scroll' ? 1 : z };
      break;
    case 'custom':
      a = shot.customStart;
      b = shot.customEnd;
      break;
    default:
      break;
  }
  return { px: lerp(a.px, b.px, e), py: lerp(a.py, b.py, e), zoom: lerp(a.zoom, b.zoom, e) };
};

// ---------- 背景 ----------

const backdropCache = new WeakMap<CanvasImageSource, Map<string, HTMLCanvasElement | null>>();

const makeBackdrop = (image: CollageImage, crop: Rect, W: number, H: number): HTMLCanvasElement | null => {
  const key = `${crop.x}|${crop.y}|${crop.w}|${crop.h}|${W}x${H}`;
  let byKey = backdropCache.get(image.source);
  if (byKey?.has(key)) return byKey.get(key) ?? null;
  if (!byKey) {
    byKey = new Map();
    backdropCache.set(image.source, byKey);
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(W / BACKDROP_DOWNSCALE));
  canvas.height = Math.max(2, Math.round(H / BACKDROP_DOWNSCALE));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    byKey.set(key, null);
    return null;
  }
  const sw = crop.w * image.width;
  const sh = crop.h * image.height;
  const scale = Math.max(canvas.width / sw, canvas.height / sh);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if ('filter' in ctx) ctx.filter = 'blur(1.5px) saturate(1.2)';
  ctx.drawImage(
    image.source,
    crop.x * image.width,
    crop.y * image.height,
    sw,
    sh,
    (canvas.width - sw * scale) / 2,
    (canvas.height - sh * scale) / 2,
    sw * scale,
    sh * scale
  );
  byKey.set(key, canvas);
  return canvas;
};

const hexToRgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [15, 23, 42];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const mix = (hex: string, other: [number, number, number], t: number): string => {
  const [r, g, b] = hexToRgb(hex);
  return `rgb(${Math.round(lerp(r, other[0], t))}, ${Math.round(lerp(g, other[1], t))}, ${Math.round(lerp(b, other[2], t))})`;
};

const fillGradient = (ctx: CanvasRenderingContext2D, color: string, W: number, H: number): void => {
  const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
  g.addColorStop(0, mix(color, [99, 102, 241], 0.35));
  g.addColorStop(1, mix(color, [0, 0, 0], 0.45));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
};

const drawBackground = (ctx: CanvasRenderingContext2D, scene: RenderScene, image: CollageImage | undefined, crop: Rect): void => {
  const { width: W, height: H, settings } = scene;
  if (settings.background === 'blur' && image) {
    const backdrop = makeBackdrop(image, crop, W, H);
    if (backdrop) {
      ctx.drawImage(backdrop, 0, 0, W, H);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      ctx.fillRect(0, 0, W, H);
      return;
    }
  }
  if (settings.background === 'gradient') {
    fillGradient(ctx, settings.backgroundColor, W, H);
    return;
  }
  ctx.fillStyle = settings.backgroundColor;
  ctx.fillRect(0, 0, W, H);
};

// ---------- 文字 ----------

const roundRectPath = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void => {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
};

// 按字符折行：中文没有空格，逐字测量；英文单词尽量不拆开
const wrapText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] => {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    const tokens = para.match(/[A-Za-z0-9'’.,!?-]+\s*|\s+|./gu) ?? [];
    let line = '';
    for (const token of tokens) {
      const next = line + token;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line.trimEnd());
        line = token.trimStart();
      } else {
        line = next;
      }
    }
    lines.push(line.trimEnd());
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, -1)}…`;
  return kept;
};

interface CaptionMetrics {
  size: number;
  weight: number;
}

const CAPTION_METRICS: Record<Caption['style'], CaptionMetrics> = {
  subtitle: { size: 0.05, weight: 700 },
  bubble: { size: 0.044, weight: 600 },
  title: { size: 0.082, weight: 900 },
};

// 竖屏底部要避开平台的标题、按钮区域，留得更多
const safeMargins = (W: number, H: number): { top: number; bottom: number; side: number } => {
  const portrait = H > W;
  return { top: H * (portrait ? 0.12 : 0.1), bottom: H * (portrait ? 0.2 : 0.12), side: W * 0.08 };
};

// 逐词显示：返回每一行此刻已出现的前缀; 词按字数占比依次出现
const visiblePrefixes = (lines: string[], local: number, dur: number): string[] => {
  const words = lines.map((line) => splitWords(line));
  const total = words.reduce((sum, list) => sum + list.reduce((s, w) => s + cueWeight(w), 0), 0);
  const span = Math.min(dur * REVEAL_SHARE, total * REVEAL_SECONDS_PER_CHAR);
  let before = 0;
  return words.map((list) =>
    list.reduce((text, word) => {
      const at = total > 0 ? (before / total) * span : 0;
      before += cueWeight(word);
      return local >= at ? text + word : text;
    }, '')
  );
};

interface CaptionMotion {
  alpha: number;
  scale: number;
  rise: number; // 向上滑入时的下偏移，单位是字号的倍数
}

// 入场动画：只取决于字幕出现后经过的时间 local，预览和导出结果一致; 无动画时一出现就是最终样子
const captionMotion = (animation: Caption['animation'], local: number): CaptionMotion => {
  switch (animation) {
    case 'fade':
      return { alpha: clamp01(local / 0.25), scale: 1, rise: 0 };
    case 'rise': {
      const a = clamp01(local / CAPTION_FADE);
      return { alpha: a, scale: 1, rise: (1 - easeOut(a)) * 0.5 };
    }
    case 'bounce':
      return { alpha: clamp01(local / 0.12), scale: 0.6 + 0.4 * easeOutBack(clamp01(local / 0.4)), rise: 0 };
    case 'zoom': {
      const a = clamp01(local / 0.3);
      return { alpha: a, scale: 0.75 + 0.25 * easeOut(a), rise: 0 };
    }
    default:
      return { alpha: 1, scale: 1, rise: 0 };
  }
};

// local、dur 是相对这条字幕自己的显示区间，入场动画和逐词显示按它计算
const drawCaption = (ctx: CanvasRenderingContext2D, rawText: string, caption: Caption, W: number, H: number, local: number, dur: number): void => {
  const text = rawText.trim();
  if (!text || local < 0 || local > dur) return;
  const base = Math.min(W, H);
  const m = CAPTION_METRICS[caption.style];
  const size = Math.round(base * m.size);
  const lineH = size * 1.36;
  const margins = safeMargins(W, H);
  const motion = captionMotion(caption.animation, local);
  if (motion.alpha <= 0) return;

  ctx.save();
  ctx.globalAlpha *= motion.alpha;
  ctx.font = `${m.weight} ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = wrapText(ctx, text, W - margins.side * 2 - (caption.style === 'bubble' ? size * 1.4 : 0), 4);
  const blockH = lines.length * lineH;
  const rise = motion.rise * size;
  let top = H - margins.bottom - blockH;
  if (caption.position === 'top') top = margins.top;
  if (caption.position === 'center') top = (H - blockH) / 2;
  top += rise;
  const cx = W / 2;
  if (motion.scale !== 1) {
    const cy = top + blockH / 2;
    ctx.translate(cx, cy);
    ctx.scale(motion.scale, motion.scale);
    ctx.translate(-cx, -cy);
  }
  // 逐词显示：整句先按完整文字排版，再靠左对齐地画出已出现的部分，文字不会跳动
  const byWord = caption.reveal === 'word';
  const shown = byWord ? visiblePrefixes(lines, local, dur) : lines;
  const lineX = byWord ? lines.map((line) => cx - ctx.measureText(line).width / 2) : lines.map(() => cx);
  if (byWord) ctx.textAlign = 'left';

  if (caption.style === 'bubble') {
    const textW = Math.max(...lines.map((line) => ctx.measureText(line).width));
    const padX = size * 0.7;
    const padY = size * 0.42;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = size * 0.6;
    ctx.shadowOffsetY = size * 0.12;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    roundRectPath(ctx, cx - textW / 2 - padX, top - padY, textW + padX * 2, blockH + padY * 2, size * 0.7);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#111827';
    shown.forEach((line, i) => ctx.fillText(line, lineX[i], top + lineH * (i + 0.5)));
    ctx.restore();
    return;
  }

  if (caption.style === 'title') {
    const bandPad = size * 0.6;
    const g = ctx.createLinearGradient(0, top - bandPad, 0, top + blockH + bandPad);
    g.addColorStop(0, 'rgba(0, 0, 0, 0)');
    g.addColorStop(0.5, 'rgba(0, 0, 0, 0.5)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, top - bandPad, W, blockH + bandPad * 2);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
    ctx.shadowBlur = size * 0.3;
    ctx.fillStyle = '#ffffff';
    shown.forEach((line, i) => ctx.fillText(line, lineX[i], top + lineH * (i + 0.5)));
    ctx.restore();
    return;
  }

  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, size * 0.16);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = size * 0.25;
  shown.forEach((line, i) => {
    const y = top + lineH * (i + 0.5);
    ctx.strokeText(line, lineX[i], y);
  });
  ctx.shadowColor = 'transparent';
  shown.forEach((line, i) => ctx.fillText(line, lineX[i], top + lineH * (i + 0.5)));
  ctx.restore();
};

// ---------- 镜头 ----------

const drawImageShot = (ctx: CanvasRenderingContext2D, scene: RenderScene, item: TimedShot, shot: ImageShot, local: number, dur: number): void => {
  const { width: W, height: H } = scene;
  const image = scene.images.get(shot.imageId);
  drawBackground(ctx, scene, image, shot.crop);
  if (!image) return;

  const sx = shot.crop.x * image.width;
  const sy = shot.crop.y * image.height;
  const sw = Math.max(1, shot.crop.w * image.width);
  const sh = Math.max(1, shot.crop.h * image.height);
  const p = placePanel(sw, sh, W, H, shot.fit, cameraAt(shot, local / dur), shot.motion === 'scroll');

  // 只取画面内可见的部分，长条漫画不必每帧都整张参与绘制
  const vx0 = Math.max(0, p.dx);
  const vy0 = Math.max(0, p.dy);
  const vx1 = Math.min(W, p.dx + p.dw);
  const vy1 = Math.min(H, p.dy + p.dh);
  if (vx1 > vx0 && vy1 > vy0) {
    ctx.drawImage(
      image.source,
      sx + (vx0 - p.dx) / p.scale,
      sy + (vy0 - p.dy) / p.scale,
      (vx1 - vx0) / p.scale,
      (vy1 - vy0) / p.scale,
      vx0,
      vy0,
      vx1 - vx0,
      vy1 - vy0
    );
  }
  drawShotCaption(ctx, scene, item, shot, local, dur);
};

/*drawShotCaption
 *@Description: 字幕跟随旁白时按句显示旁白文字(有音频按音频时长分配, 没有音频按镜头时长分配), 否则整段显示字幕文字
 */
const drawShotCaption = (ctx: CanvasRenderingContext2D, scene: RenderScene, item: TimedShot, shot: ImageShot, local: number, dur: number): void => {
  const { width: W, height: H } = scene;
  const narrationText = shot.narration.text.trim();
  if (!shot.caption.followNarration || !narrationText) {
    drawCaption(ctx, shot.caption.text, shot.caption, W, H, local, dur);
    return;
  }
  const prev = scene.timeline.items[item.index - 1];
  const start = (prev ? prev.transOut : 0) + NARRATION_LEAD;
  const audioDur = shot.narration.audioId ? scene.clipDuration(shot.narration.audioId) : undefined;
  const end = Math.min(dur - item.transOut, audioDur ? start + audioDur : dur - item.transOut - NARRATION_TAIL);
  const cue = captionCues(narrationText, start, Math.max(start + 0.3, end)).find((c) => local >= c.start && local < c.end);
  if (cue) drawCaption(ctx, cue.text, shot.caption, W, H, local - cue.start, cue.end - cue.start);
};

const COVER_PUSH = 0.05; // 铺满的封面在卡片时长内缓慢放大 5%

// 封面：铺满时按 cover 裁剪并缓慢推近；完整显示时整张图居中，空白处垫同一张图的模糊版
const drawCover = (ctx: CanvasRenderingContext2D, scene: RenderScene, card: CardShot, image: CollageImage, local: number, dur: number): void => {
  const { width: W, height: H } = scene;
  if (card.cover.fit === 'contain') {
    const backdrop = makeBackdrop(image, FULL, W, H);
    if (backdrop) ctx.drawImage(backdrop, 0, 0, W, H);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(0, 0, W, H);
    const scale = Math.min(W / image.width, H / image.height);
    const dw = image.width * scale;
    const dh = image.height * scale;
    ctx.drawImage(image.source, (W - dw) / 2, (H - dh) / 2, dw, dh);
  } else {
    const zoom = 1 + COVER_PUSH * easeSine(clamp01(local / dur));
    const scale = Math.max(W / image.width, H / image.height) * zoom;
    const dw = image.width * scale;
    const dh = image.height * scale;
    ctx.drawImage(image.source, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }
  const dim = clamp01(card.cover.dim);
  if (dim <= 0) return;
  if (card.cover.textPosition === 'bottom') {
    // 文字在底部时用由下往上的渐变暗化，画面上半部分保持明亮
    const g = ctx.createLinearGradient(0, H, 0, H * 0.35);
    g.addColorStop(0, `rgba(0, 0, 0, ${Math.min(0.9, dim * 2)})`);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = `rgba(0, 0, 0, ${dim * 0.3})`;
  } else {
    ctx.fillStyle = `rgba(0, 0, 0, ${dim})`;
  }
  ctx.fillRect(0, 0, W, H);
};

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

const drawCard = (ctx: CanvasRenderingContext2D, scene: RenderScene, card: CardShot, local: number, dur: number): void => {
  const { width: W, height: H, settings } = scene;
  const coverImage = card.background === 'cover' && card.cover.imageId ? scene.images.get(card.cover.imageId) : undefined;
  const blurImage = card.background === 'blur' && card.backdropImageId ? scene.images.get(card.backdropImageId) : undefined;
  const backdrop = blurImage ? makeBackdrop(blurImage, { x: 0, y: 0, w: 1, h: Math.min(1, blurImage.width / blurImage.height) }, W, H) : null;
  if (coverImage) {
    drawCover(ctx, scene, card, coverImage, local, dur);
  } else if (backdrop) {
    ctx.drawImage(backdrop, 0, 0, W, H);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(0, 0, W, H);
  } else {
    fillGradient(ctx, settings.backgroundColor, W, H);
  }
  const textPosition = coverImage ? card.cover.textPosition : 'center';
  if (textPosition === 'none') return;

  const base = Math.min(W, H);
  const maxW = W * 0.82;
  const reveal = (delay: number) => easeOut(clamp01((local - delay) / 0.55));
  const blocks: { text: string; size: number; weight: number; color: string; delay: number; lines: number }[] = [
    { text: card.title, size: base * 0.09, weight: 900, color: '#ffffff', delay: 0.1, lines: 3 },
    { text: card.subtitle, size: base * 0.046, weight: 600, color: 'rgba(255, 255, 255, 0.88)', delay: 0.3, lines: 2 },
    { text: card.note, size: base * 0.034, weight: 500, color: 'rgba(255, 255, 255, 0.66)', delay: 0.45, lines: 2 },
  ].filter((b) => b.text.trim());

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const laid = blocks.map((b) => {
    ctx.font = `${b.weight} ${Math.round(b.size)}px ${FONT}`;
    return { ...b, wrapped: wrapText(ctx, b.text.trim(), maxW, b.lines) };
  });
  const accentH = base * 0.008;
  const gap = base * 0.035;
  const heights = laid.map((b) => b.wrapped.length * b.size * 1.3);
  const total = heights.reduce((s, h) => s + h, 0) + (laid.length > 1 ? accentH + gap * 2 : 0) + Math.max(0, laid.length - 2) * gap;
  // 底部文字放在平台界面遮挡区之上
  let y = textPosition === 'bottom' ? H - safeMargins(W, H).bottom - total : (H - total) / 2;
  const baseAlpha = ctx.globalAlpha;

  laid.forEach((b, i) => {
    const r = reveal(b.delay);
    ctx.globalAlpha = baseAlpha * r;
    ctx.font = `${b.weight} ${Math.round(b.size)}px ${FONT}`;
    ctx.fillStyle = b.color;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = b.size * 0.3;
    const offset = (1 - r) * b.size * 0.6;
    b.wrapped.forEach((line, k) => ctx.fillText(line, W / 2, y + offset + b.size * 1.3 * (k + 0.5)));
    y += heights[i];
    if (i === 0 && laid.length > 1) {
      ctx.shadowColor = 'transparent';
      const accentW = W * 0.12 * reveal(0.2);
      const g = ctx.createLinearGradient(W / 2 - accentW / 2, 0, W / 2 + accentW / 2, 0);
      g.addColorStop(0, '#a5b4fc');
      g.addColorStop(1, '#f0abfc');
      ctx.globalAlpha = baseAlpha;
      ctx.fillStyle = g;
      roundRectPath(ctx, W / 2 - accentW / 2, y + gap, accentW, accentH, accentH / 2);
      ctx.fill();
      y += accentH + gap * 2;
    } else if (i > 0) {
      y += gap;
    }
  });
  ctx.restore();
};

const drawItem = (ctx: CanvasRenderingContext2D, scene: RenderScene, item: TimedShot, t: number): void => {
  const dur = Math.max(0.001, item.end - item.start);
  const local = Math.min(dur, Math.max(0, t - item.start));
  ctx.save();
  if (item.shot.kind === 'image') drawImageShot(ctx, scene, item, item.shot, local, dur);
  else drawCard(ctx, scene, item.shot, local, dur);
  ctx.restore();
};

// ---------- 转场 ----------

const drawTransition = (ctx: CanvasRenderingContext2D, scene: RenderScene, a: TimedShot, b: TimedShot, q: number, t: number): void => {
  const { width: W, height: H } = scene;
  const e = easeCubic(clamp01(q));
  const overlay = (color: string, alpha: number) => {
    ctx.save();
    ctx.globalAlpha = clamp01(alpha);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  };
  const scaled = (item: TimedShot, scale: number, alpha: number) => {
    ctx.save();
    ctx.globalAlpha = clamp01(alpha);
    ctx.translate(W / 2, H / 2);
    ctx.scale(scale, scale);
    ctx.translate(-W / 2, -H / 2);
    drawItem(ctx, scene, item, t);
    ctx.restore();
  };
  const shifted = (item: TimedShot, x: number, y: number) => {
    ctx.save();
    ctx.translate(x, y);
    drawItem(ctx, scene, item, t);
    ctx.restore();
  };

  switch (a.shot.transition) {
    case 'dipBlack':
    case 'flash': {
      const color = a.shot.transition === 'flash' ? '#ffffff' : '#000000';
      if (q < 0.5) {
        drawItem(ctx, scene, a, t);
        overlay(color, easeSine(q * 2));
      } else {
        drawItem(ctx, scene, b, t);
        overlay(color, easeSine((1 - q) * 2));
      }
      return;
    }
    case 'slideLeft':
      shifted(a, -W * e, 0);
      shifted(b, W * (1 - e), 0);
      return;
    case 'slideUp':
      shifted(a, 0, -H * e);
      shifted(b, 0, H * (1 - e));
      return;
    case 'zoom':
      scaled(a, 1 + 0.35 * e, 1);
      scaled(b, 0.86 + 0.14 * e, e);
      return;
    default:
      drawItem(ctx, scene, a, t);
      ctx.save();
      ctx.globalAlpha = e;
      drawItem(ctx, scene, b, t);
      ctx.restore();
  }
};

/*drawFrame
 *@Description: 绘制 t 秒时的画面: 当前镜头(处于转场时与上一个镜头合成) + 遮幅 + 预览安全区
 *@param ctx 画布上下文, 尺寸须与 scene 一致
 */
export const drawFrame = (ctx: CanvasRenderingContext2D, scene: RenderScene, t: number, options: DrawOptions = {}): void => {
  const { width: W, height: H, timeline, settings } = scene;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);

  if (timeline.items.length > 0) {
    const index = itemIndexAt(timeline, t);
    const current = timeline.items[index];
    const prev = timeline.items[index - 1];
    if (prev && prev.transOut > 0 && t < prev.end) {
      drawTransition(ctx, scene, prev, current, (t - current.start) / prev.transOut, t);
    } else {
      drawItem(ctx, scene, current, t);
    }
  }

  if (settings.letterbox) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H * LETTERBOX);
    ctx.fillRect(0, H * (1 - LETTERBOX), W, H * LETTERBOX);
  }

  if (options.safeArea) {
    const m = safeMargins(W, H);
    ctx.setLineDash([Math.max(4, W / 90), Math.max(4, W / 90)]);
    ctx.lineWidth = Math.max(1, W / 400);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.strokeRect(m.side, m.top, W - m.side * 2, H - m.top - m.bottom);
    ctx.setLineDash([]);
  }
  ctx.restore();
};

// 时间轴缩略图：取格子顶部一段，长条格子不会被压成一条线
const thumbCache = new Map<string, string>();
const thumbOwner = new Map<string, CanvasImageSource>(); // 同尺寸不同图片会撞键，记录归属再比对

export const shotThumb = (image: CollageImage, crop: Rect, height = 64): string => {
  const sw = crop.w * image.width;
  const sh = Math.min(crop.h * image.height, sw * 1.25);
  const key = `${crop.x}|${crop.y}|${crop.w}|${crop.h}|${image.width}x${image.height}|${height}`;
  const cached = thumbCache.get(key);
  if (cached && thumbOwner.get(key) === image.source) return cached;
  const canvas = document.createElement('canvas');
  canvas.height = height;
  canvas.width = Math.max(8, Math.round((sw / sh) * height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image.source, crop.x * image.width, crop.y * image.height, sw, sh, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.8);
  thumbCache.set(key, url);
  thumbOwner.set(key, image.source);
  return url;
};
