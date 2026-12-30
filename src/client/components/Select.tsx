import React, { useEffect, useId, useRef, useState } from 'react';
import '../styles/components/Select.css';

export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

interface SelectProps<T extends string> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  /** 可选：按钮的无障碍标签 */
  ariaLabel?: string;
}

/**
 * 自定义下拉选择器，替代原生 <select>。
 * 原生 select 展开后的列表由系统绘制、无法定制样式；这里用按钮 + 浮层实现，样式完全可控。
 * 交互：点击展开/收起、点击外部关闭、Esc 关闭、上下键移动高亮、回车/空格选中、Home/End 跳转。
 */
function Select<T extends string>({ value, options, onChange, ariaLabel }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  // 键盘导航时的高亮项下标；-1 表示无
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listboxId = useId();

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  // 点击组件外部时关闭浮层
  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [open]);

  // 打开时把高亮定位到当前选中项，并让选中项滚动到可见
  useEffect(() => {
    if (open) {
      const start = selectedIndex >= 0 ? selectedIndex : 0;
      setActiveIndex(start);
      requestAnimationFrame(() => {
        const el = listRef.current?.children[start] as HTMLElement | undefined;
        el?.scrollIntoView({ block: 'nearest' });
      });
    }
  }, [open, selectedIndex]);

  const commit = (index: number) => {
    const opt = options[index];
    if (opt) onChange(opt.value);
    setOpen(false);
  };

  const moveActive = (delta: number) => {
    setActiveIndex((prev) => {
      const next = Math.min(options.length - 1, Math.max(0, (prev < 0 ? selectedIndex : prev) + delta));
      requestAnimationFrame(() => {
        const el = listRef.current?.children[next] as HTMLElement | undefined;
        el?.scrollIntoView({ block: 'nearest' });
      });
      return next;
    });
  };

  const onButtonKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        e.preventDefault();
        if (!open) {
          setOpen(true);
        } else {
          moveActive(e.key === 'ArrowDown' ? 1 : -1);
        }
        break;
      case 'Home':
        if (open) { e.preventDefault(); setActiveIndex(0); }
        break;
      case 'End':
        if (open) { e.preventDefault(); setActiveIndex(options.length - 1); }
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (open) commit(activeIndex);
        else setOpen(true);
        break;
      case 'Escape':
        if (open) { e.preventDefault(); setOpen(false); }
        break;
    }
  };

  return (
    <div className="ui-select" ref={rootRef}>
      <button
        type="button"
        className={`ui-select-trigger ${open ? 'open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onButtonKeyDown}
      >
        <span className="ui-select-value">{selected?.label ?? ''}</span>
        <svg className="ui-select-arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </button>

      {open && (
        <ul
          className="ui-select-menu"
          role="listbox"
          id={listboxId}
          ref={listRef}
          tabIndex={-1}
        >
          {options.map((opt, index) => (
            <li
              key={opt.value}
              role="option"
              aria-selected={opt.value === value}
              className={`ui-select-option ${index === activeIndex ? 'active' : ''} ${opt.value === value ? 'selected' : ''}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => commit(index)}
            >
              <span className="ui-select-option-label">{opt.label}</span>
              {opt.value === value && (
                <svg className="ui-select-check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                  <polyline points="20 6 9 17 4 12"></polyline>
                </svg>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default Select;
