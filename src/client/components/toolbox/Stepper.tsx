import React from 'react';
import '../../styles/components/ImageControls.css';

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (value: number) => void;
}

// 紧凑的 − 数值 ＋ 步进器，一行就能调一个小范围的整数
const Stepper: React.FC<StepperProps> = ({ label, value, min, max, unit = '', onChange }) => (
  <div className="stepper" role="group" aria-label={label}>
    <button type="button" className="stepper-btn" aria-label={`${label}减一`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
        <path d="M5 12h14" />
      </svg>
    </button>
    <span className="stepper-value" aria-live="polite">
      {value}
      {unit && <small>{unit}</small>}
    </span>
    <button type="button" className="stepper-btn" aria-label={`${label}加一`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>
  </div>
);

export default Stepper;
