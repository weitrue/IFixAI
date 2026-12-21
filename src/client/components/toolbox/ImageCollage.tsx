import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ImageDropzone from './ImageDropzone';
import RangeField from './RangeField';
import SegmentedControl, { SegmentedOption } from './SegmentedControl';
import ColorSwatches from './ColorSwatches';
import { GlyphIcon, GlyphRect, gridGlyph } from './glyphs';
import { loadImageFile } from './loadImage';
import {
  CellView,
  CollageConfig,
  CollageImage,
  CollageLayout,
  DEFAULT_VIEW,
  FitMode,
  LayoutKey,
  MAX_ZOOM,
  cellAt,
  drawCollage,
  gridSize,
  isStrip,
  panView,
  planExport,
  slotCount,
  zoomView,
} from './collage';
import { downloadBlob, formatBytes } from './imageUtils';
import '../../styles/components/ImageCollage.css';

const MAX_IMAGES = 30;
const MAX_FILE_MB = 200;
const MAX_FILE_SIZE = MAX_FILE_MB * 1024 * 1024;
const PREVIEW_WIDTH = 720;
const PREVIEW_SOURCE_MAX = 720;
const DRAG_MIME = 'application/x-collage-index';

interface CollageItem {
  id: string;
  file: File;
  url: string;
  full: CollageImage; // 导出时使用原图
  preview: CollageImage; // 预览时使用缩小后的副本，拖动滑块更流畅
  view: CellView; // 这张图在单元格里的取景（平移和缩放）
}

interface Notice {
  type: 'error' | 'info';
  text: string;
}

const LAYOUTS: { key: LayoutKey; label: string; glyph: GlyphRect[] }[] = [
  { key: 'grid9', label: '九宫格', glyph: gridGlyph(3, 3) },
  { key: 'grid4', label: '四宫格', glyph: gridGlyph(2, 2) },
  { key: 'grid6', label: '六宫格', glyph: gridGlyph(3, 2) },
  {
    key: 'hstrip',
    label: '横向拼接',
    glyph: [
      { x: 2, y: 9, w: 10, h: 22 },
      { x: 14.5, y: 9, w: 15, h: 22 },
      { x: 32, y: 9, w: 6, h: 22 },
    ],
  },
  {
    key: 'vstrip',
    label: '纵向长图',
    glyph: [
      { x: 9, y: 2, w: 22, h: 10 },
      { x: 9, y: 14.5, w: 22, h: 15 },
      { x: 9, y: 32, w: 22, h: 6 },
    ],
  },
  {
    key: 'custom',
    label: '自定义',
    glyph: gridGlyph(2, 2).map((rect, index) => (index === 3 ? { ...rect, ghost: true } : rect)),
  },
];

const LAYOUT_SLUG: Record<LayoutKey, string> = {
  grid9: 'grid-3x3',
  grid4: 'grid-2x2',
  grid6: 'grid-3x2',
  hstrip: 'horizontal',
  vstrip: 'vertical',
  custom: 'custom',
};

const RATIO_OPTIONS: { value: string; label: string; ratio: number }[] = [
  { value: '1:1', label: '1:1', ratio: 1 },
  { value: '4:3', label: '4:3', ratio: 4 / 3 },
  { value: '3:4', label: '3:4', ratio: 3 / 4 },
  { value: '16:9', label: '16:9', ratio: 16 / 9 },
];

const FIT_OPTIONS: SegmentedOption<FitMode>[] = [
  { value: 'cover', label: '裁剪铺满' },
  { value: 'contain', label: '完整显示' },
];

const WIDTH_OPTIONS: SegmentedOption<string>[] = [
  { value: '1080', label: '1080' },
  { value: '1440', label: '1440' },
  { value: '2160', label: '2160' },
];

type ExportMime = 'image/png' | 'image/jpeg' | 'image/webp';

const FORMAT_OPTIONS: SegmentedOption<ExportMime>[] = [
  { value: 'image/png', label: 'PNG' },
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/webp', label: 'WebP' },
];

interface StylePreset {
  key: string;
  label: string;
  gap: number;
  padding: number;
  radius: number;
  background: string;
}

const STYLE_PRESETS: StylePreset[] = [
  { key: 'clean', label: '简约', gap: 12, padding: 12, radius: 8, background: '#ffffff' },
  { key: 'seamless', label: '无缝', gap: 0, padding: 0, radius: 0, background: '#ffffff' },
  { key: 'soft', label: '圆润', gap: 16, padding: 32, radius: 36, background: '#f3f4f6' },
  { key: 'dark', label: '暗黑', gap: 8, padding: 8, radius: 12, background: '#111827' },
  { key: 'frame', label: '画框', gap: 20, padding: 48, radius: 0, background: '#e0e7ff' },
];

// 风格预设的缩略图：用 2x2 的小方格夸张地表现间距、边距和圆角
const PresetGlyph: React.FC<{ preset: StylePreset }> = ({ preset }) => {
  const size = 44;
  const pad = (preset.padding / 80) * 8;
  const gap = (preset.gap / 60) * 5;
  const cell = (size - 2 * pad - gap) / 2;
  const radius = Math.min(cell / 2, (preset.radius / 80) * 9);
  const light = preset.background === '#111827';
  const cells = [0, 1, 2, 3].map((i) => ({
    x: pad + (i % 2) * (cell + gap),
    y: pad + Math.floor(i / 2) * (cell + gap),
  }));
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width="44" height="44" aria-hidden="true" className="preset-glyph">
      <rect x="0.5" y="0.5" width={size - 1} height={size - 1} rx="7" fill={preset.background} stroke="rgba(15,23,42,0.12)" />
      {cells.map((c, i) => (
        <rect key={i} x={c.x} y={c.y} width={cell} height={cell} rx={radius} fill={light ? '#818cf8' : '#a5b4fc'} />
      ))}
    </svg>
  );
};

const toMessage = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error));

const loadItem = async (file: File, id: string): Promise<CollageItem> => {
  const loaded = await loadImageFile(file, PREVIEW_SOURCE_MAX);
  return { id, file, url: loaded.url, full: loaded.full, preview: loaded.preview, view: DEFAULT_VIEW };
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="cf">
    <span className="cf-label">{label}</span>
    {children}
  </div>
);

const ImageCollage: React.FC = () => {
  const [items, setItems] = useState<CollageItem[]>([]);
  const [loadingCount, setLoadingCount] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [layout, setLayout] = useState<LayoutKey>('grid9');
  const [cols, setCols] = useState(3);
  const [rows, setRows] = useState(3);
  const [ratioKey, setRatioKey] = useState('1:1');
  const [fit, setFit] = useState<FitMode>('cover');
  const [gap, setGap] = useState(12);
  const [padding, setPadding] = useState(12);
  const [radius, setRadius] = useState(8);
  const [background, setBackground] = useState('#ffffff');

  const [canvasWidth, setCanvasWidth] = useState('1080');
  const [mime, setMime] = useState<ExportMime>('image/png');
  const [quality, setQuality] = useState(90);
  const [exporting, setExporting] = useState(false);

  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [activeCell, setActiveCell] = useState<number | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const previewLayoutRef = useRef<CollageLayout | null>(null);
  const frameDragRef = useRef<{ index: number; x: number; y: number } | null>(null);
  const itemsRef = useRef<CollageItem[]>([]);
  const idRef = useRef(0);
  const loadingRef = useRef(false);

  const ratio = RATIO_OPTIONS.find((item) => item.value === ratioKey)?.ratio ?? 1;
  const config: CollageConfig = useMemo(
    () => ({ layout, cols, rows, ratio, fit, gap, padding, radius }),
    [layout, cols, rows, ratio, fit, gap, padding, radius]
  );
  const aspects = useMemo(() => items.map((item) => item.full.width / item.full.height), [items]);
  const slots = slotCount(config, items.length);
  const strip = isStrip(layout);
  const canTransparent = mime !== 'image/jpeg';
  const exportBackground = background === 'transparent' ? (canTransparent ? null : '#ffffff') : background;
  // 只有宫格 + 裁剪铺满时，图片才有可以调整的取景范围
  const canFrame = !strip && fit === 'cover';
  const frameIndex = canFrame && activeCell !== null && activeCell < items.length && activeCell < slots ? activeCell : null;
  const frameItem = frameIndex !== null ? items[frameIndex] : null;

  const exportPlan = useMemo(
    () => (items.length > 0 ? planExport(config, aspects, Number(canvasWidth)) : null),
    [items.length, config, aspects, canvasWidth]
  );

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // 卸载时释放所有缩略图地址
  useEffect(
    () => () => {
      itemsRef.current.forEach((item) => URL.revokeObjectURL(item.url));
    },
    []
  );

  // 预览：用缩小后的图片绘制，设置变化时在下一帧重绘
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || items.length === 0) return;

    const frame = window.requestAnimationFrame(() => {
      const plan = planExport(config, aspects, PREVIEW_WIDTH).layout;
      previewLayoutRef.current = plan;
      canvas.width = plan.width;
      canvas.height = plan.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      drawCollage(
        ctx,
        plan,
        items.map((item) => ({ ...item.preview, view: item.view })),
        {
          background: background === 'transparent' ? null : background,
          fit,
          placeholders: true,
          highlightIndex: frameIndex,
        }
      );
    });
    return () => window.cancelAnimationFrame(frame);
  }, [items, config, aspects, background, fit, frameIndex]);

  const updateView = useCallback((index: number, update: (view: CellView) => CellView) => {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, view: update(item.view) } : item)));
  }, []);

  // 把指针位置换算成预览画布内的坐标
  const toCanvasPoint = (e: { clientX: number; clientY: number }, canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    const ratio = rect.width > 0 ? canvas.width / rect.width : 1;
    return { x: (e.clientX - rect.left) * ratio, y: (e.clientY - rect.top) * ratio };
  };

  const handleStageDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const layout = previewLayoutRef.current;
    if (!layout || !canFrame) return;
    const point = toCanvasPoint(e, e.currentTarget);
    const index = cellAt(layout, point.x, point.y);
    if (index < 0 || index >= itemsRef.current.length) {
      setActiveCell(null);
      return;
    }
    setActiveCell(index);
    e.currentTarget.setPointerCapture(e.pointerId);
    frameDragRef.current = { index, x: point.x, y: point.y };
    e.currentTarget.style.cursor = 'grabbing';
  };

  const handleStageMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const layout = previewLayoutRef.current;
    if (!layout || !canFrame) return;
    const point = toCanvasPoint(e, e.currentTarget);
    const drag = frameDragRef.current;

    if (!drag) {
      const hover = cellAt(layout, point.x, point.y);
      e.currentTarget.style.cursor = hover >= 0 && hover < itemsRef.current.length ? 'grab' : 'default';
      return;
    }

    const cell = layout.cells.find((item) => item.index === drag.index);
    const target = itemsRef.current[drag.index];
    if (!cell || !target) return;
    const dx = point.x - drag.x;
    const dy = point.y - drag.y;
    frameDragRef.current = { index: drag.index, x: point.x, y: point.y };
    updateView(drag.index, (view) =>
      panView(view, dx, dy, cell.w, cell.h, target.preview.width, target.preview.height)
    );
  };

  const handleStageUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    frameDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    e.currentTarget.style.cursor = canFrame ? 'grab' : 'default';
  };

  // 滚轮缩放：只在已选中的单元格上生效，避免滚动页面时被误拦截
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !canFrame) return;

    const onWheel = (e: WheelEvent) => {
      const layout = previewLayoutRef.current;
      if (!layout) return;
      const point = toCanvasPoint(e, canvas);
      const index = cellAt(layout, point.x, point.y);
      if (index < 0 || index !== activeCell || index >= itemsRef.current.length) return;
      e.preventDefault();
      updateView(index, (view) => zoomView(view, view.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [canFrame, activeCell, items.length, updateView]);

  const applyPreset = (preset: StylePreset) => {
    setGap(preset.gap);
    setPadding(preset.padding);
    setRadius(preset.radius);
    setBackground(preset.background);
  };

  const addFiles = useCallback(async (files: File[]) => {
    if (loadingRef.current || files.length === 0) return;

    const usable = files.filter((file) => file.type.startsWith('image/') && file.type !== 'image/svg+xml');
    const tooBig = usable.filter((file) => file.size > MAX_FILE_SIZE).length;
    const sized = usable.filter((file) => file.size <= MAX_FILE_SIZE);
    const room = Math.max(0, MAX_IMAGES - itemsRef.current.length);
    const accepted = sized.slice(0, room);
    const problems: string[] = [];

    if (files.length - usable.length > 0) problems.push(`${files.length - usable.length} 个文件不是位图，已跳过`);
    if (tooBig > 0) problems.push(`${tooBig} 张超过 ${MAX_FILE_MB} MB，已跳过`);
    if (sized.length > accepted.length) problems.push(`最多添加 ${MAX_IMAGES} 张，多出的 ${sized.length - accepted.length} 张已忽略`);

    loadingRef.current = true;
    setLoadingCount(accepted.length);
    let done = 0;
    for (const file of accepted) {
      try {
        idRef.current += 1;
        const item = await loadItem(file, `img-${idRef.current}`);
        setItems((prev) => [...prev, item]);
      } catch (error) {
        problems.push(toMessage(error));
      }
      done += 1;
      setLoadingCount(accepted.length - done);
    }
    loadingRef.current = false;
    setNotice(problems.length > 0 ? { type: 'error', text: problems.join('；') } : null);
  }, []);

  const moveItem = (from: number, to: number) => {
    if (from === to || to < 0 || to >= itemsRef.current.length) return;
    setItems((prev) => {
      const next = prev.slice();
      const [picked] = next.splice(from, 1);
      next.splice(to, 0, picked);
      return next;
    });
  };

  const removeItem = (index: number) => {
    const target = itemsRef.current[index];
    if (target) URL.revokeObjectURL(target.url);
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const clearAll = () => {
    itemsRef.current.forEach((item) => URL.revokeObjectURL(item.url));
    setItems([]);
    setNotice(null);
  };

  const pickFiles = () => inputRef.current?.click();

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

  const handleCardDragOver = (e: React.DragEvent) => {
    if (hasFiles(e)) e.preventDefault();
  };

  const handleCardDrop = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    void addFiles(Array.from(e.dataTransfer.files));
  };

  const handleDownload = async () => {
    if (!exportPlan || exporting) return;
    setExporting(true);
    setNotice(null);

    try {
      const plan = exportPlan.layout;
      const canvas = document.createElement('canvas');
      canvas.width = plan.width;
      canvas.height = plan.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('当前浏览器不支持 Canvas');

      drawCollage(
        ctx,
        plan,
        items.map((item) => ({ ...item.full, view: item.view })),
        { background: exportBackground, fit, placeholders: false }
      );

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality / 100));
      if (!blob) throw new Error('导出失败，图片尺寸可能超出浏览器限制');
      if (blob.type !== mime) throw new Error('当前浏览器不支持导出该格式，请换成 PNG 或 JPEG');

      const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
      downloadBlob(blob, `collage-${LAYOUT_SLUG[layout]}.${ext}`);

      setNotice({
        type: 'info',
        text: `已导出 ${plan.width} × ${plan.height} · ${formatBytes(blob.size)}${exportPlan.scaledDown ? '（超出浏览器上限，已自动缩小）' : ''}`,
      });
    } catch (error) {
      setNotice({ type: 'error', text: toMessage(error) });
    } finally {
      setExporting(false);
    }
  };

  let slotHint = '';
  if (strip) {
    slotHint = '按顺序依次排列，全部图片都会用到。';
  } else if (items.length < slots) {
    slotHint = `还差 ${slots - items.length} 张可以填满，空位会留作占位框。`;
  } else if (items.length > slots) {
    slotHint = `多出的 ${items.length - slots} 张不会使用，可换更大的版式或删掉它们。`;
  } else {
    slotHint = '图片数量刚好填满版式。';
  }

  const { cols: gridCols, rows: gridRows } = gridSize(config);

  return (
    <div className="collage">
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
        style={{ display: 'none' }}
        onChange={(e) => {
          void addFiles(Array.from(e.target.files || []));
          e.target.value = '';
        }}
      />

      {items.length === 0 ? (
        <ImageDropzone
          multiple
          loading={loadingCount > 0}
          hasError={notice?.type === 'error'}
          maxMb={MAX_FILE_MB}
          onPick={pickFiles}
          onFiles={(files) => void addFiles(files)}
        />
      ) : (
        <div className="collage-layout">
          <div className="collage-main">
            <div className="image-card" onDragOver={handleCardDragOver} onDrop={handleCardDrop}>
              <div className="image-card-header">
                <h3 className="image-card-title">
                  素材
                  <span className="repair-count">
                    {items.length} / {MAX_IMAGES}
                  </span>
                </h3>
                <button type="button" className="ghost-btn" onClick={clearAll}>
                  清空
                </button>
              </div>

              <div className="thumb-grid">
                {items.map((item, index) => (
                  <div
                    key={item.id}
                    className={[
                      'thumb',
                      index >= slots ? 'unused' : '',
                      dragIndex === index ? 'dragging' : '',
                      overIndex === index && dragIndex !== null && dragIndex !== index ? 'over' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_MIME, String(index));
                      e.dataTransfer.effectAllowed = 'move';
                      setDragIndex(index);
                    }}
                    onDragOver={(e) => {
                      if (!Array.from(e.dataTransfer.types).includes(DRAG_MIME)) return;
                      e.preventDefault();
                      setOverIndex(index);
                    }}
                    onDrop={(e) => {
                      const raw = e.dataTransfer.getData(DRAG_MIME);
                      if (raw === '') return;
                      e.preventDefault();
                      e.stopPropagation();
                      moveItem(Number(raw), index);
                      setDragIndex(null);
                      setOverIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setOverIndex(null);
                    }}
                  >
                    <img src={item.url} alt={item.file.name} draggable={false} />
                    <span className="thumb-index">{index + 1}</span>
                    {index >= slots && <span className="thumb-unused">未使用</span>}
                    <button type="button" className="thumb-remove" aria-label={`移除第 ${index + 1} 张`} onClick={() => removeItem(index)}>
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true">
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                    <div className="thumb-move">
                      <button type="button" aria-label="前移" disabled={index === 0} onClick={() => moveItem(index, index - 1)}>
                        ‹
                      </button>
                      <button type="button" aria-label="后移" disabled={index === items.length - 1} onClick={() => moveItem(index, index + 1)}>
                        ›
                      </button>
                    </div>
                  </div>
                ))}

                <button type="button" className="thumb-add" onClick={pickFiles} disabled={items.length >= MAX_IMAGES || loadingCount > 0}>
                  {loadingCount > 0 ? (
                    <span className="dz-spinner thumb-spinner" aria-hidden="true" />
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  )}
                  <span>{loadingCount > 0 ? `读取中 ${loadingCount}` : '添加'}</span>
                </button>
              </div>

              <div className="image-card-tip">
                {slotHint}拖动缩略图可调整顺序。
              </div>
            </div>

            <div className="image-card collage-preview-card">
              <div className="image-card-header">
                <h3 className="image-card-title">预览</h3>
                {exportPlan && (
                  <span className="preview-dims">
                    {exportPlan.layout.width} × {exportPlan.layout.height}
                  </span>
                )}
              </div>
              <div className="collage-stage">
                <canvas
                  ref={previewRef}
                  className={`collage-canvas ${canFrame ? 'frameable' : ''} ${frameIndex !== null ? 'framing' : ''}`}
                  onPointerDown={handleStageDown}
                  onPointerMove={handleStageMove}
                  onPointerUp={handleStageUp}
                  onPointerCancel={handleStageUp}
                />
              </div>

              {canFrame && (
                <div className="frame-panel">
                  {frameItem && frameIndex !== null ? (
                    <>
                      <div className="frame-head">
                        <span className="frame-title">第 {frameIndex + 1} 张 · 取景</span>
                        <button type="button" className="ghost-btn" onClick={() => updateView(frameIndex, () => DEFAULT_VIEW)}>
                          重置
                        </button>
                      </div>
                      <RangeField
                        label="缩放"
                        value={Math.round(frameItem.view.zoom * 100)}
                        min={100}
                        max={MAX_ZOOM * 100}
                        step={5}
                        unit="%"
                        onChange={(value) => updateView(frameIndex, (view) => zoomView(view, value / 100))}
                      />
                    </>
                  ) : (
                    <div className="frame-hint">点击预览里的图片选中，拖动可调整取景，滚轮可缩放</div>
                  )}
                </div>
              )}
              <button type="button" className="btn-green collage-download" onClick={handleDownload} disabled={exporting}>
                {exporting ? '正在合成…' : '下载拼图'}
              </button>
              {notice && <div className={notice.type === 'error' ? 'error-message' : 'repair-info'}>{notice.text}</div>}
            </div>
          </div>

          <div className="collage-side">
            <div className="image-card">
              <div className="image-card-header">
                <h3 className="image-card-title">版式</h3>
              </div>
              <div className="layout-tiles" role="radiogroup" aria-label="拼图版式">
                {LAYOUTS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="radio"
                    aria-checked={layout === item.key}
                    className={`layout-tile ${layout === item.key ? 'active' : ''}`}
                    onClick={() => setLayout(item.key)}
                  >
                    <GlyphIcon glyph={item.glyph} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
              {layout === 'custom' && (
                <div className="collage-custom">
                  <RangeField label="列数" value={cols} min={1} max={6} unit=" 列" onChange={setCols} />
                  <RangeField label="行数" value={rows} min={1} max={6} unit=" 行" onChange={setRows} />
                </div>
              )}
              {!strip && (
                <div className="image-card-tip">
                  当前 {gridCols} 列 × {gridRows} 行，共 {slots} 格
                </div>
              )}
            </div>

            <div className="image-card">
              <div className="image-card-header">
                <h3 className="image-card-title">样式</h3>
              </div>
              <div className="collage-fields">
                <Field label="风格预设">
                  <div className="preset-row" role="radiogroup" aria-label="风格预设">
                    {STYLE_PRESETS.map((preset) => {
                      const active =
                        gap === preset.gap &&
                        padding === preset.padding &&
                        radius === preset.radius &&
                        background === preset.background;
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`preset ${active ? 'active' : ''}`}
                          onClick={() => applyPreset(preset)}
                        >
                          <PresetGlyph preset={preset} />
                          <span>{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </Field>

                {!strip && (
                  <div className="cf-row">
                    <Field label="单元格比例">
                      <SegmentedControl
                        size="sm"
                        ariaLabel="单元格比例"
                        value={ratioKey}
                        options={RATIO_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
                        onChange={setRatioKey}
                      />
                    </Field>
                    <Field label="填充方式">
                      <SegmentedControl size="sm" ariaLabel="填充方式" value={fit} options={FIT_OPTIONS} onChange={setFit} />
                    </Field>
                  </div>
                )}
                {strip && <div className="rf-hint">拼接版式会按每张图片的比例排布，不会裁剪。</div>}

                <RangeField label="图片间距" value={gap} min={0} max={60} unit=" px" onChange={setGap} />
                <RangeField label="外边距" value={padding} min={0} max={80} unit=" px" onChange={setPadding} />
                <RangeField label="圆角" value={radius} min={0} max={80} unit=" px" onChange={setRadius} />

                <Field label="背景色">
                  <ColorSwatches value={background} onChange={setBackground} />
                  {background === 'transparent' && !canTransparent && (
                    <span className="rf-hint">JPEG 不支持透明，导出时会填充白色</span>
                  )}
                </Field>
              </div>
            </div>

            <div className="image-card">
              <div className="image-card-header">
                <h3 className="image-card-title">导出</h3>
              </div>
              <div className="collage-fields">
                <div className="cf-row">
                  <Field label="画布宽度">
                    <SegmentedControl size="sm" ariaLabel="画布宽度" value={canvasWidth} options={WIDTH_OPTIONS} onChange={setCanvasWidth} />
                  </Field>
                  <Field label="格式">
                    <SegmentedControl size="sm" ariaLabel="导出格式" value={mime} options={FORMAT_OPTIONS} onChange={setMime} />
                  </Field>
                </div>
                <RangeField
                  label="压缩质量"
                  value={quality}
                  min={10}
                  max={100}
                  unit="%"
                  valueText={mime === 'image/png' ? '无损' : undefined}
                  disabled={mime === 'image/png'}
                  hint={mime === 'image/png' ? 'PNG 为无损格式，质量不生效' : undefined}
                  onChange={setQuality}
                />
                {exportPlan?.scaledDown && (
                  <div className="image-card-tip warn">拼图尺寸超出浏览器上限，导出时会自动缩小到 {exportPlan.layout.width} × {exportPlan.layout.height}</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {items.length === 0 && notice && <div className="error-message">{notice.text}</div>}

      <div className="hint-section">
        <div className="hint-title">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="16" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12.01" y2="8"></line>
          </svg>
          使用提示
        </div>
        <ul className="hint-list">
          <li>图片只在浏览器本地合成，不会上传到服务器</li>
          <li>九宫格建议使用 1:1 比例、画布宽度 1080，适合直接发朋友圈或社交平台</li>
          <li>预览使用缩小后的图片，下载时会用原图按所选宽度重新合成，清晰度更高</li>
          <li>最多添加 {MAX_IMAGES} 张，单张不超过 {MAX_FILE_MB} MB；拼接版式图片过多时导出尺寸会自动缩小</li>
        </ul>
      </div>
    </div>
  );
};

export default ImageCollage;
