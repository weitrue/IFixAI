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

  // 精选工具：彩色渐变大卡（双列），用 gradient 控制配色，tag 是右上角分类标签
  const featuredTools = [
    {
      id: 'image-processor',
      name: '图片处理',
      icon: '🖼️',
      description: '压缩、格式转换、裁剪、多图拼图',
      tag: '图像',
      gradient: 'linear-gradient(135deg, #4f7cff 0%, #6a5cff 100%)',
    },
    {
      id: 'image-to-video',
      name: '图片转视频',
      icon: '🎬',
      description: '多张图片合成短视频，适合漫画、相册',
      tag: '视频',
      gradient: 'linear-gradient(135deg, #ff5f8f 0%, #a24bff 100%)',
    },
  ];

  // 普通工具：按分区展示，白底卡 + 圆形彩色图标底（color 控制图标圆底色）
  const toolGroups = [
    {
      title: '文本与代码',
      items: [
        { id: 'text-converter', name: '文本转换', icon: '📝', description: '大小写转换、编码转换等', color: '#7c5cff' },
        { id: 'code-formatter', name: '代码格式化', icon: '💻', description: '格式化各种编程语言代码', color: '#12b886' },
        { id: 'json-formatter', name: 'JSON 格式化', icon: '📄', description: 'JSON 编码处理、验证等', color: '#3b82f6' },
      ],
    },
    {
      title: '视频工具',
      items: [
        { id: 'video-resolver', name: '视频地址解析', icon: '🔗', description: '粘贴抖音分享链接，解析视频直链', color: '#f97316' },
      ],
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
        {/* 精选：彩色渐变大卡 */}
        <section className="gems-section">
          <h3 className="gems-section-title">精选</h3>
          <div className="gems-featured-grid">
            {featuredTools.map((tool) => (
              <button
                key={tool.id}
                type="button"
                className="gems-featured-card"
                style={{ background: tool.gradient }}
                onClick={() => handleToolClick(tool.id)}
              >
                <span className="gems-featured-tag">{tool.tag}</span>
                <span className="gems-featured-icon">{tool.icon}</span>
                <span className="gems-featured-body">
                  <span className="gems-featured-name">{tool.name}</span>
                  <span className="gems-featured-desc">{tool.description}</span>
                </span>
                <span className="gems-arrow" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                    <polyline points="12 5 19 12 12 19"></polyline>
                  </svg>
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* 分组：白底卡 + 圆形彩色图标 */}
        {toolGroups.map((group) => (
          <section className="gems-section" key={group.title}>
            <h3 className="gems-section-title">{group.title}</h3>
            <div className="gems-card-grid">
              {group.items.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  className="gems-card"
                  onClick={() => handleToolClick(tool.id)}
                >
                  <span className="gems-card-icon" style={{ background: tool.color }}>
                    {tool.icon}
                  </span>
                  <span className="gems-card-body">
                    <span className="gems-card-name">{tool.name}</span>
                    <span className="gems-card-desc">{tool.description}</span>
                  </span>
                  <span className="gems-arrow gems-arrow-muted" aria-hidden="true">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="5" y1="12" x2="19" y2="12"></line>
                      <polyline points="12 5 19 12 12 19"></polyline>
                    </svg>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};

export default Toolbox;

