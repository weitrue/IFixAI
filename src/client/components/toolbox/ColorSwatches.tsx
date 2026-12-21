import React from 'react';
import '../../styles/components/ImageCollage.css';

interface ColorSwatchesProps {
  value: string; // 十六进制颜色，或 'transparent'
  onChange: (value: string) => void;
  allowTransparent?: boolean;
  label?: string;
}

const PRESET_COLORS = ['#ffffff', '#f3f4f6', '#e0e7ff', '#111827'];

// 预设色板 + 透明 + 自定义取色
const ColorSwatches: React.FC<ColorSwatchesProps> = ({ value, onChange, allowTransparent = true, label = '背景色' }) => {
  const isCustom = value !== 'transparent' && !PRESET_COLORS.includes(value);

  return (
    <div className="swatches" role="radiogroup" aria-label={label}>
      {PRESET_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={`${label} ${color}`}
          className={`swatch ${value === color ? 'active' : ''}`}
          style={{ background: color }}
          onClick={() => onChange(color)}
        />
      ))}
      {allowTransparent && (
        <button
          type="button"
          role="radio"
          aria-checked={value === 'transparent'}
          aria-label="透明背景"
          title="透明"
          className={`swatch swatch-clear ${value === 'transparent' ? 'active' : ''}`}
          onClick={() => onChange('transparent')}
        />
      )}
      <label className={`swatch swatch-custom ${isCustom ? 'active' : ''}`} style={isCustom ? { background: value } : undefined} title="自定义颜色">
        <input
          type="color"
          aria-label={`自定义${label}`}
          value={isCustom ? value : '#6366f1'}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
    </div>
  );
};

export default ColorSwatches;
