import React from 'react';

// 样式在 ImageWorkbench.css 里，由使用它的页面引入

interface ToolSectionProps<T extends string> {
  id: T;
  title: string;
  summary: string;
  icon: React.ReactNode;
  active: T;
  onSelect: (id: T) => void;
  children: React.ReactNode;
}

// 折叠面板：一次只展开一个，展开哪个，左侧舞台就切换成对应的操作层
function ToolSection<T extends string>({ id, title, summary, icon, active, onSelect, children }: ToolSectionProps<T>) {
  const open = active === id;
  return (
    <div className={`acc ${open ? 'open' : ''}`}>
      <button type="button" className="acc-head" aria-expanded={open} onClick={() => onSelect(id)}>
        <span className="acc-icon">{icon}</span>
        <span className="acc-titles">
          <span className="acc-title">{title}</span>
          <span className="acc-summary">{summary}</span>
        </span>
        <svg className="acc-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && <div className="acc-body">{children}</div>}
    </div>
  );
}

export default ToolSection;
