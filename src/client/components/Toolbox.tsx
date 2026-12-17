import React, { useEffect, useState } from 'react';
import { readUrlChoice, writeUrlParam } from '../utils/urlState';
import TextConverter from './toolbox/TextConverter';
import JSONFormatter from './toolbox/JSONFormatter';
import CodeFormatter from './toolbox/CodeFormatter';
import ImageStudio from './toolbox/ImageStudio';
import ImageToVideo from './toolbox/ImageToVideo';
import VideoResolver from './toolbox/VideoResolver';
import '../styles/components/Toolbox.css';

interface ToolboxProps {
  onClose: () => void;
}

// 已经有页面的工具；地址栏里的 tool 参数只接受这些值
const IMPLEMENTED_TOOLS = ['text-converter', 'json-formatter', 'code-formatter', 'image-processor', 'image-to-video', 'video-resolver'] as const;

const Toolbox: React.FC<ToolboxProps> = ({ onClose }) => {
  const [selectedTool, setSelectedTool] = useState<string | null>(() => readUrlChoice('tool', IMPLEMENTED_TOOLS));

  // 选中的工具写进地址栏，刷新后停留在当前工具；回到工具列表时移除
  useEffect(() => {
    writeUrlParam('tool', selectedTool);
    // mode、lang 分别属于图片处理和代码格式化，其他情况下残留的值没有意义
    if (selectedTool !== 'image-processor') writeUrlParam('mode', null);
    if (selectedTool !== 'code-formatter') writeUrlParam('lang', null);
  }, [selectedTool]);

  // 离开工具箱（关闭、切到对话等）时清掉 tool 参数
  useEffect(
    () => () => {
      writeUrlParam('tool', null);
    },
    []
  );

  const tools = [
    {
      id: 'text-converter',
      name: '文本转换',
      icon: '📝',
      description: '大小写转换、编码转换等',
    },
    {
      id: 'json-formatter',
      name: 'JSON 格式化',
      icon: '📄',
      description: 'JSON 编码处理、验证等',
    },
    {
      id: 'code-formatter',
      name: '代码格式化',
      icon: '💻',
      description: '格式化各种编程语言代码',
    },
    {
      id: 'image-processor',
      name: '图片处理',
      icon: '🖼️',
      description: '压缩、格式转换、裁剪、多图拼图',
    },
    {
      id: 'image-to-video',
      name: '图片转视频',
      icon: '🎬',
      description: '多张图片合成短视频，适合漫画、相册',
    },
    {
      id: 'video-resolver',
      name: '视频地址解析',
      icon: '🔗',
      description: '粘贴抖音分享链接，解析视频直链',
    },
  ];

  const handleToolClick = (toolId: string) => {
    setSelectedTool(toolId);
  };

  const handleBack = () => {
    setSelectedTool(null);
  };

  // 如果选择了工具，显示对应的工具页面
  if (selectedTool === 'text-converter') {
    return (
      <div className="toolbox">
        <div className="toolbox-header">
          <button className="back-button" onClick={handleBack}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
            <span>返回</span>
          </button>
          <button className="close-button" onClick={onClose}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div className="toolbox-tool-content">
          <TextConverter />
        </div>
      </div>
    );
  }

  if (selectedTool === 'json-formatter') {
    return (
      <div className="toolbox">
        <div className="toolbox-header">
          <button className="back-button" onClick={handleBack}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
            <span>返回</span>
          </button>
          <button className="close-button" onClick={onClose}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div className="toolbox-tool-content">
          <JSONFormatter />
        </div>
      </div>
    );
  }

  if (selectedTool === 'code-formatter') {
    return (
      <div className="toolbox">
        <div className="toolbox-header">
          <button className="back-button" onClick={handleBack}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
            <span>返回</span>
          </button>
          <button className="close-button" onClick={onClose}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div className="toolbox-tool-content">
          <CodeFormatter />
        </div>
      </div>
    );
  }

  if (selectedTool === 'image-processor') {
    return (
      <div className="toolbox">
        <div className="toolbox-header">
          <button className="back-button" onClick={handleBack}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
            <span>返回</span>
          </button>
          <button className="close-button" onClick={onClose}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div className="toolbox-tool-content">
          <ImageStudio />
        </div>
      </div>
    );
  }

  if (selectedTool === 'image-to-video') {
    return (
      <div className="toolbox">
        <div className="toolbox-header">
          <button className="back-button" onClick={handleBack}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
            <span>返回</span>
          </button>
          <button className="close-button" onClick={onClose}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div className="toolbox-tool-content">
          <ImageToVideo />
        </div>
      </div>
    );
  }

  if (selectedTool === 'video-resolver') {
    return (
      <div className="toolbox">
        <div className="toolbox-header">
          <button className="back-button" onClick={handleBack}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
            <span>返回</span>
          </button>
          <button className="close-button" onClick={onClose}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div className="toolbox-tool-content">
          <VideoResolver />
        </div>
      </div>
    );
  }

  return (
    <div className="toolbox">
      <div className="toolbox-header">
        <h2>Gems</h2>
        <button className="close-button" onClick={onClose}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>

      <div className="toolbox-content">
        <p className="toolbox-description">
          这里提供各种实用工具，帮助您更高效地完成工作
        </p>

        <div className="tools-grid">
          {tools.map((tool) => (
            <div
              key={tool.id}
              className={`tool-item tool-item-${tool.id}`}
              onClick={() => handleToolClick(tool.id)}
            >
              <div className="tool-background"></div>
              <div className="tool-icon">{tool.icon}</div>
              <div className="tool-info">
                <h3 className="tool-name">{tool.name}</h3>
                <p className="tool-description">{tool.description}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default Toolbox;

