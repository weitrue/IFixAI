import React, { useRef, useState } from 'react';

interface ImageCompareProps {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
}

const clampPercent = (value: number): number => Math.min(100, Math.max(0, value));

// 原图与结果的左右滑动对比：分割线左边是原图，右边是结果
const ImageCompare: React.FC<ImageCompareProps> = ({ beforeUrl, afterUrl, beforeLabel = '原图', afterLabel = '结果' }) => {
  const [position, setPosition] = useState(50);
  const boxRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const moveTo = (clientX: number) => {
    const box = boxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0) return;
    setPosition(clampPercent(((clientX - rect.left) / rect.width) * 100));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') setPosition((value) => clampPercent(value - step));
    else if (e.key === 'ArrowRight') setPosition((value) => clampPercent(value + step));
    else if (e.key === 'Home') setPosition(0);
    else if (e.key === 'End') setPosition(100);
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={boxRef}
      className="cmp"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        draggingRef.current = true;
        moveTo(e.clientX);
      }}
      onPointerMove={(e) => {
        if (draggingRef.current) moveTo(e.clientX);
      }}
      onPointerUp={(e) => {
        draggingRef.current = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
    >
      <img className="cmp-img" src={beforeUrl} alt={beforeLabel} draggable={false} />
      <img
        className="cmp-img cmp-after"
        src={afterUrl}
        alt={afterLabel}
        draggable={false}
        style={{ clipPath: `inset(0 0 0 ${position}%)` }}
      />
      <span className="cmp-tag cmp-tag-before" style={{ opacity: position < 12 ? 0 : 1 }}>
        {beforeLabel}
      </span>
      <span className="cmp-tag cmp-tag-after" style={{ opacity: position > 88 ? 0 : 1 }}>
        {afterLabel}
      </span>
      <div className="cmp-line" style={{ left: `${position}%` }}>
        <button
          type="button"
          className="cmp-handle"
          role="slider"
          aria-label="拖动对比原图与结果"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(position)}
          onKeyDown={handleKeyDown}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M8 7l-5 5 5 5M16 7l5 5-5 5" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default ImageCompare;
