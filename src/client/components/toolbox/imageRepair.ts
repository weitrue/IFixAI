// 图片修复：去水印（金字塔填充 + 噪点还原）与去马赛克（方块网格插值）
// 前半部分是纯像素运算，后半部分是 Canvas 封装

export type RGBAData = Uint8ClampedArray;

export interface MosaicGrid {
  size: number; // 方块边长（像素）
  offsetX: number; // 方块起始列相对区域左边的偏移
  offsetY: number; // 方块起始行相对区域上边的偏移
}

export interface MosaicDetection extends MosaicGrid {
  score: number; // 对齐度，越大越像规则马赛克
}

const MOSAIC_MIN_SIZE = 3;
const MOSAIC_MAX_SIZE = 64;
const MOSAIC_DETECT_THRESHOLD = 2.5;
const MOSAIC_MIN_ENERGY_FRACTION = 0.7;
const MASK_ALPHA_THRESHOLD = 64;
const MAX_ROI_PIXELS = 12_000_000;
const MAX_REPAIR_PIXELS = 36_000_000;
const MAX_MASK_SIDE = 2048;

const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max);

// ---------------------------------------------------------------- 选区处理

// 按半径向外扩张选区，用来盖住水印边缘的半透明过渡
export const dilateMask = (mask: Uint8Array, w: number, h: number, r: number): Uint8Array => {
  if (r <= 0) return mask.slice();

  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const from = Math.max(0, x - r);
      const to = Math.min(w - 1, x + r);
      for (let nx = from; nx <= to; nx++) tmp[y * w + nx] = 1;
    }
  }

  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!tmp[y * w + x]) continue;
      const from = Math.max(0, y - r);
      const to = Math.min(h - 1, y + r);
      for (let ny = from; ny <= to; ny++) out[ny * w + x] = 1;
    }
  }
  return out;
};

// 把选区边缘做成渐变，返回 0-1 的透明度；选区内部保持 1
export const softenMask = (mask: Uint8Array, w: number, h: number, r: number): Float32Array => {
  const dilated = dilateMask(mask, w, h, r);
  const alpha = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);
  const taps = 2 * r + 1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += dilated[y * w + clamp(x + k, 0, w - 1)];
      tmp[y * w + x] = sum / taps;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += tmp[clamp(y + k, 0, h - 1) * w + x];
      alpha[y * w + x] = sum / taps;
    }
  }
  return alpha;
};

// ---------------------------------------------------------------- 去水印

interface PyramidLevel {
  w: number;
  h: number;
  color: Float32Array; // RGBA，已归一化
  weight: Float32Array; // 0 表示该处没有已知像素
}

const downsample = (prev: PyramidLevel): PyramidLevel => {
  const w = Math.ceil(prev.w / 2);
  const h = Math.ceil(prev.h / 2);
  const color = new Float32Array(w * h * 4);
  const weight = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sumW = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const px = x * 2 + dx;
          const py = y * 2 + dy;
          if (px >= prev.w || py >= prev.h) continue;
          const i = py * prev.w + px;
          const wt = prev.weight[i];
          if (wt <= 0) continue;
          sumW += wt;
          r += prev.color[i * 4] * wt;
          g += prev.color[i * 4 + 1] * wt;
          b += prev.color[i * 4 + 2] * wt;
          a += prev.color[i * 4 + 3] * wt;
        }
      }
      const o = y * w + x;
      if (sumW > 0) {
        color[o * 4] = r / sumW;
        color[o * 4 + 1] = g / sumW;
        color[o * 4 + 2] = b / sumW;
        color[o * 4 + 3] = a / sumW;
        weight[o] = Math.min(1, sumW);
      }
    }
  }
  return { w, h, color, weight };
};

const fillFromCoarse = (fine: PyramidLevel, coarse: PyramidLevel): void => {
  for (let y = 0; y < fine.h; y++) {
    const sy = (y + 0.5) / 2 - 0.5;
    const y0 = Math.floor(sy);
    const fy = sy - y0;
    const ya = clamp(y0, 0, coarse.h - 1);
    const yb = clamp(y0 + 1, 0, coarse.h - 1);

    for (let x = 0; x < fine.w; x++) {
      const i = y * fine.w + x;
      const wt = fine.weight[i];
      if (wt >= 1) continue;

      const sx = (x + 0.5) / 2 - 0.5;
      const x0 = Math.floor(sx);
      const fx = sx - x0;
      const xa = clamp(x0, 0, coarse.w - 1);
      const xb = clamp(x0 + 1, 0, coarse.w - 1);

      const i00 = (ya * coarse.w + xa) * 4;
      const i10 = (ya * coarse.w + xb) * 4;
      const i01 = (yb * coarse.w + xa) * 4;
      const i11 = (yb * coarse.w + xb) * 4;

      for (let c = 0; c < 4; c++) {
        const top = coarse.color[i00 + c] * (1 - fx) + coarse.color[i10 + c] * fx;
        const bottom = coarse.color[i01 + c] * (1 - fx) + coarse.color[i11 + c] * fx;
        const up = top * (1 - fy) + bottom * fy;
        fine.color[i * 4 + c] = fine.color[i * 4 + c] * wt + up * (1 - wt);
      }
    }
  }
};

// 用选区周围的像素逐层向内填充，得到平滑的底色
export const inpaint = (data: RGBAData, w: number, h: number, mask: Uint8Array): void => {
  const n = w * h;
  let known = 0;
  for (let i = 0; i < n; i++) if (!mask[i]) known++;
  if (known === 0) {
    throw new Error('选区覆盖了整个范围，没有可参考的像素');
  }

  const base: PyramidLevel = {
    w,
    h,
    color: new Float32Array(n * 4),
    weight: new Float32Array(n),
  };
  for (let i = 0; i < n; i++) {
    if (mask[i]) continue;
    base.weight[i] = 1;
    base.color[i * 4] = data[i * 4];
    base.color[i * 4 + 1] = data[i * 4 + 1];
    base.color[i * 4 + 2] = data[i * 4 + 2];
    base.color[i * 4 + 3] = data[i * 4 + 3];
  }

  const levels: PyramidLevel[] = [base];
  for (; ;) {
    const last = levels[levels.length - 1];
    if (last.w === 1 && last.h === 1) break;
    levels.push(downsample(last));
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    fillFromCoarse(levels[l], levels[l + 1]);
  }

  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    for (let c = 0; c < 4; c++) data[i * 4 + c] = Math.round(base.color[i * 4 + c]);
  }
};

// 估计周围未选中区域的噪点强度，用来给填充区域补上同样的颗粒感
export const estimateGrain = (data: RGBAData, w: number, h: number, mask: Uint8Array): number => {
  let sumAbs = 0;
  let count = 0;

  for (let y = 1; y < h - 1; y += 2) {
    for (let x = 1; x < w - 1; x += 2) {
      let clean = true;
      let sum = 0;
      for (let dy = -1; dy <= 1 && clean; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const i = (y + dy) * w + (x + dx);
          if (mask[i]) {
            clean = false;
            break;
          }
          sum += 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
        }
      }
      if (!clean) continue;
      const c = (y * w + x) * 4;
      const luma = 0.299 * data[c] + 0.587 * data[c + 1] + 0.114 * data[c + 2];
      sumAbs += Math.abs(luma - sum / 9);
      count++;
    }
  }

  if (count < 50) return 0;
  // 平均绝对偏差换算为标准差，再补偿 3x3 均值带来的方差折损
  const sigma = (1.2533 * (sumAbs / count)) / Math.sqrt(8 / 9);
  return Math.min(sigma, 6);
};

const gaussian = (): number => {
  const u = 1 - Math.random();
  const v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

export const addGrain = (data: RGBAData, mask: Uint8Array, count: number, sigma: number): void => {
  if (sigma <= 0) return;
  for (let i = 0; i < count; i++) {
    if (!mask[i]) continue;
    const noise = gaussian() * sigma;
    data[i * 4] = clamp(Math.round(data[i * 4] + noise), 0, 255);
    data[i * 4 + 1] = clamp(Math.round(data[i * 4 + 1] + noise), 0, 255);
    data[i * 4 + 2] = clamp(Math.round(data[i * 4 + 2] + noise), 0, 255);
  }
};

// ---------------------------------------------------------------- 去马赛克

const axisEnergy = (data: RGBAData, w: number, h: number, horizontal: boolean): Float64Array => {
  const n = horizontal ? w : h;
  const m = horizontal ? h : w;
  const energy = new Float64Array(n);

  for (let k = 1; k < n; k++) {
    let sum = 0;
    for (let t = 0; t < m; t++) {
      const a = horizontal ? (t * w + k) * 4 : (k * w + t) * 4;
      const b = horizontal ? (t * w + k - 1) * 4 : ((k - 1) * w + t) * 4;
      sum += Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]);
    }
    energy[k] = sum / m;
  }

  // 方块边界只占少数位置，中位数就是噪点基线，减掉后边界特征更干净
  const sorted = Array.from(energy.subarray(1)).sort((a, b) => a - b);
  const baseline = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : 0;
  for (let k = 1; k < n; k++) energy[k] = Math.max(0, energy[k] - baseline);
  return energy;
};

interface AxisScore {
  ratio: number; // 边界平均能量 / 整体平均能量
  frac: number; // 边界位置捕获的能量占总能量的比例
  offset: number;
}

// 马赛克的颜色突变只出现在方块边界：边界能量远高于整体平均，且几乎包含全部能量
const scoreAxis = (energy: Float64Array, p: number): AxisScore => {
  const n = energy.length;
  let total = 0;
  for (let k = 1; k < n; k++) total += energy[k];
  const meanAll = total / Math.max(1, n - 1);

  let best: AxisScore = { ratio: 0, frac: 0, offset: 0 };
  for (let o = 0; o < p; o++) {
    let sum = 0;
    let count = 0;
    for (let k = o === 0 ? p : o; k < n; k += p) {
      sum += energy[k];
      count++;
    }
    if (count < 2) continue;
    const ratio = sum / count / (meanAll + 0.5);
    if (ratio > best.ratio) {
      best = { ratio, frac: total > 0 ? sum / total : 0, offset: o };
    }
  }
  return best;
};

// 检测方块大小与网格起点；指定 fixedSize 时只求起点，不做阈值判断
export const detectMosaicGrid = (
  data: RGBAData,
  w: number,
  h: number,
  fixedSize?: number
): MosaicDetection | null => {
  if (w < 6 || h < 6) return null;
  const ex = axisEnergy(data, w, h, true);
  const ey = axisEnergy(data, w, h, false);

  if (fixedSize) {
    const sx = scoreAxis(ex, fixedSize);
    const sy = scoreAxis(ey, fixedSize);
    return {
      size: fixedSize,
      offsetX: sx.offset,
      offsetY: sy.offset,
      score: (sx.ratio + sy.ratio) / 2,
    };
  }

  const maxSize = Math.min(MOSAIC_MAX_SIZE, Math.floor((Math.min(w, h) - 1) / 2));
  let best: MosaicDetection | null = null;
  for (let p = MOSAIC_MIN_SIZE; p <= maxSize; p++) {
    const sx = scoreAxis(ex, p);
    const sy = scoreAxis(ey, p);
    const frac = (sx.frac + sy.frac) / 2;
    const score = (sx.ratio + sy.ratio) / 2;
    // 整数倍只捕获一部分边界、约数得分更低，因此只在“捕获绝大部分能量”的候选里选得分最高的
    if (frac < MOSAIC_MIN_ENERGY_FRACTION || score < MOSAIC_DETECT_THRESHOLD) continue;
    if (!best || score > best.score * 1.05) {
      best = { size: p, offsetX: sx.offset, offsetY: sy.offset, score };
    }
  }
  return best;
};

const catmullRom = (t: number): [number, number, number, number] => {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (-t3 + 2 * t2 - t),
    0.5 * (3 * t3 - 5 * t2 + 2),
    0.5 * (-3 * t3 + 4 * t2 + t),
    0.5 * (t3 - t2),
  ];
};

// 把每个方块当作一个采样点，用双三次插值还原成平滑过渡
export const depixelate = (data: RGBAData, w: number, h: number, mask: Uint8Array, grid: MosaicGrid): void => {
  const bs = grid.size;
  const half = (bs - 1) / 2;
  const iMin = Math.floor((0 - grid.offsetX - half) / bs) - 1;
  const iMax = Math.floor((w - 1 - grid.offsetX - half) / bs) + 2;
  const jMin = Math.floor((0 - grid.offsetY - half) / bs) - 1;
  const jMax = Math.floor((h - 1 - grid.offsetY - half) / bs) + 2;
  const nI = iMax - iMin + 1;
  const nJ = jMax - jMin + 1;

  const colors = new Float32Array(nI * nJ * 4);
  const reach = bs >= 6 ? 1 : 0;
  for (let j = jMin; j <= jMax; j++) {
    const cy = Math.round(grid.offsetY + j * bs + half);
    for (let i = iMin; i <= iMax; i++) {
      const cx = Math.round(grid.offsetX + i * bs + half);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let cnt = 0;
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const px = clamp(cx + dx, 0, w - 1);
          const py = clamp(cy + dy, 0, h - 1);
          const o = (py * w + px) * 4;
          r += data[o];
          g += data[o + 1];
          b += data[o + 2];
          a += data[o + 3];
          cnt++;
        }
      }
      const o = ((j - jMin) * nI + (i - iMin)) * 4;
      colors[o] = r / cnt;
      colors[o + 1] = g / cnt;
      colors[o + 2] = b / cnt;
      colors[o + 3] = a / cnt;
    }
  }

  const alpha = softenMask(mask, w, h, 2);
  const wy = new Array<number>(4);
  for (let y = 0; y < h; y++) {
    const v = (y - grid.offsetY - half) / bs;
    const j0 = Math.floor(v);
    const wys = catmullRom(v - j0);
    for (let k = 0; k < 4; k++) wy[k] = wys[k];

    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const blend = alpha[idx];
      if (blend <= 0.001) continue;

      const u = (x - grid.offsetX - half) / bs;
      const i0 = Math.floor(u);
      const wxs = catmullRom(u - i0);

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let jj = 0; jj < 4; jj++) {
        for (let ii = 0; ii < 4; ii++) {
          const weight = wxs[ii] * wy[jj];
          const o = ((j0 - 1 + jj - jMin) * nI + (i0 - 1 + ii - iMin)) * 4;
          r += colors[o] * weight;
          g += colors[o + 1] * weight;
          b += colors[o + 2] * weight;
          a += colors[o + 3] * weight;
        }
      }

      const o = idx * 4;
      data[o] = clamp(Math.round(data[o] * (1 - blend) + r * blend), 0, 255);
      data[o + 1] = clamp(Math.round(data[o + 1] * (1 - blend) + g * blend), 0, 255);
      data[o + 2] = clamp(Math.round(data[o + 2] * (1 - blend) + b * blend), 0, 255);
      data[o + 3] = clamp(Math.round(data[o + 3] * (1 - blend) + a * blend), 0, 255);
    }
  }
};

// ---------------------------------------------------------------- Canvas 封装

export type RepairMode = 'watermark' | 'mosaic';

export interface ImageSize {
  width: number;
  height: number;
}

export interface RepairParams {
  mode: RepairMode;
  blockSize: number; // 仅去马赛克使用
}

export interface RepairOutput {
  canvas: HTMLCanvasElement;
  info: string;
}

interface SelectionBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number; // 不含右下边界
}

export const getMaskSize = (size: ImageSize): ImageSize => {
  const scale = Math.min(1, MAX_MASK_SIDE / Math.max(size.width, size.height));
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
};

const readSelection = (maskCanvas: HTMLCanvasElement, size: ImageSize) => {
  const ctx = maskCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('当前浏览器不支持 Canvas');

  const mw = maskCanvas.width;
  const mh = maskCanvas.height;
  const pixels = ctx.getImageData(0, 0, mw, mh).data;
  let minX = mw;
  let minY = mh;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      if (pixels[(y * mw + x) * 4 + 3] < MASK_ALPHA_THRESHOLD) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) {
    throw new Error('请先涂抹或框选要处理的区域');
  }

  const sx = size.width / mw;
  const sy = size.height / mh;
  const box: SelectionBox = {
    x0: clamp(Math.floor(minX * sx), 0, size.width - 1),
    y0: clamp(Math.floor(minY * sy), 0, size.height - 1),
    x1: clamp(Math.ceil((maxX + 1) * sx), 1, size.width),
    y1: clamp(Math.ceil((maxY + 1) * sy), 1, size.height),
  };
  return { pixels, mw, mh, box };
};

const grabPixels = (source: CanvasImageSource, x: number, y: number, w: number, h: number): ImageData => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('当前浏览器不支持 Canvas');
  ctx.drawImage(source, x, y, w, h, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
};

// 在选区内自动识别马赛克方块大小
export const detectMosaicInSelection = (
  source: CanvasImageSource,
  size: ImageSize,
  maskCanvas: HTMLCanvasElement
): MosaicDetection | null => {
  const { box } = readSelection(maskCanvas, size);
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  if (w * h > MAX_ROI_PIXELS) {
    throw new Error('选区范围过大，请缩小选区');
  }
  const image = grabPixels(source, box.x0, box.y0, w, h);
  return detectMosaicGrid(image.data, w, h);
};

export const repairWithMask = (
  source: CanvasImageSource,
  size: ImageSize,
  maskCanvas: HTMLCanvasElement,
  params: RepairParams
): RepairOutput => {
  if (size.width * size.height > MAX_REPAIR_PIXELS) {
    throw new Error('图片像素过多，请先在下方缩小尺寸或裁剪后再处理');
  }

  const { pixels, mw, mh, box } = readSelection(maskCanvas, size);
  const selW = box.x1 - box.x0;
  const selH = box.y1 - box.y0;
  const longest = Math.max(selW, selH);
  const margin =
    params.mode === 'watermark'
      ? clamp(Math.round(longest * 0.2), 24, 200)
      : Math.max(32, params.blockSize * 3);

  const rx = Math.max(0, box.x0 - margin);
  const ry = Math.max(0, box.y0 - margin);
  const rw = Math.min(size.width, box.x1 + margin) - rx;
  const rh = Math.min(size.height, box.y1 + margin) - ry;
  if (rw * rh > MAX_ROI_PIXELS) {
    throw new Error('选区范围过大，请缩小选区后分几次处理');
  }

  // 把低分辨率的选区映射回原图坐标
  const mask = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    const my = Math.min(mh - 1, Math.floor(((ry + y + 0.5) * mh) / size.height));
    for (let x = 0; x < rw; x++) {
      const mx = Math.min(mw - 1, Math.floor(((rx + x + 0.5) * mw) / size.width));
      if (pixels[(my * mw + mx) * 4 + 3] >= MASK_ALPHA_THRESHOLD) mask[y * rw + x] = 1;
    }
  }

  const image = grabPixels(source, rx, ry, rw, rh);
  let info = '';

  if (params.mode === 'watermark') {
    const radius = Math.max(2, Math.round(Math.max(size.width, size.height) / 800));
    const filled = dilateMask(mask, rw, rh, radius);
    const sigma = estimateGrain(image.data, rw, rh, filled);
    inpaint(image.data, rw, rh, filled);
    addGrain(image.data, filled, rw * rh, sigma);
    info = '已去除选区内的水印';
  } else {
    const detected = detectMosaicGrid(
      grabPixels(source, box.x0, box.y0, selW, selH).data,
      selW,
      selH,
      params.blockSize
    );
    const phaseX = (box.x0 - rx + (detected ? detected.offsetX : 0)) % params.blockSize;
    const phaseY = (box.y0 - ry + (detected ? detected.offsetY : 0)) % params.blockSize;
    depixelate(image.data, rw, rh, mask, {
      size: params.blockSize,
      offsetX: phaseX,
      offsetY: phaseY,
    });
    info =
      detected && detected.score < MOSAIC_DETECT_THRESHOLD
        ? '已处理，但选区内的方块网格不太规整，可调整块大小后重试'
        : '已把马赛克方块还原为平滑过渡';
  }

  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器不支持 Canvas');
  ctx.drawImage(source, 0, 0);
  ctx.putImageData(image, rx, ry);

  return { canvas, info };
};
