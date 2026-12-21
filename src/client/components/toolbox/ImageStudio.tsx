import React, { useEffect, useState } from 'react';
import { readUrlChoice, writeUrlParam } from '../../utils/urlState';
import ImageCollage from './ImageCollage';
import ImageProcessor from './ImageProcessor';
import ImageSplit from './ImageSplit';
import SegmentedControl, { SegmentedOption } from './SegmentedControl';
import '../../styles/components/JSONFormatter.css';
import '../../styles/components/ImageProcessor.css';
import '../../styles/components/ImageCollage.css';

type StudioMode = 'single' | 'collage' | 'split';

const iconProps = {
  width: 14,
  height: 14,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

const MODE_OPTIONS: SegmentedOption<StudioMode>[] = [
  {
    value: 'single',
    label: '单图处理',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <circle cx="9" cy="10" r="1.6" />
        <path d="M21 16l-5-5-8 9" />
      </svg>
    ),
  },
  {
    value: 'collage',
    label: '多图拼图',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="3" width="7.5" height="7.5" rx="1.8" />
        <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.8" />
        <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.8" />
        <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.8" />
      </svg>
    ),
  },
  {
    value: 'split',
    label: '切图',
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <path d="M9 3v18M15 3v18M3 9h18M3 15h18" />
      </svg>
    ),
  },
];

// 图片处理入口：三个面板同时挂载，切换时各自的状态都会保留
const STUDIO_MODES: readonly StudioMode[] = ['single', 'collage', 'split'];

const ImageStudio: React.FC = () => {
  const [mode, setMode] = useState<StudioMode>(() => readUrlChoice('mode', STUDIO_MODES) ?? 'single');

  // 当前模式写进地址栏，刷新后停留在同一个模式；离开图片处理时清掉
  useEffect(() => {
    writeUrlParam('mode', mode);
  }, [mode]);

  useEffect(
    () => () => {
      writeUrlParam('mode', null);
    },
    []
  );

  return (
    <div className="json-formatter image-processor">
      <div className="formatter-content">
        <div className="formatter-title-section studio-head">
          <h2>图片处理</h2>
          <SegmentedControl ariaLabel="处理方式" value={mode} options={MODE_OPTIONS} onChange={setMode} />
        </div>

        <div className="studio-pane" hidden={mode !== 'single'}>
          <ImageProcessor />
        </div>
        <div className="studio-pane" hidden={mode !== 'collage'}>
          <ImageCollage />
        </div>
        <div className="studio-pane" hidden={mode !== 'split'}>
          <ImageSplit />
        </div>
      </div>
    </div>
  );
};

export default ImageStudio;
