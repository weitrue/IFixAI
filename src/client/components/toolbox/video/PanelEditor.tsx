import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './icons';
import { ReadingOrder, Rect, SourceImage } from './model';
import { bandsFromCuts, cutsFromRects, detectPanels } from './panels';

interface PanelEditorProps {
  image: SourceImage;
  rects: Rect[]; // 当前分格（按镜头顺序）
  order: ReadingOrder;
  onApply: (rects: Rect[]) => void;
  onClose: () => void;
}

const STAGE_WIDTH = 400;
const MIN_GAP = 0.01; // 两条分割线至少相隔图高的 1%

// 手动分格：点击图片添加分割线，拖动调整，× 删除；自动识别的结果可在此基础上修改
const PanelEditor: React.FC<PanelEditorProps> = ({ image, rects, order, onApply, onClose }) => {
  const [cuts, setCuts] = useState<number[]>(() => cutsFromRects(rects));
  // 未手动改动前沿用识别出的格子（可能含同一行的多格）；一旦改动，按分割线重新切成横条
  const [preset, setPreset] = useState<Rect[] | null>(rects);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<number | null>(null);

  const w = Math.min(STAGE_WIDTH, image.preview.width);
  const h = (image.preview.height / image.preview.width) * w;
  const result = useMemo(() => preset ?? bandsFromCuts(image.preview, cuts), [preset, cuts, image]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const yAt = (clientY: number): number => {
    const stage = stageRef.current;
    if (!stage) return 0;
    const rect = stage.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
  };

  const edit = (next: number[]) => {
    setPreset(null);
    setCuts(next);
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.vm-cut')) return;
    const y = yAt(e.clientY);
    if (y < MIN_GAP || y > 1 - MIN_GAP || cuts.some((c) => Math.abs(c - y) < MIN_GAP)) return;
    edit([...cuts, y].sort((a, b) => a - b));
  };

  const handleLineDown = (index: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = index;
  };

  const handleLineMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const index = dragRef.current;
    if (index === null) return;
    const lo = (cuts[index - 1] ?? 0) + MIN_GAP;
    const hi = (cuts[index + 1] ?? 1) - MIN_GAP;
    const next = cuts.slice();
    next[index] = Math.min(hi, Math.max(lo, yAt(e.clientY)));
    edit(next);
  };

  const handleLineUp = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const autoDetect = () => {
    const detected = detectPanels(image.preview, order);
    setPreset(detected);
    setCuts(cutsFromRects(detected));
  };

  return (
    <div className="vm-modal-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="vm-modal vm-split-modal" role="dialog" aria-modal="true" aria-label="调整分格">
        <div className="vm-modal-head">
          <div>
            <h3>调整分格</h3>
            <p>{image.name} · 点击图片添加分割线，拖动调整位置</p>
          </div>
          <button type="button" className="vm-icon-btn" aria-label="关闭" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>

        <div className="vm-split-body">
          <div className="vm-split-scroll">
            <div className="vm-split-stage" ref={stageRef} style={{ width: w, height: h }} onClick={handleStageClick}>
              <img src={image.url} alt={image.name} draggable={false} />
              {result.map((r, i) => (
                <span
                  key={`r-${i}`}
                  className="vm-split-rect"
                  style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
                >
                  <b>{i + 1}</b>
                </span>
              ))}
              {cuts.map((c, i) => (
                <div
                  key={`c-${i}`}
                  className="vm-cut"
                  style={{ top: `${c * 100}%` }}
                  onPointerDown={handleLineDown(i)}
                  onPointerMove={handleLineMove}
                  onPointerUp={handleLineUp}
                  onPointerCancel={handleLineUp}
                >
                  <span className="vm-cut-grip" aria-hidden="true" />
                  <button type="button" aria-label="删除这条分割线" onClick={() => edit(cuts.filter((_, k) => k !== i))}>
                    <Icon name="close" size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <aside className="vm-split-side">
            <div className="vm-split-count">
              <strong>{result.length}</strong>
              <span>个镜头</span>
            </div>
            <button type="button" className="ghost-btn vm-block-btn" onClick={autoDetect}>
              <Icon name="split" size={16} />
              自动识别
            </button>
            <button type="button" className="ghost-btn vm-block-btn" onClick={() => edit([])}>
              不分格（整张一个镜头）
            </button>
            <ul className="vm-split-tips">
              <li>点击图片空白处添加分割线</li>
              <li>拖动分割线微调，点 × 删除</li>
              <li>每段会自动去掉四周留白</li>
              <li>应用后这张图的镜头会重新生成，字幕按顺序保留</li>
            </ul>
          </aside>
        </div>

        <div className="vm-modal-foot">
          <button type="button" className="ghost-btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="vm-primary" onClick={() => onApply(result)}>
            应用 {result.length} 个镜头
          </button>
        </div>
      </div>
    </div>
  );
};

export default PanelEditor;
