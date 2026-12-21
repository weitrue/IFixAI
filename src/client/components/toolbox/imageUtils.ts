// 图片处理工具：选区计算与 Canvas 导出，均为无副作用的纯逻辑

export type OutputFormat = 'original' | 'image/jpeg' | 'image/png' | 'image/webp';

// 裁剪选区，单位为原图像素
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const MIN_CROP_SIZE = 16;

// 浏览器单个画布的像素上限因设备而异，桌面 Chrome/Edge 约 2.68 亿像素，超过后导出会失败
const MAX_CANVAS_PIXELS = 268_000_000;

export const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

export const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
};

// 在边界内取指定比例的最大居中选区，并留出一圈边距方便拖拽
export const fitRatioRect = (boundW: number, boundH: number, ratio: number, fill = 0.9): CropRect => {
  let w = boundW;
  let h = w / ratio;
  if (h > boundH) {
    h = boundH;
    w = h * ratio;
  }
  w *= fill;
  h *= fill;
  return {
    x: Math.round((boundW - w) / 2),
    y: Math.round((boundH - h) / 2),
    w: Math.round(w),
    h: Math.round(h),
  };
};

export const moveRect = (start: CropRect, dx: number, dy: number, boundW: number, boundH: number): CropRect => ({
  x: Math.round(clamp(start.x + dx, 0, boundW - start.w)),
  y: Math.round(clamp(start.y + dy, 0, boundH - start.h)),
  w: start.w,
  h: start.h,
});

// 拖动手柄调整选区；ratio 不为空时锁定宽高比，此时只支持四个角
export const resizeRect = (
  start: CropRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  ratio: number | null,
  boundW: number,
  boundH: number
): CropRect => {
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');

  if (ratio && handle.length === 2) {
    const anchorX = west ? start.x + start.w : start.x;
    const anchorY = north ? start.y + start.h : start.y;
    const movedX = west ? start.x + dx : start.x + start.w + dx;
    const movedY = north ? start.y + dy : start.y + start.h + dy;

    let w = west ? anchorX - movedX : movedX - anchorX;
    const h = north ? anchorY - movedY : movedY - anchorY;
    w = Math.max(w, h * ratio);

    const availW = west ? anchorX : boundW - anchorX;
    const availH = north ? anchorY : boundH - anchorY;
    w = Math.min(w, availW, availH * ratio);
    w = Math.max(w, MIN_CROP_SIZE, MIN_CROP_SIZE * ratio);
    w = Math.min(w, availW, availH * ratio);

    const nextH = w / ratio;
    return {
      x: Math.round(west ? anchorX - w : anchorX),
      y: Math.round(north ? anchorY - nextH : anchorY),
      w: Math.round(w),
      h: Math.round(nextH),
    };
  }

  let x1 = start.x;
  let y1 = start.y;
  let x2 = start.x + start.w;
  let y2 = start.y + start.h;

  if (west) x1 = clamp(start.x + dx, 0, x2 - MIN_CROP_SIZE);
  if (east) x2 = clamp(x2 + dx, x1 + MIN_CROP_SIZE, boundW);
  if (north) y1 = clamp(start.y + dy, 0, y2 - MIN_CROP_SIZE);
  if (south) y2 = clamp(y2 + dy, y1 + MIN_CROP_SIZE, boundH);

  return {
    x: Math.round(x1),
    y: Math.round(y1),
    w: Math.round(x2 - x1),
    h: Math.round(y2 - y1),
  };
};

// 选择“保持原格式”时，只有 JPEG/PNG/WebP 能原样导出，其余（GIF、BMP 等）转为 PNG
export const resolveMime = (sourceType: string, format: OutputFormat): string => {
  if (format !== 'original') return format;
  if (sourceType === 'image/jpeg' || sourceType === 'image/png' || sourceType === 'image/webp') {
    return sourceType;
  }
  return 'image/png';
};

export const mimeToExt = (mime: string): string => {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  return 'png';
};

const MIME_LABEL: Record<string, string> = {
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
};

export interface ProcessOptions {
  crop: CropRect | null;
  maxSide: number; // 最长边上限，0 表示不缩放，且不会放大
  mime: string;
  quality: number; // 0-1，仅对 JPEG/WebP 有效
}

export interface ProcessResult {
  blob: Blob;
  width: number;
  height: number;
}

interface RenderedCanvas {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

// 按裁剪、缩放要求把图片画到画布上，尚未编码
const renderCanvas = (
  img: CanvasImageSource,
  size: { width: number; height: number },
  options: Pick<ProcessOptions, 'crop' | 'maxSide' | 'mime'>
): RenderedCanvas => {
  const sx = options.crop ? options.crop.x : 0;
  const sy = options.crop ? options.crop.y : 0;
  const sw = options.crop ? options.crop.w : size.width;
  const sh = options.crop ? options.crop.h : size.height;

  if (sw <= 0 || sh <= 0) {
    throw new Error('裁剪区域无效');
  }

  const scale = options.maxSide > 0 ? Math.min(1, options.maxSide / Math.max(sw, sh)) : 1;
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));

  if (width * height > MAX_CANVAS_PIXELS) {
    throw new Error('输出图片的像素数超过浏览器上限，请在“尺寸与格式”里选择更小的尺寸，或开启裁剪');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('当前浏览器不支持 Canvas');
  }

  // JPEG 不支持透明，先铺白底，避免透明区域变黑
  if (options.mime === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);

  return { canvas, width, height };
};

const encodeCanvas = async (canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> => {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, mime, quality);
  });
  if (!blob) {
    throw new Error('图片导出失败，图片尺寸可能超出浏览器限制');
  }
  if (blob.type !== mime) {
    throw new Error(`当前浏览器不支持导出 ${MIME_LABEL[mime] || mime} 格式`);
  }
  return blob;
};

export const processImage = async (
  img: CanvasImageSource,
  size: { width: number; height: number },
  options: ProcessOptions
): Promise<ProcessResult> => {
  const rendered = renderCanvas(img, size, options);
  const blob = await encodeCanvas(rendered.canvas, options.mime, options.quality);
  return { blob, width: rendered.width, height: rendered.height };
};

export interface TargetResult extends ProcessResult {
  quality: number; // 最终选用的质量（10 到 100）
  reached: boolean; // 是否达到了目标体积
}

const MIN_TARGET_QUALITY = 10;

// 在 10% 到 100% 之间二分查找“不超过目标体积的最高质量”
export const processToTarget = async (
  img: CanvasImageSource,
  size: { width: number; height: number },
  options: Omit<ProcessOptions, 'quality'>,
  targetBytes: number,
  isCancelled: () => boolean = () => false
): Promise<TargetResult> => {
  const rendered = renderCanvas(img, size, options);
  const { width, height } = rendered;
  const encode = async (quality: number): Promise<Blob> => {
    if (isCancelled()) throw new Error('cancelled');
    return encodeCanvas(rendered.canvas, options.mime, quality / 100);
  };

  const best = await encode(100);
  if (best.size <= targetBytes) {
    return { blob: best, width, height, quality: 100, reached: true };
  }

  const lowest = await encode(MIN_TARGET_QUALITY);
  if (lowest.size > targetBytes) {
    return { blob: lowest, width, height, quality: MIN_TARGET_QUALITY, reached: false };
  }

  let low = MIN_TARGET_QUALITY;
  let high = 100;
  let chosen = lowest;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    const blob = await encode(mid);
    if (blob.size <= targetBytes) {
      low = mid;
      chosen = blob;
    } else {
      high = mid;
    }
  }
  return { blob: chosen, width, height, quality: low, reached: true };
};
// 触发浏览器下载一个 Blob
export const downloadBlob = (blob: Blob, name: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
};
