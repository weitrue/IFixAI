// 切图：把一张图片切成 行 × 列 块。先合成一张“对齐网格”的大图，再按格子切开，保证拼起来严丝合缝

import { CellView, CollageImage, MAX_PIXELS, MAX_SIDE, coverRect } from './collage';

export type SplitMode = 'cover' | 'pad' | 'original';

export interface SplitConfig {
  cols: number;
  rows: number;
  mode: SplitMode; // cover：裁剪取景；pad：补边；original：保持原图比例
  view: CellView;
  tileSize: number; // 单块宽度（像素），0 表示按原图分辨率自动决定
}

export interface SplitPlan {
  cols: number;
  rows: number;
  tileW: number;
  tileH: number;
  width: number; // 合成大图的宽高 = 单块尺寸 × 行列数
  height: number;
  scaledDown: boolean; // 超出浏览器画布上限时自动缩小
}

export const MAX_SPLIT_GRID = 6;

// 合成大图的宽高比：保持比例时跟随原图，否则为 列数 : 行数（每块是正方形）
export const targetAspect = (config: SplitConfig, iw: number, ih: number): number =>
  config.mode === 'original' ? iw / ih : config.cols / config.rows;

export const planSplit = (iw: number, ih: number, config: SplitConfig): SplitPlan => {
  const cols = Math.max(1, Math.round(config.cols));
  const rows = Math.max(1, Math.round(config.rows));
  const aspect = targetAspect({ ...config, cols, rows }, iw, ih);
  const imageAspect = iw / ih;

  let width: number;
  let height: number;
  if (config.tileSize > 0) {
    const tileAspect = (aspect * rows) / cols;
    width = config.tileSize * cols;
    height = Math.max(1, Math.round(config.tileSize / tileAspect)) * rows;
  } else if (config.mode === 'original') {
    width = iw;
    height = ih;
  } else if (config.mode === 'cover') {
    const zoom = Math.max(1, config.view.zoom);
    if (aspect >= imageAspect) {
      width = iw / zoom;
      height = width / aspect;
    } else {
      height = ih / zoom;
      width = height * aspect;
    }
  } else if (aspect >= imageAspect) {
    height = ih;
    width = ih * aspect;
  } else {
    width = iw;
    height = iw / aspect;
  }

  let tileW = Math.max(1, Math.floor(width / cols));
  let tileH = Math.max(1, Math.floor(height / rows));
  let scaledDown = false;

  for (let i = 0; i < 4; i++) {
    const w = tileW * cols;
    const h = tileH * rows;
    const factor = Math.min(MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
    if (factor >= 1) break;
    scaledDown = true;
    tileW = Math.max(1, Math.floor(tileW * factor * 0.99));
    tileH = Math.max(1, Math.floor(tileH * factor * 0.99));
  }

  return { cols, rows, tileW, tileH, width: tileW * cols, height: tileH * rows, scaledDown };
};

// 把图片按所选方式画到合成画布上
export const drawComposite = (
  ctx: CanvasRenderingContext2D,
  image: CollageImage,
  plan: SplitPlan,
  config: SplitConfig,
  background: string | null
): void => {
  const { width, height } = plan;
  ctx.clearRect(0, 0, width, height);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (config.mode === 'cover') {
    const r = coverRect(width, height, image.width, image.height, config.view);
    ctx.drawImage(image.source, r.sx, r.sy, r.sw, r.sh, 0, 0, width, height);
  } else if (config.mode === 'pad') {
    const scale = Math.min(width / image.width, height / image.height);
    const dw = image.width * scale;
    const dh = image.height * scale;
    ctx.drawImage(image.source, (width - dw) / 2, (height - dh) / 2, dw, dh);
  } else {
    ctx.drawImage(image.source, 0, 0, width, height);
  }
};

// 从合成画布里切出第 index 块（按行优先，从 0 开始）
export const sliceTile = (composite: HTMLCanvasElement, plan: SplitPlan, index: number): HTMLCanvasElement => {
  const col = index % plan.cols;
  const row = Math.floor(index / plan.cols);
  const tile = document.createElement('canvas');
  tile.width = plan.tileW;
  tile.height = plan.tileH;
  const ctx = tile.getContext('2d');
  if (!ctx) throw new Error('当前浏览器不支持 Canvas');
  ctx.drawImage(composite, col * plan.tileW, row * plan.tileH, plan.tileW, plan.tileH, 0, 0, plan.tileW, plan.tileH);
  return tile;
};

export const tileName = (index: number, total: number, ext: string): string => {
  const digits = Math.max(2, String(total).length);
  return `tile-${String(index + 1).padStart(digits, '0')}.${ext}`;
};

export const MOMENTS_MAX = 9;

export interface MomentsLayout {
  shown: number; // 朋友圈实际能放下的张数（最多 9）
  columns: number; // 朋友圈排布的列数
  overflow: number; // 超出 9 张、发不出去的张数
  matches: boolean; // 朋友圈列数与切分列数一致，拼回去不会错位
}

// 朋友圈的排布规则：1 张单图，4 张 2×2，其余（2、3、5–9 张）一行 3 列
export const momentsLayout = (cols: number, rows: number): MomentsLayout => {
  const total = Math.max(0, cols * rows);
  const shown = Math.min(total, MOMENTS_MAX);
  const columns = shown <= 1 ? 1 : shown === 4 ? 2 : 3;
  return {
    shown,
    columns,
    overflow: total - shown,
    matches: total <= MOMENTS_MAX && cols === columns,
  };
};
