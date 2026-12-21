import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ImageSize, RepairMode, detectMosaicInSelection, getMaskSize, repairWithMask } from './imageRepair';
import RangeField from './RangeField';
import SegmentedControl, { SegmentedOption } from './SegmentedControl';

// 修复被拆成三块：useRepairer 持有状态，RepairControls 放在右侧工具栏，RepairStage 放在左侧舞台

type Tool = 'brush' | 'rect';

const TOOL_OPTIONS: SegmentedOption<Tool>[] = [
  {
    value: 'brush',
    label: '画笔',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M9.06 11.9l8.07-8.06a2.85 2.85 0 114.03 4.03l-8.06 8.08" />
        <path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 00-3-3.02z" />
      </svg>
    ),
  },
  {
    value: 'rect',
    label: '框选',
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3.5 3.5" />
      </svg>
    ),
  },
];

const MODES: { key: RepairMode; label: string; action: string }[] = [
  { key: 'watermark', label: '去水印', action: '去除水印' },
  { key: 'mosaic', label: '去马赛克', action: '去除马赛克' },
];

interface Message {
  type: 'error' | 'info';
  text: string;
}

interface DraftRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const MASK_COLOR = '#ef4444';
const MIN_BLOCK = 3;
const MAX_BLOCK = 64;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const useRepairer = (
  source: CanvasImageSource | null,
  size: ImageSize | null,
  onApply: (canvas: HTMLCanvasElement) => Promise<void>
) => {
  const maskRef = useRef<HTMLCanvasElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef(false);
  const lastRef = useRef<{ x: number; y: number } | null>(null);

  const [mode, setMode] = useState<RepairMode>('watermark');
  const [tool, setTool] = useState<Tool>('brush');
  const [brushSize, setBrushSize] = useState(32);
  const [blockSize, setBlockSize] = useState(8);
  const [hasMask, setHasMask] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [draft, setDraft] = useState<DraftRect | null>(null);

  const maskSize = useMemo(() => (size ? getMaskSize(size) : { width: 1, height: 1 }), [size]);

  // 取指针在遮罩画布中的位置：d 开头为屏幕像素，m 开头为遮罩画布像素
  const locate = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const dx = e.clientX - rect.left;
    const dy = e.clientY - rect.top;
    const ratio = rect.width > 0 ? canvas.width / rect.width : 1;
    return { dx, dy, mx: dx * ratio, my: dy * ratio, ratio };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (busy) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const p = locate(e);

    if (tool === 'brush') {
      const ctx = e.currentTarget.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = MASK_COLOR;
      ctx.beginPath();
      ctx.arc(p.mx, p.my, (brushSize * p.ratio) / 2, 0, Math.PI * 2);
      ctx.fill();
      lastRef.current = { x: p.mx, y: p.my };
      setHasMask(true);
      setMessage(null);
    } else {
      setDraft({ x1: p.dx, y1: p.dy, x2: p.dx, y2: p.dy });
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = locate(e);
    const ring = ringRef.current;
    if (ring && tool === 'brush') {
      ring.style.display = 'block';
      ring.style.transform = `translate(${p.dx - brushSize / 2}px, ${p.dy - brushSize / 2}px)`;
    }
    if (!drawingRef.current) return;

    if (tool === 'brush') {
      const ctx = e.currentTarget.getContext('2d');
      const last = lastRef.current;
      if (!ctx || !last) return;
      ctx.strokeStyle = MASK_COLOR;
      ctx.lineWidth = brushSize * p.ratio;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.mx, p.my);
      ctx.stroke();
      lastRef.current = { x: p.mx, y: p.my };
    } else {
      setDraft((prev) => (prev ? { ...prev, x2: p.dx, y2: p.dy } : prev));
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (tool === 'rect' && draft) {
      const p = locate(e);
      const ctx = e.currentTarget.getContext('2d');
      const x = Math.min(draft.x1, p.dx) * p.ratio;
      const y = Math.min(draft.y1, p.dy) * p.ratio;
      const w = Math.abs(p.dx - draft.x1) * p.ratio;
      const h = Math.abs(p.dy - draft.y1) * p.ratio;
      if (ctx && w >= 2 && h >= 2) {
        ctx.fillStyle = MASK_COLOR;
        ctx.fillRect(x, y, w, h);
        setHasMask(true);
        setMessage(null);
      }
      setDraft(null);
    }
  };

  const onPointerLeave = () => {
    if (ringRef.current) ringRef.current.style.display = 'none';
  };

  const clearMask = useCallback(() => {
    const canvas = maskRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasMask(false);
    setDraft(null);
  }, []);

  // 离开修复工具或换图时调用：遮罩画布会被卸载，状态要跟着清空
  const reset = useCallback(() => {
    setHasMask(false);
    setDraft(null);
    setMessage(null);
    setBusy(false);
  }, []);

  const changeMode = (next: RepairMode) => {
    if (next === mode) return;
    setMode(next);
    setMessage(null);
  };

  const detect = () => {
    const mask = maskRef.current;
    if (!mask || !source || !size) return;
    try {
      const detected = detectMosaicInSelection(source, size, mask);
      if (detected) {
        setBlockSize(Math.min(MAX_BLOCK, Math.max(MIN_BLOCK, detected.size)));
        setMessage({ type: 'info', text: `检测到方块边长约 ${detected.size} px，已自动填入` });
      } else {
        setMessage({ type: 'info', text: '未检测到规则的方块，请手动调整块大小；若图片被缩放过，方块边缘会变模糊，较难识别' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: errorText(error) });
    }
  };

  const apply = () => {
    const mask = maskRef.current;
    if (!mask || !source || !size || busy) return;
    setBusy(true);
    setMessage(null);

    // 让“处理中”状态先渲染出来，再执行耗时的像素运算
    window.setTimeout(async () => {
      try {
        const output = repairWithMask(source, size, mask, { mode, blockSize });
        await onApply(output.canvas);
        clearMask();
        setMessage({ type: 'info', text: output.info });
      } catch (error) {
        setMessage({ type: 'error', text: errorText(error) });
      } finally {
        setBusy(false);
      }
    }, 30);
  };

  return {
    mode,
    tool,
    brushSize,
    blockSize,
    hasMask,
    busy,
    message,
    draft,
    maskSize,
    maskRef,
    ringRef,
    setTool,
    setBrushSize,
    setBlockSize,
    changeMode,
    clearMask,
    reset,
    detect,
    apply,
    pointer: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onPointerLeave },
  };
};

export type Repairer = ReturnType<typeof useRepairer>;

// 右侧工具栏里的控制项
export const RepairControls: React.FC<{ r: Repairer }> = ({ r }) => {
  const currentMode = MODES.find((item) => item.key === r.mode) || MODES[0];

  return (
    <div className="repairer">
      <div className="repair-toolbar">
        <SegmentedControl
          ariaLabel="修复类型"
          value={r.mode}
          options={MODES.map((item) => ({ value: item.key, label: item.label }))}
          onChange={r.changeMode}
        />
        <div className="repair-tools">
          <SegmentedControl size="sm" ariaLabel="选区工具" value={r.tool} options={TOOL_OPTIONS} onChange={r.setTool} />
          <button type="button" className="ghost-btn" onClick={r.clearMask} disabled={!r.hasMask || r.busy}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
            </svg>
            清除选区
          </button>
        </div>
      </div>

      <div className="repair-options">
        {r.tool === 'brush' && (
          <RangeField label="画笔大小" value={r.brushSize} min={8} max={120} step={2} unit=" px" onChange={r.setBrushSize} />
        )}
        {r.mode === 'mosaic' && (
          <RangeField
            label="马赛克块大小"
            value={r.blockSize}
            min={MIN_BLOCK}
            max={MAX_BLOCK}
            unit=" px"
            onChange={r.setBlockSize}
            action={
              <button type="button" className="rf-action" onClick={r.detect} disabled={!r.hasMask || r.busy}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="6.5" />
                  <path d="M20.5 20.5l-4.6-4.6" />
                </svg>
                自动检测
              </button>
            }
          />
        )}
      </div>

      <div className="repair-footer">
        <div className="repair-tip">
          {r.mode === 'watermark'
            ? '在左侧图片上用画笔或框选盖住水印，边缘多涂一点效果更好。适合背景简单的小面积水印。'
            : '在左侧图片上框选马赛克区域后点击处理。只能把方块还原成平滑过渡，无法找回被遮挡的真实内容。'}
        </div>
        <button type="button" className="btn-green repair-apply" onClick={r.apply} disabled={!r.hasMask || r.busy}>
          {r.busy ? '处理中...' : currentMode.action}
        </button>
      </div>

      {r.message && <div className={r.message.type === 'error' ? 'error-message' : 'repair-info'}>{r.message.text}</div>}
    </div>
  );
};

// 左侧舞台里的涂抹层：图片 + 遮罩画布 + 画笔圆圈 / 框选草稿
export const RepairStage: React.FC<{ r: Repairer; src: string }> = ({ r, src }) => {
  const draftStyle = r.draft
    ? {
      left: Math.min(r.draft.x1, r.draft.x2),
      top: Math.min(r.draft.y1, r.draft.y2),
      width: Math.abs(r.draft.x2 - r.draft.x1),
      height: Math.abs(r.draft.y2 - r.draft.y1),
    }
    : undefined;

  return (
    <div className="repair-stage">
      <img className="cropper-image" src={src} alt="待修复图片" draggable={false} />
      <canvas
        ref={r.maskRef}
        className={`repair-mask ${r.tool === 'rect' ? 'rect' : ''}`}
        width={r.maskSize.width}
        height={r.maskSize.height}
        {...r.pointer}
      />
      {draftStyle && <div className="repair-draft" style={draftStyle} />}
      {r.tool === 'brush' && <div ref={r.ringRef} className="repair-ring" style={{ width: r.brushSize, height: r.brushSize }} />}
    </div>
  );
};
