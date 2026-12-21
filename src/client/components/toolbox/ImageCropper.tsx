import React, { useEffect, useRef, useState } from 'react';
import { CropRect, ResizeHandle, moveRect, resizeRect } from './imageUtils';

interface ImageCropperProps {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  enabled: boolean;
  rect: CropRect | null;
  ratio: number | null; // 锁定的宽高比，null 为自由裁剪
  onChange: (rect: CropRect) => void;
}

type DragKind = 'move' | ResizeHandle;

interface DragState {
  kind: DragKind;
  startX: number;
  startY: number;
  start: CropRect;
}

const ALL_HANDLES: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CORNER_HANDLES: ResizeHandle[] = ['nw', 'ne', 'se', 'sw'];

const ImageCropper: React.FC<ImageCropperProps> = ({
  src,
  naturalWidth,
  naturalHeight,
  enabled,
  rect,
  ratio,
  onChange,
}) => {
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [scale, setScale] = useState(1);

  // 图片显示尺寸随容器变化，选区需要按显示比例换算
  useEffect(() => {
    const img = imgRef.current;
    if (!img || !naturalWidth) return;

    const update = () => {
      if (img.clientWidth > 0) {
        setScale(img.clientWidth / naturalWidth);
      }
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(img);
    return () => observer.disconnect();
  }, [naturalWidth, src]);

  const bind = (kind: DragKind) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (!rect) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind,
        startX: e.clientX,
        startY: e.clientY,
        start: rect,
      };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.kind !== kind || scale <= 0) return;
      const dx = (e.clientX - drag.startX) / scale;
      const dy = (e.clientY - drag.startY) / scale;
      if (drag.kind === 'move') {
        onChange(moveRect(drag.start, dx, dy, naturalWidth, naturalHeight));
      } else {
        onChange(resizeRect(drag.start, drag.kind, dx, dy, ratio, naturalWidth, naturalHeight));
      }
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    },
    onPointerCancel: () => {
      dragRef.current = null;
    },
  });

  const handles = ratio ? CORNER_HANDLES : ALL_HANDLES;

  return (
    <div className="cropper-stage">
      <img ref={imgRef} className="cropper-image" src={src} alt="待处理图片" draggable={false} />
      {enabled && rect && (
        <div className="cropper-mask">
          <div
            className="cropper-box"
            style={{
              left: rect.x * scale,
              top: rect.y * scale,
              width: rect.w * scale,
              height: rect.h * scale,
            }}
            {...bind('move')}
          >
            <span className="cropper-grid cropper-grid-v1" />
            <span className="cropper-grid cropper-grid-v2" />
            <span className="cropper-grid cropper-grid-h1" />
            <span className="cropper-grid cropper-grid-h2" />
            {handles.map((handle) => (
              <span key={handle} className={`cropper-handle cropper-handle-${handle}`} {...bind(handle)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default ImageCropper;
