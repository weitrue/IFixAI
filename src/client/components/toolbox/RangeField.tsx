import React from 'react';
import '../../styles/components/ImageControls.css';

interface RangeFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  valueText?: string; // 覆盖右侧数值文案，例如“无损”
  disabled?: boolean;
  action?: React.ReactNode; // 标题行右侧的操作，例如“自动检测”
  hint?: string;
  className?: string;
  onChange: (value: number) => void;
}

// 标题行 + 数值胶囊 + 渐变进度滑块
const RangeField: React.FC<RangeFieldProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  valueText,
  disabled = false,
  action,
  hint,
  className = '',
  onChange,
}) => {
  const percent = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const style = { '--rf-pct': `${percent}%` } as React.CSSProperties;

  return (
    <div className={`range-field ${disabled ? 'disabled' : ''} ${className}`}>
      <div className="rf-head">
        <span className="rf-label">{label}</span>
        <span className="rf-right">
          {action}
          <span className="rf-value">{valueText ?? `${value}${unit}`}</span>
        </span>
      </div>
      <input
        className="rf-slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        style={style}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <div className="rf-hint">{hint}</div>}
    </div>
  );
};

export default RangeField;
