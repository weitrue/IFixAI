// 多图拼接：版式计算与绘制。布局为纯函数，便于单独验证

export type LayoutKey = 'grid9' | 'grid4' | 'grid6' | 'hstrip' | 'vstrip' | 'custom';
export type FitMode = 'cover' | 'contain';

export interface CollageConfig {
  layout: LayoutKey;
  cols: number; // 仅自定义版式使用
  rows: number;
  ratio: number; // 宫格单元格的宽高比
  fit: FitMode;
  gap: number; // 间距、边距、圆角均以 1080 宽度为基准，按实际宽度等比缩放
  padding: number;
  radius: number;
}

export interface CellRect {
  x: number;
  y: number;
  w: number;
  h: number;
  index: number; // 对应第几张图片
}

export interface CollageLayout {
  width: number;
  height: number;
  cells: CellRect[];
  radius: number;
}

// 取景：fx、fy 为取景窗口在可移动范围内的位置（0 到 1，0.5 居中），zoom 为额外放大倍数
export interface CellView {
  fx: number;
  fy: number;
  zoom: number;
}

export const DEFAULT_VIEW: CellView = { fx: 0.5, fy: 0.5, zoom: 1 };
export const MAX_ZOOM = 4;

export interface CollageImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  view?: CellView;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

// 铺满单元格（cover）时，原图中被取到的区域
export const coverRect = (
  cw: number,
  ch: number,
  iw: number,
  ih: number,
  view: CellView = DEFAULT_VIEW
): { sx: number; sy: number; sw: number; sh: number; scale: number } => {
  const scale = Math.max(cw / iw, ch / ih) * Math.max(1, view.zoom);
  const sw = cw / scale;
  const sh = ch / scale;
  return {
    sx: (iw - sw) * clamp01(view.fx),
    sy: (ih - sh) * clamp01(view.fy),
    sw,
    sh,
    scale,
  };
};

// 把“图片在单元格里被拖动了 dx、dy 像素”换算成新的取景位置
export const panView = (
  view: CellView,
  dx: number,
  dy: number,
  cw: number,
  ch: number,
  iw: number,
  ih: number
): CellView => {
  const { sw, sh, scale } = coverRect(cw, ch, iw, ih, view);
  const rangeX = iw - sw;
  const rangeY = ih - sh;
  return {
    ...view,
    fx: rangeX > 1e-6 ? clamp01(view.fx - dx / scale / rangeX) : view.fx,
    fy: rangeY > 1e-6 ? clamp01(view.fy - dy / scale / rangeY) : view.fy,
  };
};

export const zoomView = (view: CellView, zoom: number): CellView => ({
  ...view,
  zoom: Math.min(MAX_ZOOM, Math.max(1, zoom)),
});

// 点 (x, y) 落在第几个单元格里，没有则返回 -1
export const cellAt = (layout: CollageLayout, x: number, y: number): number => {
  const hit = layout.cells.find((cell) => x >= cell.x && x <= cell.x + cell.w && y >= cell.y && y <= cell.y + cell.h);
  return hit ? hit.index : -1;
};

export const REFERENCE_WIDTH = 1080;
export const MAX_SIDE = 16384;
export const MAX_PIXELS = 100_000_000;

export const GRID_PRESETS: Record<string, { cols: number; rows: number }> = {
  grid9: { cols: 3, rows: 3 },
  grid4: { cols: 2, rows: 2 },
  grid6: { cols: 3, rows: 2 },
};

export const isStrip = (layout: LayoutKey): boolean => layout === 'hstrip' || layout === 'vstrip';

// 宫格的行列数；拼接版式没有固定行列
export const gridSize = (config: CollageConfig): { cols: number; rows: number } => {
  const preset = GRID_PRESETS[config.layout];
  if (preset) return preset;
  return {
    cols: Math.max(1, Math.round(config.cols)),
    rows: Math.max(1, Math.round(config.rows)),
  };
};

// 当前版式能放几张图；拼接版式按图片数量决定
export const slotCount = (config: CollageConfig, imageCount: number): number => {
  if (isStrip(config.layout)) return Math.max(1, imageCount);
  const { cols, rows } = gridSize(config);
  return cols * rows;
};

export const computeLayout = (config: CollageConfig, aspects: number[], width: number): CollageLayout => {
  const scale = width / REFERENCE_WIDTH;
  const gap = config.gap * scale;
  const pad = config.padding * scale;
  const radius = config.radius * scale;
  const cells: CellRect[] = [];

  if (config.layout === 'hstrip') {
    const list = aspects.length > 0 ? aspects : [1];
    const sum = list.reduce((acc, item) => acc + item, 0);
    const h0 = Math.max(1, (width - 2 * pad - (list.length - 1) * gap) / sum);
    let x = pad;
    list.forEach((aspect, index) => {
      const w = h0 * aspect;
      cells.push({ x, y: pad, w, h: h0, index });
      x += w + gap;
    });
    return { width: Math.round(width), height: Math.round(2 * pad + h0), cells, radius };
  }

  if (config.layout === 'vstrip') {
    const list = aspects.length > 0 ? aspects : [1];
    const w0 = Math.max(1, width - 2 * pad);
    let y = pad;
    list.forEach((aspect, index) => {
      const h = w0 / aspect;
      cells.push({ x: pad, y, w: w0, h, index });
      y += h + gap;
    });
    return { width: Math.round(width), height: Math.round(y - gap + pad), cells, radius };
  }

  const { cols, rows } = gridSize(config);
  const cellW = Math.max(1, (width - 2 * pad - (cols - 1) * gap) / cols);
  const cellH = cellW / config.ratio;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({
        x: pad + c * (cellW + gap),
        y: pad + r * (cellH + gap),
        w: cellW,
        h: cellH,
        index: r * cols + c,
      });
    }
  }
  return {
    width: Math.round(width),
    height: Math.round(2 * pad + rows * cellH + (rows - 1) * gap),
    cells,
    radius,
  };
};

export interface ExportPlan {
  layout: CollageLayout;
  scaledDown: boolean; // 超出浏览器画布上限时自动缩小
}

// 导出前检查尺寸，超限时按比例缩小宽度重算
export const planExport = (config: CollageConfig, aspects: number[], width: number): ExportPlan => {
  let layout = computeLayout(config, aspects, width);
  let scaledDown = false;

  for (let i = 0; i < 4; i++) {
    const sideFactor = MAX_SIDE / Math.max(layout.width, layout.height);
    const pixelFactor = Math.sqrt(MAX_PIXELS / (layout.width * layout.height));
    const factor = Math.min(sideFactor, pixelFactor);
    if (factor >= 1) break;
    scaledDown = true;
    layout = computeLayout(config, aspects, Math.max(64, Math.floor(layout.width * factor * 0.99)));
  }
  return { layout, scaledDown };
};

const roundedRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void => {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (radius <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
};

export interface DrawOptions {
  background: string | null; // null 表示透明
  fit: FitMode;
  placeholders: boolean; // 预览时给空位画占位框，导出时不画
  highlightIndex?: number | null; // 预览时高亮当前选中的单元格
}

export const drawCollage = (
  ctx: CanvasRenderingContext2D,
  layout: CollageLayout,
  images: (CollageImage | null | undefined)[],
  options: DrawOptions
): void => {
  ctx.clearRect(0, 0, layout.width, layout.height);
  if (options.background) {
    ctx.fillStyle = options.background;
    ctx.fillRect(0, 0, layout.width, layout.height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (const cell of layout.cells) {
    const image = images[cell.index];

    if (!image) {
      if (!options.placeholders) continue;
      ctx.save();
      roundedRect(ctx, cell.x, cell.y, cell.w, cell.h, layout.radius);
      ctx.fillStyle = 'rgba(99, 102, 241, 0.08)';
      ctx.fill();
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = Math.max(1, layout.width / 700);
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.35)';
      ctx.stroke();
      const size = Math.min(cell.w, cell.h) * 0.16;
      const cx = cell.x + cell.w / 2;
      const cy = cell.y + cell.h / 2;
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(2, size / 4);
      ctx.beginPath();
      ctx.moveTo(cx - size / 2, cy);
      ctx.lineTo(cx + size / 2, cy);
      ctx.moveTo(cx, cy - size / 2);
      ctx.lineTo(cx, cy + size / 2);
      ctx.stroke();
      ctx.restore();
      continue;
    }

    ctx.save();
    roundedRect(ctx, cell.x, cell.y, cell.w, cell.h, layout.radius);
    ctx.clip();

    if (options.fit === 'contain') {
      const scale = Math.min(cell.w / image.width, cell.h / image.height);
      const dw = image.width * scale;
      const dh = image.height * scale;
      ctx.drawImage(image.source, cell.x + (cell.w - dw) / 2, cell.y + (cell.h - dh) / 2, dw, dh);
    } else {
      const r = coverRect(cell.w, cell.h, image.width, image.height, image.view);
      ctx.drawImage(image.source, r.sx, r.sy, r.sw, r.sh, cell.x, cell.y, cell.w, cell.h);
    }
    ctx.restore();
  }

  if (options.highlightIndex !== null && options.highlightIndex !== undefined) {
    const cell = layout.cells.find((item) => item.index === options.highlightIndex);
    if (cell) {
      const line = Math.max(2, layout.width / 320);
      ctx.save();
      roundedRect(ctx, cell.x, cell.y, cell.w, cell.h, layout.radius);
      ctx.lineWidth = line * 2.2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.lineWidth = line;
      ctx.strokeStyle = '#6366f1';
      ctx.stroke();
      ctx.restore();
    }
  }
};
