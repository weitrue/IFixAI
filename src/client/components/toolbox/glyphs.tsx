import React from 'react';

export interface GlyphRect {
  x: number;
  y: number;
  w: number;
  h: number;
  ghost?: boolean; // 虚线空位，表示“可自定义”
}

// 版式示意图：在 40x40 的画布里画出各格的位置
export const gridGlyph = (cols: number, rows: number): GlyphRect[] => {
  const gap = cols * rows > 9 ? 2 : 2.5;
  const size = 36;
  const w = (size - (cols - 1) * gap) / cols;
  const h = (size - (rows - 1) * gap) / rows;
  const list: GlyphRect[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      list.push({ x: 2 + c * (w + gap), y: 2 + r * (h + gap), w, h });
    }
  }
  return list;
};

export const GlyphIcon: React.FC<{ glyph: GlyphRect[] }> = ({ glyph }) => (
  <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
    {glyph.map((rect, i) => (
      <rect
        key={i}
        className={rect.ghost ? 'ghost' : undefined}
        x={rect.x}
        y={rect.y}
        width={rect.w}
        height={rect.h}
        rx="2.2"
      />
    ))}
  </svg>
);
