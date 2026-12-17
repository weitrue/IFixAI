import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ImageCompare from './ImageCompare';
import ImageCropper from './ImageCropper';
import ImageDropzone from './ImageDropzone';
import { RepairControls, RepairStage, useRepairer } from './ImageRepairer';
import RangeField from './RangeField';
import SegmentedControl, { SegmentedOption } from './SegmentedControl';
import ToolSection from './ToolSection';
import {
  CropRect,
  OutputFormat,
  fitRatioRect,
  formatBytes,
  mimeToExt,
  processImage,
  processToTarget,
  resolveMime,
} from './imageUtils';
import '../../styles/components/JSONFormatter.css';
import '../../styles/components/ImageProcessor.css';
import '../../styles/components/ImageWorkbench.css';

const MAX_FILE_MB = 200;
const MAX_FILE_SIZE = MAX_FILE_MB * 1024 * 1024;
const PROCESS_DELAY_MS = 250;
const TARGET_DELAY_MS = 450;
const MAX_REPAIR_STEPS = 5;

type ToolId = 'repair' | 'crop' | 'output';
type StageView = 'original' | 'result' | 'compare';

const RATIOS: { key: string; label: string; value: number | null }[] = [
  { key: 'free', label: '自由', value: null },
  { key: '1:1', label: '1:1', value: 1 },
  { key: '4:3', label: '4:3', value: 4 / 3 },
  { key: '3:4', label: '3:4', value: 3 / 4 },
  { key: '16:9', label: '16:9', value: 16 / 9 },
  { key: '9:16', label: '9:16', value: 9 / 16 },
];

const SIZE_OPTIONS = [
  { value: 0, label: '原尺寸' },
  { value: 3840, label: '3840' },
  { value: 2560, label: '2560' },
  { value: 1920, label: '1920' },
  { value: 1280, label: '1280' },
  { value: 1080, label: '1080' },
  { value: 800, label: '800' },
  { value: 512, label: '512' },
];

const FORMAT_OPTIONS: SegmentedOption<OutputFormat>[] = [
  { value: 'original', label: '原格式' },
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/png', label: 'PNG' },
  { value: 'image/webp', label: 'WebP' },
];

const TARGET_OPTIONS: SegmentedOption<string>[] = [
  { value: '100', label: '100 KB' },
  { value: '200', label: '200 KB' },
  { value: '500', label: '500 KB' },
  { value: '1024', label: '1 MB' },
  { value: '2048', label: '2 MB' },
];

interface OutputPreset {
  key: string;
  label: string;
  desc: string;
  maxSide: number;
  format: OutputFormat;
  quality: number;
  targetKb: number; // 0 表示不限制体积
}

const PRESETS: OutputPreset[] = [
  { key: 'web', label: '网页优化', desc: 'WebP · 最长边 1920', maxSide: 1920, format: 'image/webp', quality: 80, targetKb: 0 },
  { key: 'social', label: '社交分享', desc: 'JPEG · 最长边 1080', maxSide: 1080, format: 'image/jpeg', quality: 85, targetKb: 0 },
  { key: 'thumb', label: '缩略图', desc: 'WebP · 最长边 512', maxSide: 512, format: 'image/webp', quality: 75, targetKb: 0 },
  { key: 'mail', label: '邮件附件', desc: 'JPEG · 不超过 1 MB', maxSide: 2560, format: 'image/jpeg', quality: 85, targetKb: 1024 },
  { key: 'archive', label: '存档备份', desc: 'JPEG · 质量 95', maxSide: 0, format: 'image/jpeg', quality: 95, targetKb: 0 },
  { key: 'lossless', label: '高清无损', desc: 'PNG · 原尺寸', maxSide: 0, format: 'image/png', quality: 100, targetKb: 0 },
];

interface ResultState {
  url: string;
  blob: Blob;
  width: number;
  height: number;
  mime: string;
  quality?: number; // 按目标体积压缩时自动选出的质量
  targetMet?: boolean;
}

// 每次去水印/去马赛克产生一个新画布；栈顶是当前结果，空栈表示使用原图
interface RepairEntry {
  canvas: HTMLCanvasElement;
  url: string;
}

const toErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message) return error.message;
  return String(error || '未知错误');
};

const targetLabel = (kb: string): string => (Number(kb) >= 1024 ? `${Number(kb) / 1024} MB` : `${kb} KB`);

const SectionIcon: React.FC<{ id: ToolId }> = ({ id }) => {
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
  if (id === 'repair') {
    return (
      <svg {...common}>
        <path d="M9.06 11.9l8.07-8.06a2.85 2.85 0 114.03 4.03l-8.06 8.08" />
        <path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 00-3-3.02z" />
      </svg>
    );
  }
  if (id === 'crop') {
    return (
      <svg {...common}>
        <path d="M6 2v14a2 2 0 002 2h14M2 6h14a2 2 0 012 2v14" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </svg>
  );
};

const ImageProcessor: React.FC = () => {
  const [file, setFile] = useState<File | null>(null);
  const [srcUrl, setSrcUrl] = useState('');
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState('');

  const [activeTool, setActiveTool] = useState<ToolId>('output');
  const [view, setView] = useState<StageView>('result');

  const [cropEnabled, setCropEnabled] = useState(false);
  const [ratioKey, setRatioKey] = useState('free');
  const [crop, setCrop] = useState<CropRect | null>(null);

  const [maxSide, setMaxSide] = useState(0);
  const [format, setFormat] = useState<OutputFormat>('original');
  const [quality, setQuality] = useState(80);
  const [targetEnabled, setTargetEnabled] = useState(false);
  const [targetKb, setTargetKb] = useState('500');

  const [result, setResult] = useState<ResultState | null>(null);
  const [processing, setProcessing] = useState(false);
  const [processError, setProcessError] = useState('');

  const [repairs, setRepairs] = useState<RepairEntry[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const resultUrlRef = useRef('');
  const repairsRef = useRef<RepairEntry[]>([]);

  const ratio = RATIOS.find((item) => item.key === ratioKey)?.value ?? null;
  const outputMime = file ? resolveMime(file.type, format) : 'image/png';
  const supportsQuality = outputMime === 'image/jpeg' || outputMime === 'image/webp';
  const targetActive = targetEnabled && supportsQuality;
  const targetBytes = targetActive ? Number(targetKb) * 1024 : 0;

  const currentRepair = repairs.length > 0 ? repairs[repairs.length - 1] : null;
  const source: CanvasImageSource | null = currentRepair ? currentRepair.canvas : img;
  const displayUrl = currentRepair ? currentRepair.url : srcUrl;
  const imageSize = useMemo(
    () => (img ? { width: img.naturalWidth, height: img.naturalHeight } : null),
    [img]
  );

  // 开启裁剪后，结果与原图尺寸不同，无法左右对比
  const cropActive = cropEnabled && !!crop;

  // 更新修复栈，并释放不再使用的预览地址
  const commitRepairs = useCallback((next: RepairEntry[]) => {
    const keep = new Set(next.map((item) => item.url));
    repairsRef.current.forEach((item) => {
      if (!keep.has(item.url)) URL.revokeObjectURL(item.url);
    });
    repairsRef.current = next;
    setRepairs(next);
  }, []);

  const replaceResult = useCallback((next: ResultState | null) => {
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
    }
    resultUrlRef.current = next ? next.url : '';
    setResult(next);
  }, []);

  const handleRepairApply = useCallback(
    (canvas: HTMLCanvasElement): Promise<void> => {
      if (repairsRef.current.length >= MAX_REPAIR_STEPS) {
        return Promise.reject(new Error(`最多连续处理 ${MAX_REPAIR_STEPS} 次，请先点击“恢复原图”，或下载当前结果后再继续`));
      }
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (!blob) {
            reject(new Error('生成预览失败，图片可能过大'));
            return;
          }
          commitRepairs([...repairsRef.current, { canvas, url: URL.createObjectURL(blob) }]);
          resolve();
        }, 'image/png');
      });
    },
    [commitRepairs]
  );

  const repair = useRepairer(source, imageSize, handleRepairApply);
  const resetRepair = repair.reset;

  // 组件卸载时释放结果图和修复预览的 Object URL
  useEffect(
    () => () => {
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
      }
      repairsRef.current.forEach((item) => URL.revokeObjectURL(item.url));
    },
    []
  );

  // 离开修复工具后，舞台上的遮罩画布会被卸载，选区状态需要同步清空
  useEffect(() => {
    if (activeTool !== 'repair') resetRepair();
  }, [activeTool, resetRepair]);

  // 已开启裁剪时无法对比，自动回到结果视图
  useEffect(() => {
    if (view === 'compare' && cropActive) setView('result');
  }, [view, cropActive]);

  // 选择新文件后加载图片
  useEffect(() => {
    if (!file) return;

    let cancelled = false;
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      if (cancelled) return;
      if (!image.naturalWidth || !image.naturalHeight) {
        setLoadError('无法读取图片尺寸，请换一张图片');
        return;
      }
      setSrcUrl(url);
      setImg(image);
      setLoadError('');
      setCropEnabled(false);
      setCrop(null);
      setRatioKey('free');
      setActiveTool('output');
      setView('result');
      resetRepair();
      commitRepairs([]);
    };
    image.onerror = () => {
      if (cancelled) return;
      setLoadError('图片解码失败，文件可能已损坏或格式不受支持');
    };
    image.src = url;

    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [file, commitRepairs, resetRepair]);

  // 设置变化后防抖重新处理
  useEffect(() => {
    if (!source || !imageSize || !file) return;

    let cancelled = false;
    setProcessing(true);

    const timer = window.setTimeout(
      async () => {
        try {
          const mime = resolveMime(file.type, format);
          const base = { crop: cropEnabled ? crop : null, maxSide, mime };
          if (targetBytes > 0) {
            const output = await processToTarget(source, imageSize, base, targetBytes, () => cancelled);
            if (cancelled) return;
            replaceResult({
              url: URL.createObjectURL(output.blob),
              blob: output.blob,
              width: output.width,
              height: output.height,
              mime,
              quality: output.quality,
              targetMet: output.reached,
            });
          } else {
            const output = await processImage(source, imageSize, { ...base, quality: quality / 100 });
            if (cancelled) return;
            replaceResult({
              url: URL.createObjectURL(output.blob),
              blob: output.blob,
              width: output.width,
              height: output.height,
              mime,
            });
          }
          setProcessError('');
        } catch (error) {
          if (cancelled) return;
          replaceResult(null);
          setProcessError(toErrorMessage(error));
        } finally {
          if (!cancelled) setProcessing(false);
        }
      },
      targetBytes > 0 ? TARGET_DELAY_MS : PROCESS_DELAY_MS
    );

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [source, imageSize, file, cropEnabled, crop, maxSide, format, quality, targetBytes, replaceResult]);

  const handleFile = (selected: File | undefined | null) => {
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
    setProcessError('');
    replaceResult(null);
    commitRepairs([]);
    setImg(null);
    setSrcUrl('');
    setFile(selected);
  };

  const handleClear = () => {
    setFile(null);
    setImg(null);
    setSrcUrl('');
    setLoadError('');
    setProcessError('');
    setCropEnabled(false);
    setCrop(null);
    setRatioKey('free');
    setActiveTool('output');
    resetRepair();
    commitRepairs([]);
    replaceResult(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleToggleCrop = (enabled: boolean) => {
    setCropEnabled(enabled);
    if (enabled && img && !crop) {
      setCrop(fitRatioRect(img.naturalWidth, img.naturalHeight, ratio || img.naturalWidth / img.naturalHeight));
    }
  };

  const handleRatioChange = (key: string) => {
    setRatioKey(key);
    const next = RATIOS.find((item) => item.key === key)?.value ?? null;
    if (next && img) {
      setCrop(fitRatioRect(img.naturalWidth, img.naturalHeight, next));
    }
  };

  const applyPreset = (preset: OutputPreset) => {
    setMaxSide(preset.maxSide);
    setFormat(preset.format);
    setQuality(preset.quality);
    setTargetEnabled(preset.targetKb > 0);
    if (preset.targetKb > 0) setTargetKb(String(preset.targetKb));
    setActiveTool('output');
    setView('result');
  };

  const isPresetActive = (preset: OutputPreset): boolean => {
    const lossy = preset.format === 'image/jpeg' || preset.format === 'image/webp';
    return (
      preset.maxSide === maxSide &&
      preset.format === format &&
      preset.targetKb === (targetEnabled ? Number(targetKb) : 0) &&
      (preset.targetKb > 0 || !lossy || preset.quality === quality)
    );
  };

  const downloadName = file
    ? `${file.name.replace(/\.[^.]+$/, '') || 'image'}-processed.${mimeToExt(outputMime)}`
    : 'image.png';

  const savedPercent = file && result ? Math.round((1 - result.blob.size / file.size) * 100) : 0;
  const isLarger = !!file && !!result && result.blob.size > file.size;

  const formatLabel = format === 'original' ? (file ? file.type.replace('image/', '').toUpperCase() : '') : FORMAT_OPTIONS.find((item) => item.value === format)?.label;
  const outputSummary = [
    formatLabel,
    maxSide > 0 ? `${maxSide}px` : '原尺寸',
    supportsQuality ? (targetActive ? `≤ ${targetLabel(targetKb)}` : `质量 ${quality}%`) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const viewOptions: SegmentedOption<StageView>[] = [
    { value: 'original', label: '原图' },
    { value: 'result', label: '结果' },
    {
      value: 'compare',
      label: '对比',
      disabled: cropActive,
      title: cropActive ? '已开启裁剪，结果与原图尺寸不同，无法左右对比' : undefined,
    },
  ];

  const renderStage = () => {
    if (!img) return null;

    if (activeTool === 'repair') {
      return <RepairStage r={repair} src={displayUrl} />;
    }

    if (activeTool === 'crop') {
      return (
        <div className="wb-crop">
          <ImageCropper
            src={displayUrl}
            naturalWidth={img.naturalWidth}
            naturalHeight={img.naturalHeight}
            enabled={cropEnabled}
            rect={crop}
            ratio={ratio}
            onChange={setCrop}
          />
          {!cropEnabled && <div className="wb-hint-chip">在右侧开启“启用裁剪”，再拖动选区</div>}
        </div>
      );
    }

    if (view === 'original' || !result) {
      return <img className="wb-image" src={displayUrl} alt="原图" draggable={false} />;
    }
    if (view === 'compare' && !cropActive) {
      return <ImageCompare beforeUrl={displayUrl} afterUrl={result.url} />;
    }
    return <img className="wb-image" src={result.url} alt="处理结果" draggable={false} />;
  };

  const toolNames: Record<ToolId, string> = { repair: '去水印 / 去马赛克', crop: '裁剪', output: '尺寸与格式' };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
        style={{ display: 'none' }}
        onChange={(e) => {
          handleFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {!file || !img ? (
        <ImageDropzone
          loading={!!file && !loadError}
          hasError={!!loadError}
          maxMb={MAX_FILE_MB}
          onPick={() => inputRef.current?.click()}
          onFile={handleFile}
        />
      ) : (
        <div className="wb-layout">
          <div className="wb-left">
            <div className="image-card wb-stage-card">
              <div className="wb-head">
                <div className="wb-file">
                  <span className="wb-file-name" title={file.name}>
                    {file.name}
                  </span>
                  <span className="wb-file-meta">
                    {img.naturalWidth} × {img.naturalHeight} · {formatBytes(file.size)} · {file.type.replace('image/', '').toUpperCase()}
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
                {activeTool === 'output' ? (
                  <SegmentedControl size="sm" ariaLabel="预览方式" value={view} options={viewOptions} onChange={setView} />
                ) : (
                  <span className="wb-mode-tag">正在编辑 · {toolNames[activeTool]}</span>
                )}
                {processing && <span className="processing-tag">处理中...</span>}
              </div>

              <div className="wb-stage">{renderStage()}</div>

              {processError && <div className="error-message">{processError}</div>}

              {result && (
                <div className="wb-stats">
                  <div className="wb-stat-line">
                    <div className="stat">
                      <span className="stat-label">原图</span>
                      <span className="stat-value">{formatBytes(file.size)}</span>
                      <span className="stat-sub">
                        {img.naturalWidth} × {img.naturalHeight}
                      </span>
                    </div>
                    <span className="stat-arrow">→</span>
                    <div className="stat">
                      <span className="stat-label">结果</span>
                      <span className="stat-value">{formatBytes(result.blob.size)}</span>
                      <span className="stat-sub">
                        {result.width} × {result.height}
                      </span>
                    </div>
                    <span className={`stat-badge ${isLarger ? 'larger' : 'smaller'}`}>
                      {isLarger ? `增大 ${Math.abs(savedPercent)}%` : `节省 ${savedPercent}%`}
                    </span>
                  </div>
                  <a className="btn-green download-btn wb-download-inline" href={result.url} download={downloadName}>
                    下载图片
                  </a>
                </div>
              )}

              {result && targetActive && (
                <div className={`image-card-tip ${result.targetMet ? '' : 'warn'}`}>
                  {result.targetMet
                    ? `已按目标体积自动选择质量 ${result.quality}%`
                    : `即使质量降到最低，体积仍有 ${formatBytes(result.blob.size)}，请缩小尺寸或放宽目标`}
                </div>
              )}
              {result && isLarger && !targetActive && (
                <div className="image-card-tip warn">结果比原图更大，可尝试降低质量、缩小尺寸，或改用 WebP / JPEG 格式</div>
              )}
            </div>
          </div>

          <div className="wb-right">
            <div className="image-card wb-presets">
              <div className="image-card-header">
                <h3 className="image-card-title">快捷预设</h3>
              </div>
              <div className="preset-cards" role="radiogroup" aria-label="快捷预设">
                {PRESETS.map((preset) => {
                  const active = isPresetActive(preset);
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`preset-card ${active ? 'active' : ''}`}
                      onClick={() => applyPreset(preset)}
                    >
                      <span className="preset-card-title">{preset.label}</span>
                      <span className="preset-card-desc">{preset.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="image-card acc-group">
              <ToolSection
                id="output"
                icon={<SectionIcon id="output" />}
                title="尺寸与格式"
                summary={outputSummary}
                active={activeTool}
                onSelect={setActiveTool}
              >
                <div className="acc-fields">
                  <div className="cf">
                    <span className="cf-label">尺寸（最长边不超过，单位 px）</span>
                    <div className="chip-row" role="radiogroup" aria-label="尺寸">
                      {SIZE_OPTIONS.map((item) => (
                        <button
                          key={item.value}
                          type="button"
                          role="radio"
                          aria-checked={maxSide === item.value}
                          className={`ratio-chip ${maxSide === item.value ? 'active' : ''}`}
                          onClick={() => setMaxSide(item.value)}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="cf">
                    <span className="cf-label">格式</span>
                    <SegmentedControl size="sm" ariaLabel="输出格式" value={format} options={FORMAT_OPTIONS} onChange={setFormat} />
                  </div>

                  <RangeField
                    label="压缩质量"
                    value={quality}
                    min={10}
                    max={100}
                    unit="%"
                    valueText={!supportsQuality ? '无损' : targetActive ? `自动 ${result?.quality ?? '…'}%` : undefined}
                    disabled={!supportsQuality || targetActive}
                    hint={
                      !supportsQuality
                        ? 'PNG 为无损格式，质量不生效；想减小体积可缩小尺寸，或转为 WebP / JPEG'
                        : targetActive
                          ? '已开启目标体积，质量由程序自动选择'
                          : undefined
                    }
                    onChange={setQuality}
                  />

                  <div className="cf">
                    <div className="cf-line">
                      <span className="cf-label">目标体积</span>
                      <label className="switch">
                        <input
                          type="checkbox"
                          checked={targetEnabled}
                          disabled={!supportsQuality}
                          onChange={(e) => setTargetEnabled(e.target.checked)}
                        />
                        <span className="switch-track" />
                        <span className="switch-label">{targetActive ? '已开启' : '未开启'}</span>
                      </label>
                    </div>
                    {targetActive ? (
                      <SegmentedControl size="sm" ariaLabel="目标体积" value={targetKb} options={TARGET_OPTIONS} onChange={setTargetKb} />
                    ) : (
                      <div className="rf-hint">
                        {supportsQuality ? '开启后自动选择不超过目标体积的最高质量。' : 'PNG 无法按体积压缩，请先转为 WebP 或 JPEG。'}
                      </div>
                    )}
                  </div>
                </div>
              </ToolSection>

              <ToolSection
                id="crop"
                icon={<SectionIcon id="crop" />}
                title="裁剪"
                summary={cropActive && crop ? `${crop.w} × ${crop.h}` : '未开启'}
                active={activeTool}
                onSelect={setActiveTool}
              >
                <div className="acc-fields">
                  <label className="switch">
                    <input type="checkbox" checked={cropEnabled} onChange={(e) => handleToggleCrop(e.target.checked)} />
                    <span className="switch-track" />
                    <span className="switch-label">{cropEnabled ? '已启用裁剪' : '启用裁剪'}</span>
                  </label>
                  {cropEnabled ? (
                    <>
                      <div className="ratio-row">
                        {RATIOS.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            className={`ratio-chip ${ratioKey === item.key ? 'active' : ''}`}
                            onClick={() => handleRatioChange(item.key)}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                      <div className="rf-hint">
                        在左侧图片上拖动选区移动位置，拖动边角调整大小。
                        {crop ? `当前选区 ${crop.w} × ${crop.h}` : ''}
                      </div>
                    </>
                  ) : (
                    <div className="rf-hint">开启后可在左侧图片上拖动选区，按比例或自由裁剪。</div>
                  )}
                </div>
              </ToolSection>

              <ToolSection
                id="repair"
                icon={<SectionIcon id="repair" />}
                title="去水印 / 去马赛克"
                summary={repairs.length > 0 ? `已处理 ${repairs.length} 次` : '涂抹水印或马赛克区域'}
                active={activeTool}
                onSelect={setActiveTool}
              >
                <div className="acc-fields">
                  {repairs.length > 0 && (
                    <div className="repair-history">
                      <span className="repair-count">已处理 {repairs.length} 次</span>
                      <span className="repair-history-gap" />
                      <button type="button" className="ghost-btn" onClick={() => commitRepairs(repairsRef.current.slice(0, -1))}>
                        撤销
                      </button>
                      <button type="button" className="ghost-btn" onClick={() => commitRepairs([])}>
                        恢复原图
                      </button>
                    </div>
                  )}
                  <RepairControls r={repair} />
                </div>
              </ToolSection>
            </div>
          </div>

          {result && (
            <div className="wb-bar">
              <div className="wb-bar-info">
                <span className="wb-bar-size">{formatBytes(result.blob.size)}</span>
                <span className={`stat-badge ${isLarger ? 'larger' : 'smaller'}`}>
                  {isLarger ? `增大 ${Math.abs(savedPercent)}%` : `节省 ${savedPercent}%`}
                </span>
              </div>
              <a className="btn-green download-btn" href={result.url} download={downloadName}>
                下载图片
              </a>
            </div>
          )}
        </div>
      )}

      {loadError && <div className="error-message">{loadError}</div>}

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
          <li>图片只在浏览器本地处理，不会上传到服务器；处理后的图片不保留拍摄信息（EXIF）</li>
          <li>去水印、裁剪、缩放和格式转换可以同时使用，修改设置后右侧会自动重新生成结果</li>
          <li>去水印适合背景简单的小面积水印；去马赛克只能还原成平滑过渡，无法找回被遮挡的真实内容。请仅处理自己拥有版权或已获授权的图片</li>
          <li>转为 JPEG 时透明区域会填充为白色；GIF 只处理第一帧</li>
        </ul>
      </div>
    </>
  );
};

export default ImageProcessor;
