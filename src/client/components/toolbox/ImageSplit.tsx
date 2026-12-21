import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ColorSwatches from './ColorSwatches';
import ImageDropzone from './ImageDropzone';
import RangeField from './RangeField';
import SegmentedControl, { SegmentedOption } from './SegmentedControl';
import Stepper from './Stepper';
import ToolSection from './ToolSection';
import { CellView, CollageImage, DEFAULT_VIEW, MAX_ZOOM, panView, zoomView } from './collage';
import { downloadBlob, formatBytes } from './imageUtils';
import { loadImageFile } from './loadImage';
import {
  SplitConfig,
  SplitMode,
  SplitPlan,
  MAX_SPLIT_GRID,
  MOMENTS_MAX,
  drawComposite,
  momentsLayout,
  planSplit,
  sliceTile,
  tileName,
} from './split';
import { createZip } from './zip';
import '../../styles/components/ImageCollage.css';
import '../../styles/components/ImageWorkbench.css';
import '../../styles/components/ImageSplit.css';

const MAX_FILE_MB = 200;
const MAX_FILE_SIZE = MAX_FILE_MB * 1024 * 1024;
const PREVIEW_SOURCE_MAX = 1280;
const PREVIEW_WIDTH = 960;
const PREVIEW_MAX_HEIGHT = 1100;
const THUMB_DELAY_MS = 140;

interface SplitPreset {
  key: string;
  label: string;
  cols: number;
  rows: number;
}

const PRESETS: SplitPreset[] = [
  { key: 's9', label: '九宫格', cols: 3, rows: 3 },
  { key: 's4', label: '四宫格', cols: 2, rows: 2 },
  { key: 's6', label: '六宫格', cols: 3, rows: 2 },
  { key: 's12', label: '十二宫格', cols: 4, rows: 3 },
  { key: 'h3', label: '横向三连', cols: 3, rows: 1 },
  { key: 'v3', label: '纵向三连', cols: 1, rows: 3 },
];

const MODE_OPTIONS: SegmentedOption<SplitMode>[] = [
  { value: 'cover', label: '裁剪取景' },
  { value: 'pad', label: '补边' },
  { value: 'original', label: '保持比例' },
];

const SIZE_OPTIONS: SegmentedOption<string>[] = [
  { value: '0', label: '原图' },
  { value: '1080', label: '1080' },
  { value: '720', label: '720' },
  { value: '540', label: '540' },
];

type SplitMime = 'image/png' | 'image/jpeg';

const FORMAT_OPTIONS: SegmentedOption<SplitMime>[] = [
  { value: 'image/png', label: 'PNG' },
  { value: 'image/jpeg', label: 'JPEG' },
];

type StageView = 'whole' | 'tiles' | 'moments';

const VIEW_OPTIONS: SegmentedOption<StageView>[] = [
  { value: 'whole', label: '整图' },
  { value: 'tiles', label: '切片' },
  { value: 'moments', label: '朋友圈' },
];

type SectionId = 'framing' | 'export';

interface LoadedSplitImage {
  url: string;
  full: CollageImage;
  preview: CollageImage;
}

const toMessage = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error));

const toBlob = (canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, mime, quality));

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="cf">
    <span className="cf-label">{label}</span>
    {children}
  </div>
);

const SectionIcon: React.FC<{ id: SectionId }> = ({ id }) => {
  const common = {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  if (id === 'framing') {
    return (
      <svg {...common}>
        <path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M12 3v12M7 11l5 5 5-5M5 21h14" />
    </svg>
  );
};

const ImageSplit: React.FC = () => {
  const [file, setFile] = useState<File | null>(null);
  const [image, setImage] = useState<LoadedSplitImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const [cols, setCols] = useState(3);
  const [rows, setRows] = useState(3);
  const [mode, setMode] = useState<SplitMode>('cover');
  const [view, setView] = useState<CellView>(DEFAULT_VIEW);
  const [framing, setFraming] = useState(false);
  const [background, setBackground] = useState('#ffffff');
  const [stageView, setStageView] = useState<StageView>('whole');
  const [section, setSection] = useState<SectionId>('framing');

  const [tileSize, setTileSize] = useState('0');
  const [mime, setMime] = useState<SplitMime>('image/png');
  const [quality, setQuality] = useState(92);
  const [exporting, setExporting] = useState(false);
  const [thumbs, setThumbs] = useState<string[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<LoadedSplitImage | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const thumbTimer = useRef(0);

  const config: SplitConfig = useMemo(
    () => ({ cols, rows, mode, view, tileSize: Number(tileSize) }),
    [cols, rows, mode, view, tileSize]
  );
  const plan: SplitPlan | null = useMemo(
    () => (image ? planSplit(image.full.width, image.full.height, config) : null),
    [image, config]
  );

  const canPan = mode === 'cover';
  const total = cols * rows;
  const ext = mime === 'image/jpeg' ? 'jpg' : 'png';
  const activePreset = PRESETS.find((item) => item.cols === cols && item.rows === rows)?.key ?? '';
  const zoomPercent = Math.round(view.zoom * 100);
  const viewIsDefault = view.fx === DEFAULT_VIEW.fx && view.fy === DEFAULT_VIEW.fy && view.zoom === DEFAULT_VIEW.zoom;

  // 补边模式使用所选背景；JPEG 没有透明通道，其余情况统一铺白
  const exportBackground =
    mode === 'pad'
      ? background === 'transparent'
        ? mime === 'image/jpeg'
          ? '#ffffff'
          : null
        : background
      : mime === 'image/jpeg'
        ? '#ffffff'
        : null;

  useEffect(() => {
    imageRef.current = image;
  }, [image]);

  useEffect(
    () => () => {
      window.clearTimeout(thumbTimer.current);
      if (imageRef.current) URL.revokeObjectURL(imageRef.current.url);
    },
    []
  );

  const handleFile = useCallback(async (selected: File | undefined | null) => {
    if (!selected) return;
    if (!selected.type.startsWith('image/') || selected.type === 'image/svg+xml') {
      setLoadError('请选择 PNG、JPEG、WebP、GIF、BMP 等位图文件');
      return;
    }
    if (selected.size > MAX_FILE_SIZE) {
      setLoadError(`图片过大（${formatBytes(selected.size)}），请选择 ${MAX_FILE_MB} MB 以内的文件`);
      return;
    }

    setLoadError('');
    setNotice(null);
    setFile(selected);
    setLoading(true);
    try {
      const loaded = await loadImageFile(selected, PREVIEW_SOURCE_MAX);
      if (imageRef.current) URL.revokeObjectURL(imageRef.current.url);
      setImage(loaded);
      setView(DEFAULT_VIEW);
      setFraming(false);
      setStageView('whole');
    } catch (error) {
      setFile(null);
      setLoadError(toMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleClear = () => {
    if (imageRef.current) URL.revokeObjectURL(imageRef.current.url);
    setImage(null);
    setFile(null);
    setThumbs([]);
    setNotice(null);
    setLoadError('');
  };

  // 预览：先在离屏画布合成一张干净的大图；整图视图再叠加网格线和序号，切片缩略图也从这张干净的图里切
  useEffect(() => {
    if (!image || !plan) return;

    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      const aspect = plan.width / plan.height;
      let pw = PREVIEW_WIDTH;
      let ph = Math.round(pw / aspect);
      if (ph > PREVIEW_MAX_HEIGHT) {
        ph = PREVIEW_MAX_HEIGHT;
        pw = Math.round(ph * aspect);
      }
      const tileW = Math.max(1, Math.floor(pw / cols));
      const tileH = Math.max(1, Math.floor(ph / rows));
      const previewPlan: SplitPlan = {
        cols,
        rows,
        tileW,
        tileH,
        width: tileW * cols,
        height: tileH * rows,
        scaledDown: false,
      };

      const composite = document.createElement('canvas');
      composite.width = previewPlan.width;
      composite.height = previewPlan.height;
      const cctx = composite.getContext('2d');
      if (!cctx) return;
      drawComposite(cctx, image.preview, previewPlan, config, background === 'transparent' ? null : background);

      const canvas = previewRef.current;
      const ctx = canvas ? canvas.getContext('2d') : null;
      if (canvas && ctx) {
        canvas.width = previewPlan.width;
        canvas.height = previewPlan.height;
        ctx.drawImage(composite, 0, 0);

        // 网格线：白线加深色描边，在亮图和暗图上都看得清
        const line = Math.max(1.5, previewPlan.width / 420);
        ctx.save();
        ctx.lineCap = 'round';
        const strokeGrid = (color: string, width: number) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.beginPath();
          for (let c = 1; c < cols; c++) {
            ctx.moveTo(c * tileW, 0);
            ctx.lineTo(c * tileW, previewPlan.height);
          }
          for (let r = 1; r < rows; r++) {
            ctx.moveTo(0, r * tileH);
            ctx.lineTo(previewPlan.width, r * tileH);
          }
          ctx.stroke();
        };
        strokeGrid('rgba(15, 23, 42, 0.45)', line * 2.6);
        strokeGrid('#ffffff', line);
        ctx.restore();

        // 序号徽章
        const badge = Math.max(11, Math.min(tileW, tileH) * 0.085);
        for (let i = 0; i < cols * rows; i++) {
          const cx = (i % cols) * tileW + badge * 1.7;
          const cy = Math.floor(i / cols) * tileH + badge * 1.7;
          ctx.beginPath();
          ctx.arc(cx, cy, badge, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.68)';
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.font = `700 ${Math.round(badge * 1.05)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(i + 1), cx, cy + badge * 0.04);
        }
      }

      // 缩略图稍作防抖，拖动取景时不必每帧都重新生成
      window.clearTimeout(thumbTimer.current);
      thumbTimer.current = window.setTimeout(() => {
        if (cancelled) return;
        const list: string[] = [];
        for (let i = 0; i < cols * rows; i++) {
          list.push(sliceTile(composite, previewPlan, i).toDataURL('image/png'));
        }
        setThumbs(list);
      }, THUMB_DELAY_MS);
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [image, plan, config, cols, rows, background, stageView]);

  const toPoint = (e: { clientX: number; clientY: number }, canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect();
    const ratio = rect.width > 0 ? canvas.width / rect.width : 1;
    return { x: (e.clientX - rect.left) * ratio, y: (e.clientY - rect.top) * ratio };
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canPan || !image) return;
    const point = toPoint(e, e.currentTarget);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = point;
    setFraming(true);
    e.currentTarget.style.cursor = 'grabbing';
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || !canPan || !image) return;
    const canvas = e.currentTarget;
    const point = toPoint(e, canvas);
    dragRef.current = point;
    setView((prev) =>
      panView(prev, point.x - drag.x, point.y - drag.y, canvas.width, canvas.height, image.preview.width, image.preview.height)
    );
  };

  const handleUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    e.currentTarget.style.cursor = canPan ? 'grab' : 'default';
  };

  // 滚轮缩放：点击过预览后才生效，避免滚动页面时被误拦截
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !canPan || !framing || stageView !== 'whole') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setView((prev) => zoomView(prev, prev.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [canPan, framing, image, stageView]);

  const exportTiles = async (indexes: number[], zipName: string) => {
    if (!image || !plan || exporting) return;
    setExporting(true);
    setNotice(null);

    try {
      const composite = document.createElement('canvas');
      composite.width = plan.width;
      composite.height = plan.height;
      const ctx = composite.getContext('2d');
      if (!ctx) throw new Error('当前浏览器不支持 Canvas');
      drawComposite(ctx, image.full, plan, config, exportBackground);

      const entries: { name: string; data: Uint8Array }[] = [];
      let bytes = 0;
      for (const index of indexes) {
        const tile = sliceTile(composite, plan, index);
        const blob = await toBlob(tile, mime, quality / 100);
        if (!blob) throw new Error('导出失败，图片尺寸可能超出浏览器限制');
        if (blob.type !== mime) throw new Error('当前浏览器不支持导出该格式，请换成 PNG');
        bytes += blob.size;
        if (indexes.length === 1) {
          downloadBlob(blob, tileName(index, total, ext));
          setNotice({ type: 'info', text: `已导出第 ${index + 1} 块 · ${plan.tileW} × ${plan.tileH} · ${formatBytes(blob.size)}` });
          return;
        }
        entries.push({ name: tileName(index, total, ext), data: new Uint8Array(await blob.arrayBuffer()) });
      }

      downloadBlob(new Blob([createZip(entries)], { type: 'application/zip' }), zipName);
      setNotice({
        type: 'info',
        text: `已打包 ${entries.length} 张 · 每张 ${plan.tileW} × ${plan.tileH} · 共 ${formatBytes(bytes)}${plan.scaledDown ? '（超出浏览器上限，已自动缩小）' : ''}`,
      });
    } catch (error) {
      setNotice({ type: 'error', text: toMessage(error) });
    } finally {
      setExporting(false);
    }
  };

  const downloadAll = () => void exportTiles(Array.from({ length: total }, (_, i) => i), `tiles-${cols}x${rows}.zip`);

  const modeHint =
    mode === 'cover'
      ? `按 ${cols} : ${rows} 的比例裁剪，每块都是正方形。`
      : mode === 'pad'
        ? `保留整张图，四周补上背景色，凑成 ${cols} : ${rows} 的比例。`
        : '按原图比例平均切开，每块的比例和原图一致，不裁剪也不补边。';

  const modeLabel = MODE_OPTIONS.find((item) => item.value === mode)?.label ?? '';
  const framingSummary = mode === 'cover' ? `${modeLabel} · ${zoomPercent}%` : modeLabel;
  const exportSummary = [
    mime === 'image/jpeg' ? `JPEG ${quality}%` : 'PNG',
    tileSize === '0' ? '原图宽度' : `${tileSize} 宽`,
  ].join(' · ');

  const tileAspect = plan ? (cols * plan.tileW) / (rows * plan.tileH) : 1;
  const moments = momentsLayout(cols, rows);
  const toolbarTip =
    stageView === 'tiles'
      ? '点击单块可单独下载'
      : stageView === 'moments'
        ? '按朋友圈的排布方式模拟效果'
        : canPan
          ? '拖动图片调整取景'
          : modeHint;

  return (
    <div className="collage split">
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {!image || !plan ? (
        <>
          <ImageDropzone
            loading={loading}
            hasError={!!loadError}
            maxMb={MAX_FILE_MB}
            onPick={() => inputRef.current?.click()}
            onFile={(dropped) => void handleFile(dropped)}
          />
          {loadError && <div className="error-message">{loadError}</div>}
        </>
      ) : (
        <div className="wb-layout">
          <div className="wb-left">
            <div className="image-card wb-stage-card">
              <div className="wb-head">
                <div className="wb-file">
                  <span className="wb-file-name" title={file?.name}>
                    {file?.name}
                  </span>
                  <span className="wb-file-meta">
                    {image.full.width} × {image.full.height}
                    {file ? ` · ${formatBytes(file.size)}` : ''}
                  </span>
                </div>
                <div className="wb-file-actions">
                  <button type="button" className="ghost-btn" onClick={() => inputRef.current?.click()}>
                    更换
                  </button>
                  <button type="button" className="ghost-btn" onClick={handleClear}>
                    清除
                  </button>
                </div>
              </div>

              <div className="wb-toolbar">
                <SegmentedControl size="sm" ariaLabel="预览方式" value={stageView} options={VIEW_OPTIONS} onChange={setStageView} />
                <span className="wb-toolbar-tip">{toolbarTip}</span>
              </div>

              <div className="wb-stage">
                {stageView === 'whole' ? (
                  <>
                    <canvas
                      ref={previewRef}
                      className={`collage-canvas split-canvas ${canPan ? 'frameable' : ''} ${canPan && framing ? 'framing' : ''}`}
                      onPointerDown={handleDown}
                      onPointerMove={handleMove}
                      onPointerUp={handleUp}
                      onPointerCancel={handleUp}
                    />
                    {canPan && (
                      <div className="stage-zoom" role="group" aria-label="取景缩放">
                        <button type="button" aria-label="缩小" onClick={() => setView((prev) => zoomView(prev, prev.zoom - 0.1))}>
                          −
                        </button>
                        <input
                          className="rf-slider"
                          type="range"
                          min={100}
                          max={MAX_ZOOM * 100}
                          step={5}
                          value={zoomPercent}
                          aria-label="缩放"
                          style={{ '--rf-pct': `${((zoomPercent - 100) / ((MAX_ZOOM - 1) * 100)) * 100}%` } as React.CSSProperties}
                          onChange={(e) => setView((prev) => zoomView(prev, Number(e.target.value) / 100))}
                        />
                        <button type="button" aria-label="放大" onClick={() => setView((prev) => zoomView(prev, prev.zoom + 0.1))}>
                          ＋
                        </button>
                        <span className="stage-zoom-value">{zoomPercent}%</span>
                      </div>
                    )}
                  </>
                ) : stageView === 'moments' ? (
                  <div className="moments-wrap">
                    <div className="moments" aria-label="朋友圈效果预览">
                      <div className="moments-avatar" aria-hidden="true">
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                          <circle cx="12" cy="8" r="4" />
                          <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z" />
                        </svg>
                      </div>
                      <div className="moments-body">
                        <div className="moments-name">你的昵称</div>
                        <div className="moments-text">今天的九宫格 ✨</div>
                        <div
                          className={`moments-grid ${moments.shown === 1 ? 'single' : ''} cols-${moments.columns}`}
                          style={{ '--m-cols': moments.columns } as React.CSSProperties}
                        >
                          {thumbs.slice(0, MOMENTS_MAX).map((src, index) => (
                            <div key={index} className="moments-cell">
                              <img src={src} alt={`第 ${index + 1} 张`} draggable={false} />
                            </div>
                          ))}
                        </div>
                        <div className="moments-meta">刚刚</div>
                      </div>
                    </div>
                    <div className={`moments-tip ${moments.matches ? 'ok' : 'warn'}`} role="status">
                      {moments.overflow > 0
                        ? `朋友圈一条最多 ${MOMENTS_MAX} 张，这里只显示前 ${MOMENTS_MAX} 张；其余 ${moments.overflow} 张需要另发一条。`
                        : moments.matches
                          ? `朋友圈会按 ${moments.columns} 列排布，和切分方式一致，拼起来是完整的一张图。`
                          : `朋友圈会按 ${moments.columns} 列排布，和切分的 ${cols} 列不一致，发出去会错位。建议改用 ${total === 4 ? '四宫格' : '九宫格或六宫格'}。`}
                    </div>
                  </div>
                ) : (
                  <div
                    className="tile-board"
                    style={{ '--tile-cols': cols, '--board-aspect': tileAspect } as React.CSSProperties}
                  >
                    {thumbs.map((src, index) => (
                      <button
                        key={index}
                        type="button"
                        className="tile-thumb"
                        disabled={exporting}
                        title={`下载第 ${index + 1} 块`}
                        onClick={() => void exportTiles([index], '')}
                      >
                        <img src={src} alt={`第 ${index + 1} 块`} draggable={false} />
                        <span className="tile-index">{index + 1}</span>
                        <span className="tile-download" aria-hidden="true">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />
                          </svg>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {notice && <div className={notice.type === 'error' ? 'error-message' : 'repair-info'}>{notice.text}</div>}

              <div className="wb-stats">
                <div className="wb-stat-line">
                  <div className="stat">
                    <span className="stat-label">切片</span>
                    <span className="stat-value">{total} 张</span>
                    <span className="stat-sub">
                      {cols} 列 × {rows} 行
                    </span>
                  </div>
                  <div className="stat">
                    <span className="stat-label">每块尺寸</span>
                    <span className="stat-value">
                      {plan.tileW} × {plan.tileH}
                    </span>
                    <span className="stat-sub">{ext.toUpperCase()}</span>
                  </div>
                </div>
                <button type="button" className="btn-green download-btn wb-download-inline" disabled={exporting} onClick={downloadAll}>
                  {exporting ? '正在切图…' : `下载全部 ${total} 张`}
                </button>
              </div>

              {plan.scaledDown && (
                <div className="image-card-tip warn">图片尺寸超出浏览器上限，导出时每块会自动缩小到 {plan.tileW} × {plan.tileH}</div>
              )}
            </div>
          </div>

          <div className="wb-right">
            <div className="image-card wb-presets">
              <div className="image-card-header">
                <h3 className="image-card-title">切分方式</h3>
              </div>
              <div className="preset-cards" role="radiogroup" aria-label="切分方式">
                {PRESETS.map((item) => {
                  const active = activePreset === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`preset-card ${active ? 'active' : ''}`}
                      onClick={() => {
                        setCols(item.cols);
                        setRows(item.rows);
                      }}
                    >
                      <span className="preset-card-title">{item.label}</span>
                      <span className="preset-card-desc">
                        {item.cols} × {item.rows} · {item.cols * item.rows} 张
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="split-custom">
                <span className="cf-label">自定义</span>
                <Stepper label="列数" value={cols} min={1} max={MAX_SPLIT_GRID} unit="列" onChange={setCols} />
                <span className="split-times">×</span>
                <Stepper label="行数" value={rows} min={1} max={MAX_SPLIT_GRID} unit="行" onChange={setRows} />
              </div>
            </div>

            <div className="image-card acc-group">
              <ToolSection<SectionId>
                id="framing"
                icon={<SectionIcon id="framing" />}
                title="取景"
                summary={framingSummary}
                active={section}
                onSelect={setSection}
              >
                <div className="acc-fields">
                  <SegmentedControl ariaLabel="图片比例处理方式" value={mode} options={MODE_OPTIONS} onChange={setMode} />
                  <div className="rf-hint">{modeHint}</div>
                  {mode === 'pad' && (
                    <Field label="补边颜色">
                      <ColorSwatches value={background} onChange={setBackground} label="补边颜色" />
                    </Field>
                  )}
                  {mode === 'cover' && (
                    <div className="repair-history">
                      <span className="rf-hint">在左侧图片上拖动平移，用底部的缩放条放大；点击图片后也可以用滚轮缩放。</span>
                      <span className="repair-history-gap" />
                      <button type="button" className="ghost-btn" disabled={viewIsDefault} onClick={() => setView(DEFAULT_VIEW)}>
                        重置取景
                      </button>
                    </div>
                  )}
                </div>
              </ToolSection>

              <ToolSection<SectionId>
                id="export"
                icon={<SectionIcon id="export" />}
                title="导出"
                summary={exportSummary}
                active={section}
                onSelect={setSection}
              >
                <div className="acc-fields">
                  <div className="cf-row">
                    <Field label="单块宽度">
                      <SegmentedControl size="sm" ariaLabel="单块宽度" value={tileSize} options={SIZE_OPTIONS} onChange={setTileSize} />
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
                </div>
              </ToolSection>
            </div>
          </div>

          <div className="wb-bar">
            <div className="wb-bar-info">
              <span className="wb-bar-size">{total} 张</span>
              <span className="stat-badge smaller">
                {plan.tileW} × {plan.tileH}
              </span>
            </div>
            <button type="button" className="btn-green download-btn" disabled={exporting} onClick={downloadAll}>
              {exporting ? '正在切图…' : '下载全部'}
            </button>
          </div>
        </div>
      )}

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
          <li>图片只在浏览器本地切分，不会上传到服务器；所有切片先合成为一张大图再切开，拼回去严丝合缝</li>
          <li>建议先把图片调整成接近正方形再切九宫格；比例不合适时，用“裁剪取景”或“补边”处理</li>
          <li>发朋友圈时，请按 {total} → 1 的顺序依次选择，九宫格才会按原样排列；下载的 ZIP 里按 tile-01、tile-02… 命名</li>
        </ul>
      </div>
    </div>
  );
};

export default ImageSplit;
