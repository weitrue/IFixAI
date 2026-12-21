// 漫画自动分格：在缩小的灰度图上找整行（整列）都是底色的“格间空白”，按空白把图切成一格一格

import { CollageImage } from '../collage';
import { FULL_RECT, ReadingOrder, Rect } from './model';

const ANALYSIS_WIDTH = 240; // 分析用的宽度，足够找出空白，又不会太慢
const MAX_ANALYSIS_HEIGHT = 12000;
const LUMA_TOLERANCE = 22; // 与底色亮度差在这个范围内算作空白
const GUTTER_FILL = 0.985; // 一行里 98.5% 的像素是底色才算空白行，允许少量噪点
const SPLIT_MIN_ASPECT = 1.3; // 高宽比低于这个值的图（普通照片、单格）只裁白边，不切分
const PAD_PX = 1; // 每格四周多留 1 个分析像素（约原图宽度的 0.4%），避免切到描边又不带进大段留白

interface LumaMap {
  w: number;
  h: number;
  data: Uint8ClampedArray; // 每像素一个亮度值
  bg: number; // 估计的底色亮度
}

const lumaCache = new WeakMap<CanvasImageSource, LumaMap | null>();

const estimateBackground = (data: Uint8ClampedArray, w: number, h: number): number => {
  const buckets = new Array<number>(32).fill(0);
  const add = (v: number) => {
    buckets[v >> 3] += 1;
  };
  for (let x = 0; x < w; x++) {
    add(data[x]);
    add(data[(h - 1) * w + x]);
  }
  for (let y = 0; y < h; y++) {
    add(data[y * w]);
    add(data[y * w + w - 1]);
  }
  let best = 0;
  for (let i = 1; i < buckets.length; i++) if (buckets[i] > buckets[best]) best = i;
  return best * 8 + 4;
};

const readLuma = (image: CollageImage): LumaMap | null => {
  if (lumaCache.has(image.source)) return lumaCache.get(image.source) ?? null;
  const scale = Math.min(1, ANALYSIS_WIDTH / image.width, MAX_ANALYSIS_HEIGHT / image.height);
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    lumaCache.set(image.source, null);
    return null;
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(image.source, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const data = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) {
    data[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
  }
  const map: LumaMap = { w, h, data, bg: estimateBackground(data, w, h) };
  lumaCache.set(image.source, map);
  return map;
};

const isBg = (map: LumaMap, v: number): boolean => Math.abs(v - map.bg) <= LUMA_TOLERANCE;

const rowIsGutter = (map: LumaMap, y: number, x0: number, x1: number): boolean => {
  const need = (x1 - x0) * GUTTER_FILL;
  let hits = 0;
  const base = y * map.w;
  for (let x = x0; x < x1; x++) if (isBg(map, map.data[base + x])) hits++;
  return hits >= need;
};

const colIsGutter = (map: LumaMap, x: number, y0: number, y1: number): boolean => {
  const need = (y1 - y0) * GUTTER_FILL;
  let hits = 0;
  for (let y = y0; y < y1; y++) if (isBg(map, map.data[y * map.w + x])) hits++;
  return hits >= need;
};

// 把“是否空白”的序列切成内容段；短于 minGap 的空白视为内容的一部分
const contentRuns = (gutter: boolean[], minGap: number): [number, number][] => {
  const runs: [number, number][] = [];
  let start = -1;
  let gap = 0;
  for (let i = 0; i < gutter.length; i++) {
    if (!gutter[i]) {
      if (start < 0) start = i;
      gap = 0;
      continue;
    }
    if (start < 0) continue;
    gap += 1;
    if (gap >= minGap) {
      runs.push([start, i - gap + 1]);
      start = -1;
      gap = 0;
    }
  }
  if (start >= 0) runs.push([start, gutter.length - gap]);
  return runs;
};

// 去掉太矮的碎片（页码、噪点）：极小的丢弃，偏小的并到相邻段
const tidyRuns = (runs: [number, number][], dropBelow: number, mergeBelow: number): [number, number][] => {
  const kept = runs.filter(([a, b]) => b - a >= dropBelow);
  const out: [number, number][] = [];
  for (const run of kept) {
    const last = out[out.length - 1];
    if (last && (run[1] - run[0] < mergeBelow || last[1] - last[0] < mergeBelow)) {
      last[1] = run[1];
    } else {
      out.push([run[0], run[1]]);
    }
  }
  return out;
};

// 在 [x0,x1)×[y0,y1) 里收缩到内容的外接框
const trimBox = (map: LumaMap, x0: number, y0: number, x1: number, y1: number): [number, number, number, number] | null => {
  let top = y0;
  while (top < y1 && rowIsGutter(map, top, x0, x1)) top++;
  let bottom = y1;
  while (bottom > top && rowIsGutter(map, bottom - 1, x0, x1)) bottom--;
  if (bottom <= top) return null;
  let left = x0;
  while (left < x1 && colIsGutter(map, left, top, bottom)) left++;
  let right = x1;
  while (right > left && colIsGutter(map, right - 1, top, bottom)) right--;
  if (right <= left) return null;
  return [left, top, right, bottom];
};

const toRect = (map: LumaMap, box: [number, number, number, number]): Rect => {
  const x = Math.max(0, (box[0] - PAD_PX) / map.w);
  const y = Math.max(0, (box[1] - PAD_PX) / map.h);
  const r = Math.min(1, (box[2] + PAD_PX) / map.w);
  const b = Math.min(1, (box[3] + PAD_PX) / map.h);
  return { x, y, w: r - x, h: b - y };
};

// 漫画的格间空白几乎都是白色或黑色；照片里大片天空等不会被误判
const hasComicGutter = (map: LumaMap): boolean => map.bg >= 220 || map.bg <= 36;

/*detectPanels
 *@Description: 自动分格: 先按整行空白切成横条, 横条内再按整列空白切成多格, 每格收缩到内容外接框
 *@param image 用于分析的图片(建议用预览副本)
 *@param order 同一行多格时的阅读方向
 *@return 归一化的格子区域, 按阅读顺序排列; 找不到格子时返回整张图
 */
export const detectPanels = (image: CollageImage, order: ReadingOrder): Rect[] => {
  const map = readLuma(image);
  if (!map) return [FULL_RECT];

  const whole = trimBox(map, 0, 0, map.w, map.h);
  if (!whole) return [FULL_RECT];
  if (image.height / image.width < SPLIT_MIN_ASPECT || !hasComicGutter(map)) return [toRect(map, whole)];

  const minGap = Math.max(2, Math.round(map.w * 0.012));
  const rowGutter = Array.from({ length: map.h }, (_, y) => rowIsGutter(map, y, 0, map.w));
  const bands = tidyRuns(contentRuns(rowGutter, minGap), Math.round(map.w * 0.05), Math.round(map.w * 0.12));

  const rects: Rect[] = [];
  for (const [y0, y1] of bands) {
    const band = trimBox(map, 0, y0, map.w, y1);
    if (!band) continue;
    const colGutter = Array.from({ length: band[2] - band[0] }, (_, i) => colIsGutter(map, band[0] + i, band[1], band[3]));
    const cols = contentRuns(colGutter, minGap).filter(([a, b]) => b - a >= map.w * 0.2);
    if (cols.length < 2) {
      rects.push(toRect(map, band));
      continue;
    }
    const cells = cols
      .map(([a, b]) => trimBox(map, band[0] + a, band[1], band[0] + b, band[3]))
      .filter((box): box is [number, number, number, number] => box !== null)
      .map((box) => toRect(map, box));
    rects.push(...(order === 'rtl' ? cells.reverse() : cells));
  }
  return rects.length > 0 ? rects : [toRect(map, whole)];
};

/*bandsFromCuts
 *@Description: 手动分格: 按分割线把图切成横条, 每条收缩到内容外接框
 *@param cuts 分割线位置(按图高归一化), 无需排序
 */
export const bandsFromCuts = (image: CollageImage, cuts: number[]): Rect[] => {
  const edges = [0, ...cuts.filter((c) => c > 0 && c < 1).sort((a, b) => a - b), 1];
  const map = readLuma(image);
  const rects: Rect[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const top = edges[i];
    const bottom = edges[i + 1];
    if (bottom - top < 0.004) continue;
    if (!map) {
      rects.push({ x: 0, y: top, w: 1, h: bottom - top });
      continue;
    }
    const box = trimBox(map, 0, Math.floor(top * map.h), map.w, Math.min(map.h, Math.ceil(bottom * map.h)));
    rects.push(box ? toRect(map, box) : { x: 0, y: top, w: 1, h: bottom - top });
  }
  return rects.length > 0 ? rects : [FULL_RECT];
};

// 由已有格子反推分割线：相邻两行格子之间取中点，同一行的多格不产生分割线
export const cutsFromRects = (rects: Rect[]): number[] => {
  const sorted = rects.slice().sort((a, b) => a.y - b.y);
  const cuts: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prevBottom = Math.max(...sorted.slice(0, i).map((r) => r.y + r.h));
    const top = sorted[i].y;
    if (top >= prevBottom - 0.002) cuts.push((prevBottom + top) / 2);
  }
  return cuts;
};
