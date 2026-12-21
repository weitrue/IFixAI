import React, { useId, useRef, useState } from 'react';
import '../../styles/components/ImageDropzone.css';

interface ImageDropzoneProps {
  loading: boolean; // 已选择文件，正在解码
  hasError: boolean; // 上一次选择的文件无法使用
  maxMb: number;
  multiple?: boolean; // 一次接收多张图片
  onPick: () => void; // 打开系统文件选择器
  onFile?: (file: File) => void; // 单图模式：拖入的文件
  onFiles?: (files: File[]) => void; // 多图模式：拖入的文件
}

const FORMATS = ['PNG', 'JPG', 'WebP', 'GIF', 'BMP'];

const isFileDrag = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files');

const ImageDropzone: React.FC<ImageDropzoneProps> = ({
  loading,
  hasError,
  maxMb,
  multiple = false,
  onPick,
  onFile,
  onFiles,
}) => {
  // 页面上可能同时存在多个上传区，渐变 id 必须唯一，否则会引用到隐藏面板里的那一份而无法渲染
  const uid = useId().replace(/:/g, '');
  const brandId = `dz-brand-${uid}`;
  const softId = `dz-soft-${uid}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const depthRef = useRef(0); // dragenter/dragleave 会在子元素间反复触发，用计数避免闪烁
  const [dragging, setDragging] = useState(false);

  // 让聚光灯跟随鼠标
  const track = (clientX: number, clientY: number) => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${clientX - rect.left}px`);
    el.style.setProperty('--my', `${clientY - rect.top}px`);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (loading) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick();
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (loading || !isFileDrag(e)) return;
    e.preventDefault();
    depthRef.current += 1;
    setDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (loading || !isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    track(e.clientX, e.clientY);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(e)) return;
    depthRef.current = Math.max(0, depthRef.current - 1);
    if (depthRef.current === 0) setDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    depthRef.current = 0;
    setDragging(false);
    if (loading) return;
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length === 0) return;
    if (multiple && onFiles) {
      onFiles(dropped);
    } else if (onFile) {
      onFile(dropped[0]);
    }
  };

  const className = ['image-dropzone', dragging ? 'dragging' : '', loading ? 'loading' : '', hasError ? 'has-error' : '']
    .filter(Boolean)
    .join(' ');

  let title = multiple ? '把多张图片拖到这里' : '把图片拖到这里';
  let sub = multiple ? '一次可选多张，之后还能拖动调整顺序' : '或点击下方按钮，从电脑中选择';
  if (loading) {
    title = '正在读取图片…';
    sub = '大图需要几秒钟，请稍候';
  } else if (dragging) {
    title = multiple ? '松开鼠标，导入这些图片' : '松开鼠标，导入图片';
    sub = '支持 PNG、JPG、WebP 等常见格式';
  }

  return (
    <div
      ref={rootRef}
      className={className}
      role="button"
      tabIndex={loading ? -1 : 0}
      aria-busy={loading}
      aria-label="选择或拖入图片"
      onClick={() => {
        if (!loading) onPick();
      }}
      onKeyDown={handleKeyDown}
      onPointerMove={(e) => track(e.clientX, e.clientY)}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <span className="dz-spot" aria-hidden="true" />

      <div className="dz-art" aria-hidden="true">
        {loading ? (
          <span className="dz-spinner" />
        ) : (
          <svg className="dz-svg" viewBox="0 0 120 110" width="120" height="110">
            <defs>
              <linearGradient id={brandId} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#6366f1" />
                <stop offset="1" stopColor="#a855f7" />
              </linearGradient>
              <linearGradient id={softId} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#e0e7ff" />
                <stop offset="1" stopColor="#f3e8ff" />
              </linearGradient>
            </defs>
            <g className="dz-back">
              <rect x="30" y="12" width="64" height="52" rx="11" fill={`url(#${softId})`} stroke={`url(#${brandId})`} strokeOpacity="0.35" />
            </g>
            <g className="dz-front">
              <rect x="16" y="24" width="74" height="60" rx="13" fill="#ffffff" stroke={`url(#${brandId})`} strokeWidth="2" />
              <circle cx="38" cy="46" r="6.5" fill={`url(#${brandId})`} opacity="0.9" />
              <path d="M22 76 L45 55 L59 67 L71 57 L85 70 V76 Z" fill={`url(#${brandId})`} opacity="0.25" />
            </g>
            <g className="dz-badge">
              <circle cx="90" cy="82" r="18" fill={`url(#${brandId})`} stroke="#ffffff" strokeWidth="3" />
              <path
                className="dz-arrow"
                d="M90 90 V75 M83.5 81.5 L90 75 L96.5 81.5"
                stroke="#ffffff"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </g>
          </svg>
        )}
      </div>

      <div className="dz-title">{title}</div>
      <div className="dz-sub">{sub}</div>

      <span className="dz-cta">{multiple ? '选择多张图片' : '选择图片'}</span>

      <div className="dz-chips" aria-hidden="true">
        {FORMATS.map((item) => (
          <span key={item} className="dz-chip">
            {item}
          </span>
        ))}
        <span className="dz-chip dz-chip-muted">≤ {maxMb} MB</span>
      </div>

      <div className="dz-privacy">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
        图片仅在本地处理，不会上传到服务器
      </div>
    </div>
  );
};

export default ImageDropzone;
