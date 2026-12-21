import React from 'react';
import '../../styles/components/ImageControls.css';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  title?: string; // 悬停提示，常用来说明为什么不可用
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'md' | 'sm';
  ariaLabel: string;
}

// 选项等宽，白色滑块在选项之间平移
function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  ariaLabel,
}: SegmentedControlProps<T>) {
  const index = Math.max(
    0,
    options.findIndex((item) => item.value === value)
  );
  const style = { '--seg-n': options.length, '--seg-i': index } as React.CSSProperties;

  return (
    <div className={`seg seg-${size}`} role="tablist" aria-label={ariaLabel} style={style}>
      <span className="seg-thumb" aria-hidden="true" />
      {options.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          aria-selected={item.value === value}
          aria-disabled={item.disabled}
          disabled={item.disabled}
          title={item.title}
          className={`seg-item ${item.value === value ? 'active' : ''}`}
          onClick={() => onChange(item.value)}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}

export default SegmentedControl;
