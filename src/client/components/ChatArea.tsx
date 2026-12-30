import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { AGENT_ORDER, AgentType, Conversation, Message } from '../types';
import MarkdownRenderer from './MarkdownRenderer';
import Select from './Select';
import { api, apiFetch } from '../utils/api';
import { extractData } from '../utils/response';
import '../styles/components/ChatArea.css';

// 原生支持文生图/改图的提供方。与服务端图像能力对齐；其余模型（deepseek 等）不展示图像入口。
const IMAGE_GEN_AGENTS: AgentType[] = ['qwen', 'gemini'];

// 聊天里支持“看图”的提供方（后端聊天流会把图片传给模型）。
// deepseek/gpt/cursor 走 OpenAI 兼容接口（openai_compat 的 buildCompatMessages 会转发图片），
// gemini/claude 各自实现里也处理了图片；只有 qwen 的聊天接口不带图（其识图走独立的 recognize 接口），故排除。
const VISION_AGENTS: AgentType[] = ['deepseek', 'gemini', 'claude', 'gpt', 'cursor'];

// ImageToolsMenu 是 Tools 按钮下的图像能力下拉菜单（文生图 / 改图）。
// 复用 attach-menu 的视觉风格，只有当前模型支持时才由父组件渲染。
const ImageToolsMenu: React.FC<{ onGenerate: () => void; onEdit: () => void }> = ({ onGenerate, onEdit }) => (
  <div className="attach-menu tools-menu">
    <button className="attach-menu-item" onClick={onGenerate} type="button">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8L19 13M15 9h0M17.8 6.2L19 5M3 21l9-9M12.2 6.2L11 5"></path>
      </svg>
      <span>AI 生成图片</span>
    </button>
    <button className="attach-menu-item" onClick={onEdit} type="button">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 20h9"></path>
        <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
      </svg>
      <span>AI 改图</span>
    </button>
  </div>
);

// ImageToolDialog 是文生图/改图的弹窗。调用服务端固定接口，结果经 onResult 作为消息插入对话流。
const ImageToolDialog: React.FC<{
  mode: 'generate' | 'edit';
  agentType: AgentType;
  onClose: () => void;
  onResult: (message: string, imageUrl: string) => void;
}> = ({ mode, agentType, onClose, onResult }) => {
  const [prompt, setPrompt] = useState('');
  const [baseImage, setBaseImage] = useState<string | null>(null); // 改图底图，data URL
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  // 弹窗打开时屏蔽聊天输入框的全局回车，Esc 关闭
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [loading, onClose]);

  const pickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) {
      setError('请选择图片文件');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => setBaseImage(reader.result as string);
    reader.readAsDataURL(file);
  };

  const submit = async () => {
    setError('');
    if (!prompt.trim()) {
      setError(mode === 'generate' ? '请输入图片描述' : '请输入修改指令');
      return;
    }
    if (mode === 'edit' && !baseImage) {
      setError('请先选择要修改的底图');
      return;
    }
    setLoading(true);
    try {
      const endpoint = mode === 'generate' ? 'api/image/generate' : 'api/image/edit';
      const body =
        mode === 'generate'
          ? { prompt: prompt.trim(), agentType }
          : { imageData: baseImage, instruction: prompt.trim(), agentType };
      const response = await apiFetch(api(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result?.message || '请求失败，请重试');
        return;
      }
      const data = extractData(result);
      const imageUrl = mode === 'generate' ? data?.image : data?.result;
      if (!imageUrl) {
        setError('未返回图片，请重试');
        return;
      }
      const msg = mode === 'generate' ? `🎨 已生成图片：${prompt.trim()}` : `🖌️ 已完成改图：${prompt.trim()}`;
      onResult(msg, imageUrl);
    } catch (err: any) {
      setError(err?.message || '网络错误，请重试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="image-tool-overlay" onMouseDown={() => !loading && onClose()}>
      <div className="image-tool-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <div className="image-tool-header">
          <span>{mode === 'generate' ? 'AI 生成图片' : 'AI 改图'}</span>
          <button className="image-tool-close" onClick={onClose} disabled={loading} type="button" aria-label="关闭">
            ×
          </button>
        </div>

        {mode === 'edit' && (
          <div className="image-tool-base">
            {baseImage ? (
              <img src={baseImage} alt="底图预览" className="image-tool-thumb" />
            ) : (
              <button className="image-tool-pick" onClick={() => fileRef.current?.click()} type="button">
                选择底图
              </button>
            )}
            {baseImage && (
              <button className="image-tool-repick" onClick={() => fileRef.current?.click()} type="button">
                更换
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={pickImage} />
          </div>
        )}

        <textarea
          className="image-tool-input"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={
            mode === 'generate'
              ? '描述你想生成的画面，例如：夕阳下的海边小屋，水彩风格'
              : '描述想怎么改，例如：把背景换成星空'
          }
          rows={3}
          autoFocus
        />

        {error && <div className="image-tool-error">{error}</div>}

        <div className="image-tool-footer">
          <button className="image-tool-cancel" onClick={onClose} disabled={loading} type="button">
            取消
          </button>
          <button className="image-tool-submit" onClick={submit} disabled={loading} type="button">
            {loading ? '生成中…' : mode === 'generate' ? '生成' : '改图'}
          </button>
        </div>
      </div>
    </div>
  );
};

// 提供方展示名，用于 AI 消息的角色标识
const AGENT_LABELS: Record<string, string> = {
  gemini: 'Gemini',
  claude: 'Claude',
  qwen: 'Qwen',
  gpt: 'GPT',
  cursor: 'Cursor',
  deepseek: 'DeepSeek',
  aion: 'Aion Labs',
  cohere: 'Cohere',
};

// 品牌标识图标（渐变 ✦），AI 消息头像和欢迎语共用
const BrandMark: React.FC<{ size?: number }> = ({ size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="brand-mark" aria-hidden="true">
    <path
      d="M12 2l1.8 5.7a4 4 0 0 0 2.5 2.5L22 12l-5.7 1.8a4 4 0 0 0-2.5 2.5L12 22l-1.8-5.7a4 4 0 0 0-2.5-2.5L2 12l5.7-1.8a4 4 0 0 0 2.5-2.5L12 2z"
      fill="url(#brandGrad)"
    />
    <defs>
      <linearGradient id="brandGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
        <stop stopColor="#6366f1" />
        <stop offset="1" stopColor="#a855f7" />
      </linearGradient>
    </defs>
  </svg>
);

// MessageItem 渲染单条消息：头像/名称、气泡、悬停操作条（复制/重新生成/编辑重发）、悬停时间戳。
const MessageItem: React.FC<{
  message: Message;
  agentLabel: string;
  isLastAssistant: boolean;
  isStreaming: boolean;
  formatTime: (t: number) => string;
  onRegenerate?: () => void;
  onEditResend?: (id: string, content: string) => void;
  onResend?: (content: string) => void;
}> = ({ message, agentLabel, isLastAssistant, isStreaming, formatTime, onRegenerate, onEditResend, onResend }) => {
  const isUser = message.role === 'user';
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  // 该 AI 消息是否正在流式输出（最后一条 assistant 且全局处于流式中）
  const streaming = !isUser && isLastAssistant && isStreaming;
  const empty = !isUser && message.content.trim() === '';
  // 思考超过 8 秒时显示“仍在生成”的安慰文案，缓解等待焦虑
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!(empty && streaming)) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [empty, streaming]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 忽略复制失败 */
    }
  };

  return (
    <div className={`msg-row ${isUser ? 'user' : 'assistant'}`}>
      {!isUser && (
        <div className="msg-avatar" aria-hidden="true">
          <BrandMark size={18} />
        </div>
      )}
      <div className="msg-body">
        {!isUser && <div className="msg-name">{agentLabel}</div>}
        {editing ? (
          <div className="msg-edit">
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} autoFocus />
            <div className="msg-edit-actions">
              <button
                type="button"
                className="msg-edit-cancel"
                onClick={() => {
                  setEditing(false);
                  setDraft(message.content);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="msg-edit-send"
                onClick={() => {
                  const text = draft.trim();
                  if (text) {
                    onEditResend?.(message.id, text);
                    setEditing(false);
                  }
                }}
              >
                发送
              </button>
            </div>
          </div>
        ) : (
          <div className={`msg-bubble ${isUser ? 'user' : 'assistant'}`}>
            {message.image_url && <img src={message.image_url} alt="附件" className="msg-image" />}
            {empty && streaming ? (
              <div className="msg-thinking" aria-label="正在思考">
                <div className="msg-typing">
                  <span></span>
                  <span></span>
                  <span></span>
                </div>
                {slow && <div className="msg-thinking-hint">仍在生成，网络较慢…</div>}
              </div>
            ) : (
              <div className="msg-text">
                <MarkdownRenderer content={message.content} isUser={isUser} />
                {streaming && !empty && <span className="msg-cursor" aria-hidden="true" />}
              </div>
            )}
          </div>
        )}
        {!editing && (
          <div className="msg-toolbar">
            <button type="button" className="msg-action" onClick={copy} title="复制">
              {copied ? '已复制' : '复制'}
            </button>
            {isUser && onEditResend && (
              <button type="button" className="msg-action" onClick={() => setEditing(true)} title="编辑并重新发送">
                编辑
              </button>
            )}
            {isUser && onResend && (
              <button type="button" className="msg-action" onClick={() => onResend(message.content)} title="再次发送这条消息">
                重发
              </button>
            )}
            {!isUser && isLastAssistant && onRegenerate && !streaming && (
              <button type="button" className="msg-action" onClick={onRegenerate} title="重新生成">
                重新生成
              </button>
            )}
            <span className="msg-time">{formatTime(message.created_at)}</span>
          </div>
        )}
      </div>
    </div>
  );
};

interface ChatAreaProps {
  conversation: Conversation | null;
  messages: Message[];
  selectedAgent: AgentType;
  selectedModel: string;
  isStreaming?: boolean;
  hasMoreMessages?: boolean;
  loadingMoreMessages?: boolean;
  onLoadMoreMessages?: () => void;
  onSendMessage: (content: string, imageUrl?: string) => void;
  onRegenerate?: () => void;
  onEditResend?: (messageId: string, newContent: string) => void;
  onResend?: (content: string) => void;
  onAgentChange: (agent: AgentType) => void;
  onModelChange: (model: string) => void;
  onCreateConversation: (agentType: AgentType, model?: string) => void;
  connectionStatus: 'connected' | 'disconnected';
  isMobile?: boolean;
  onToggleSidebar?: () => void;
  onOpenToolbox?: () => void;
}

const ChatArea: React.FC<ChatAreaProps> = ({
  conversation,
  messages,
  selectedAgent,
  selectedModel,
  isStreaming = false,
  hasMoreMessages = false,
  loadingMoreMessages = false,
  onLoadMoreMessages,
  onSendMessage,
  onRegenerate,
  onEditResend,
  onResend,
  onAgentChange,
  onModelChange,
  onCreateConversation,
  connectionStatus,
  isMobile = false,
  onToggleSidebar,
  onOpenToolbox,
}) => {
  const [inputValue, setInputValue] = useState('');
  // 输入框（textarea）引用，用于根据内容自适应高度（撑开 / 发送后缩回）
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // 输入框高度上限（像素）：超过后框内部滚动，不再继续顶高页面
  const INPUT_MAX_HEIGHT = 140;
  // 根据 inputValue 自适应输入框高度：内容变化（含发送后清空、历史回填、快捷填充）时统一处理，
  // 避免把高度调整散落在各个 onChange / setInputValue 调用点。
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_HEIGHT)}px`;
  }, [inputValue]);
  // 输入框按 ↑/↓ 翻历史用户消息的游标：-1 表示未在浏览历史
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [currentMode] = useState('Thinking');
  // 图像能力弹窗：'edit' 改图保留弹窗；文生图已改为输入区内嵌的 Images 模式
  const [imageTool, setImageTool] = useState<null | 'edit'>(null);
  // Images 模式：输入区内嵌的文生图模式开关
  const [imageMode, setImageMode] = useState(false);
  // 设置里配置的图像模型（capability === 'image'），供 Images 模式选择
  const [imageModels, setImageModels] = useState<Array<{ value: string; label: string }>>([]);
  // Images 模式下选中的图像模型
  const [imageModel, setImageModel] = useState('');
  // Images 模式下的画幅比例，默认 9:16
  const [aspectRatio, setAspectRatio] = useState('9:16');
  // Images 模式是否正在生成
  const [imageGenerating, setImageGenerating] = useState(false);
  // 画幅比例选项（与服务端 imagen 支持的比例一致）
  const ASPECT_RATIOS = ['1:1', '3:4', '4:3', '9:16', '16:9'];
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  // 前插旧消息时用于保持滚动位置：记录加载前的 scrollHeight 和“本次是前插”标志
  const prependRef = useRef<{ prepending: boolean; prevHeight: number }>({ prepending: false, prevHeight: 0 });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);

  // 当前选中的模型是否原生支持文生图/改图（以当前模型为准，不考虑服务端降级）。
  // 切到不支持的模型（如 deepseek）时，Tools 里的图像入口不渲染，并关闭已打开的弹窗。
  const [availableModels, setAvailableModels] = useState<Array<{ value: string; label: string }>>([]);
  // 记录当前提供方每个模型的能力类型（value -> 'chat' | 'image'），用于发送前兜底拦截图像模型
  const [modelCapabilities, setModelCapabilities] = useState<Record<string, string>>({});
  // 记录每个模型是否支持识图（value -> boolean），用于判断聊天里能否发图
  const [modelVisions, setModelVisions] = useState<Record<string, boolean>>({});

  const canUseImageTools = IMAGE_GEN_AGENTS.includes(selectedAgent);
  // 当前模型是否支持在聊天里看图：优先看模型自身的 vision 标记；
  // 没有标记（老数据/未配置）时回退到按提供方的旧白名单，保持原有行为不被破坏。
  const visionModel = selectedModel || conversation?.model || availableModels[0]?.value || '';
  const canSendImage = modelVisions[visionModel] === true || VISION_AGENTS.includes(selectedAgent);
  useEffect(() => {
    if (!canUseImageTools) {
      setImageTool(null);
      setShowToolsMenu(false);
    }
  }, [canUseImageTools]);

  // 消息变化后调整滚动：
  //  - “加载更多”前插旧消息时，保持用户原来看的位置（视口停在加载前的第一条，而不是跳到底部）；
  //  - 其它情况（首次进入、收到新消息）滚到底。
  // 用 useLayoutEffect 在浏览器绘制前同步调整，避免先跳一下再回弹的闪烁。
  useLayoutEffect(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    if (prependRef.current.prepending) {
      // 触发加载时 scrollTop 接近 0；前插后新增内容高度 = 新 scrollHeight - 旧 scrollHeight，
      // 把 scrollTop 设为该增量，视口正好停在“原来的第一条”，即刚加载那页的末尾衔接处。
      el.scrollTop = el.scrollHeight - prependRef.current.prevHeight;
      prependRef.current.prepending = false;
    } else {
      // 不用 smooth：首屏/新消息直接定位到底，避免动画期间被下一次渲染打断
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  // 滚动到接近顶部时自动加载更早的消息
  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current;
    if (!el || !hasMoreMessages || loadingMoreMessages || !onLoadMoreMessages) return;
    if (el.scrollTop <= 48) {
      prependRef.current = { prepending: true, prevHeight: el.scrollHeight };
      onLoadMoreMessages();
    }
  };

  // Close attach menu when clicking outside
  useEffect(() => {
    if (!showAttachMenu) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (attachMenuRef.current && !attachMenuRef.current.contains(target)) {
        setShowAttachMenu(false);
      }
    };

    // Use setTimeout to avoid immediate closure
    const timeoutId = setTimeout(() => {
      document.addEventListener('mousedown', handleClickOutside);
    }, 0);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showAttachMenu]);

  const handleSend = () => {
    const content = inputValue.trim();
    if (!content && !imagePreview) return;

    // 兜底：当前模型是图像生成模型时不能用于聊天，给出友好提示并拦截
    const effectiveModel = selectedModel || conversation?.model || availableModels[0]?.value || '';
    if (modelCapabilities[effectiveModel] === 'image') {
      alert('当前选中的是图像生成模型，不能用于聊天。请在上方切换到聊天模型，或到 Tools → AI 生成图片 使用它。');
      return;
    }

    // Images 模式：走文生图，不走聊天
    if (imageMode) {
      void handleGenerateImage(content);
      return;
    }

    // sendMessage in App.tsx will handle creating conversation if needed
    onSendMessage(content, imagePreview || undefined);
    setInputValue('');
    setImagePreview(null);
    setHistoryIndex(-1);
  };

  // handleGenerateImage 在 Images 模式下调用文生图接口，带上选中的模型和画幅比例，
  // 结果作为图片消息插入对话（复用 onSendMessage）。
  const handleGenerateImage = async (promptText: string) => {
    const text = promptText.trim();
    if (!text || imageGenerating) return;
    if (!imageModel) {
      alert('请先在「设置 → 模型管理 → Gemini」添加图像模型（如 imagen 系列），再使用图片生成。');
      return;
    }
    setImageGenerating(true);
    try {
      const response = await apiFetch(api('api/image/generate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: text,
          agentType: selectedAgent,
          model: imageModel,
          aspectRatio,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        alert(result?.message || '生成失败，请重试');
        return;
      }
      const data = extractData(result);
      const imageUrl = data?.image;
      if (!imageUrl) {
        alert('未返回图片，请重试');
        return;
      }
      onSendMessage(`🎨 已生成图片：${text}`, imageUrl);
      setInputValue('');
      setHistoryIndex(-1);
    } catch (err: any) {
      alert(err?.message || '网络错误，请重试');
    } finally {
      setImageGenerating(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
      return;
    }
    // ↑/↓ 翻阅本会话发过的用户消息，填回输入框（可编辑后再发）
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const history = messages.filter((m) => m.role === 'user').map((m) => m.content).reverse(); // [0] 最新
      if (history.length === 0) return;
      // 仅在输入框为空或已在浏览历史时接管 ↑，避免干扰正常多行编辑
      if (e.key === 'ArrowUp' && historyIndex === -1 && inputValue.trim() !== '') return;

      e.preventDefault();
      if (e.key === 'ArrowUp') {
        const next = Math.min(historyIndex + 1, history.length - 1);
        setHistoryIndex(next);
        setInputValue(history[next]);
      } else {
        const next = historyIndex - 1;
        if (next < 0) {
          setHistoryIndex(-1);
          setInputValue('');
        } else {
          setHistoryIndex(next);
          setInputValue(history[next]);
        }
      }
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const files = e.target.files;
      if (files && files.length > 0) {
        const file = files[0];

        // Check if it's an Excel file
        const isExcel = file.name.endsWith('.xlsx') || file.name.endsWith('.xls');

        if (isExcel) {
          // Excel 智能处理
          const reader = new FileReader();
          reader.onloadend = async () => {
            try {
              const arrayBuffer = reader.result as ArrayBuffer;
              const base64 = btoa(String.fromCharCode(...new Uint8Array(arrayBuffer)));

              // 调用Excel分析API
              const response = await apiFetch(api('api/excel/analyze'), {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  fileBuffer: base64,
                  questions: '请分析这个Excel文件的结构和内容，并提供简要总结。',
                  agentType: selectedAgent,
                }),
              });

              if (response.ok) {
                const result = await response.json();
                const data = extractData(result);
                // 将分析结果作为消息发送
                const analysisMessage = `📊 Excel文件分析结果：\n\n${data?.analysis || '分析完成'}`;
                onSendMessage(analysisMessage);
              } else {
                const error = await response.json();
                const errorMsg = error.message || error.error || 'Excel分析失败';
                alert(`Excel分析失败: ${errorMsg}`);
              }
            } catch (error: any) {
              console.error('Error processing Excel:', error);
              alert(`处理Excel文件时出错: ${error.message}`);
            }
          };
          reader.readAsArrayBuffer(file);
        } else {
          // 非Excel文件，提示用户
          alert('请选择Excel文件（.xlsx 或 .xls）进行智能处理');
        }
      }
      setShowAttachMenu(false);
      // Reset file input
      if (e.target) {
        e.target.value = '';
      }
    } catch (error: any) {
      console.error('Error selecting file:', error);
      alert(`选择文件时出错: ${error.message}`);
      setShowAttachMenu(false);
    }
  };

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    try {
      const files = e.target.files;
      if (files && files.length > 0) {
        const file = files[0];
        if (file.type.startsWith('image/')) {
          // 边界：当前模型不支持看图时，不接收图片附件
          if (!canSendImage) {
            alert('当前模型（Qwen）的聊天不支持直接识图，请切换到 DeepSeek、Gemini、Claude、GPT 等模型');
            if (e.target) e.target.value = '';
            return;
          }
          const reader = new FileReader();
          reader.onloadend = () => {
            // 仅存为待发送附件，显示在输入框文本下方；用户补充文字后一并发送
            setImagePreview(reader.result as string);
          };
          reader.onerror = () => {
            console.error('Failed to read file');
            alert('读取图片文件失败');
          };
          reader.readAsDataURL(file);
        } else {
          alert('请选择图片文件');
        }
      }
      setShowAttachMenu(false);
      // Reset file input
      if (e.target) {
        e.target.value = '';
      }
    } catch (error: any) {
      console.error('Error selecting image:', error);
      alert(`选择图片时出错: ${error.message}`);
      setShowAttachMenu(false);
    }
  };

  const handleUploadFiles = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      setShowAttachMenu(false);
      setTimeout(() => {
        fileInputRef.current?.click();
      }, 100);
    } catch (error) {
      console.error('Error opening file dialog:', error);
    }
  };

  const handleUploadPhotos = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      setShowAttachMenu(false);
      setTimeout(() => {
        imageInputRef.current?.click();
      }, 100);
    } catch (error) {
      console.error('Error opening image dialog:', error);
    }
  };

  useEffect(() => {
    loadModels();
  }, [selectedAgent, conversation?.id]);

  const loadModels = async () => {
    try {
      const response = await apiFetch(api(`api/models/${selectedAgent}`));
      const result = await response.json();
      const data = extractData(result);
      const all = Array.isArray(data) ? data : [];
      // 聊天下拉只展示聊天模型；图像模型（capability === 'image'）用于 Images 模式
      const models = all.filter((m: any) => m.capability !== 'image');
      setAvailableModels(models.map((m: any) => ({ value: m.model_value, label: m.model_label })));
      // 提取图像模型，供 Images 模式的模型下拉使用
      const imgModels = all.filter((m: any) => m.capability === 'image').map((m: any) => ({ value: m.model_value, label: m.model_label }));
      setImageModels(imgModels);
      // 选中项兜底：当前选中的图像模型已不在列表时，回退到第一个
      setImageModel((prev) => (imgModels.some((m: { value: string }) => m.value === prev) ? prev : imgModels[0]?.value || ''));
      // 记录全部模型（含图像）的能力类型，供发送前兜底判断
      const caps: Record<string, string> = {};
      const vis: Record<string, boolean> = {};
      all.forEach((m: any) => {
        caps[m.model_value] = m.capability || 'chat';
        vis[m.model_value] = !!m.vision;
      });
      setModelCapabilities(caps);
      setModelVisions(vis);

      // Set model based on conversation or default（只在聊天模型范围内选择）
      if (models.length > 0) {
        if (conversation?.model) {
          // Use conversation's model if it exists and is valid
          const modelExists = models.some((m: any) => m.model_value === conversation.model);
          if (modelExists) {
            onModelChange(conversation.model);
          } else {
            // If conversation model is invalid, use default
            const defaultModel = models.find((m: any) => m.is_default === 1) || models[0];
            onModelChange(defaultModel.model_value);
          }
        } else if (!selectedModel) {
          // No conversation and no selected model, use default
          const defaultModel = models.find((m: any) => m.is_default === 1) || models[0];
          onModelChange(defaultModel.model_value);
        }
      }
    } catch (error) {
      console.error('Failed to load models:', error);
    }
  };

  const agentNames = {
    gemini: 'Gemini',
    claude: 'Claude',
    qwen: 'Qwen',
    gpt: 'GPT',
    cursor: 'Cursor',
    deepseek: 'DeepSeek',
  };

  const currentModel = selectedModel || conversation?.model || availableModels[0]?.value || '';

  const handleAgentChange = async (newAgent: AgentType) => {
    onAgentChange(newAgent);
    // Load models for the new agent and set default
    try {
      const response = await apiFetch(api(`api/models/${newAgent}`));
      const result = await response.json();
      const data = extractData(result);
      const all = Array.isArray(data) ? data : [];
      // 切换提供方时，默认模型只在聊天模型里选
      const models = all.filter((m: any) => m.capability !== 'image');
      if (models.length > 0) {
        const defaultModel = models.find((m: any) => m.is_default === 1) || models[0];
        onModelChange(defaultModel.model_value);
      }
    } catch (error) {
      console.error('Failed to load models:', error);
    }
  };

  const [isChangingModel, setIsChangingModel] = useState(false);

  const handleModelChange = async (newModel: string) => {
    if (newModel === selectedModel) return;

    setIsChangingModel(true);
    onModelChange(newModel);

    // If no conversation exists, create one with the selected model
    if (!conversation) {
      onCreateConversation(selectedAgent, newModel);
    } else {
      // Only update the conversation's model when sending a message
      // This allows temporary model switching without immediately saving
      // The model will be saved when the next message is sent
    }

    // Remove animation class after animation completes
    setTimeout(() => {
      setIsChangingModel(false);
    }, 600);
  };

  const formatTime = (timestamp: number) => {
    return new Date(timestamp).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  if (!conversation) {
    return (
      <div className={`chat-area empty ${isMobile ? 'mobile' : ''}`}>
        {isMobile && onToggleSidebar && (
          <div className="chat-header mobile-header">
            <button className="mobile-menu-button" onClick={onToggleSidebar} aria-label="打开菜单">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="3" y1="6" x2="21" y2="6"></line>
                <line x1="3" y1="12" x2="21" y2="12"></line>
                <line x1="3" y1="18" x2="21" y2="18"></line>
              </svg>
            </button>
          </div>
        )}
        <div className="empty-content">
          <div className="welcome-section">
            <h2 className="welcome-title">
              <BrandMark size={26} />
              <span>欢迎使用 IFixAI</span>
            </h2>
            <p className="welcome-subtitle">今天能为您做些什么呢？</p>
          </div>
          <div className="input-container">
            <div className="input-box">
              <div className="input-main">
                <textarea
                  ref={inputRef}
                  className="message-input"
                  placeholder="输入消息，开始和 IFixAI 对话…"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyPress={handleKeyPress}
                  rows={1}
                />
                {imagePreview && (
                  <div className="attach-preview">
                    <div className="attach-thumb">
                      <img src={imagePreview} alt="待发送图片" />
                      <button
                        type="button"
                        className="attach-remove"
                        onClick={() => setImagePreview(null)}
                        aria-label="移除图片"
                        title="移除图片"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <line x1="18" y1="6" x2="6" y2="18"></line>
                          <line x1="6" y1="6" x2="18" y2="18"></line>
                        </svg>
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <div className="input-toolbar">
                <div className="input-toolbar-left">
                  <div className="attach-button-wrapper" ref={attachMenuRef}>
                    <button
                      className="toolbar-button attach-button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowAttachMenu(!showAttachMenu);
                      }}
                      aria-label="添加附件"
                      type="button"
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <line x1="12" y1="5" x2="12" y2="19"></line>
                        <line x1="5" y1="12" x2="19" y2="12"></line>
                      </svg>
                    </button>
                    {showAttachMenu && (
                      <div className="attach-menu">
                        <button
                          className="attach-menu-item"
                          onClick={handleUploadFiles}
                          type="button"
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                            <polyline points="14 2 14 8 20 8"></polyline>
                            <line x1="16" y1="13" x2="8" y2="13"></line>
                            <line x1="16" y1="17" x2="8" y2="17"></line>
                            <polyline points="10 9 9 9 8 9"></polyline>
                          </svg>
                          <span>附件</span>
                        </button>
                        <button
                          className="attach-menu-item"
                          onClick={handleUploadPhotos}
                          type="button"
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                            <circle cx="8.5" cy="8.5" r="1.5"></circle>
                            <polyline points="21 15 16 10 5 21"></polyline>
                          </svg>
                          <span>照片</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="tools-button-wrapper">
                    <button
                      className="toolbar-button tools-button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowToolsMenu(!showToolsMenu);
                      }}
                      aria-label="工具"
                      type="button"
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="3" y="3" width="7" height="7" rx="1"></rect>
                        <rect x="14" y="3" width="7" height="7" rx="1"></rect>
                        <rect x="3" y="14" width="7" height="7" rx="1"></rect>
                        <rect x="14" y="14" width="7" height="7" rx="1"></rect>
                      </svg>
                      <span>Tools</span>
                    </button>
                    {showToolsMenu && canUseImageTools && (
                      <ImageToolsMenu
                        onGenerate={() => {
                          setShowToolsMenu(false);
                          setImageMode(true);
                        }}
                        onEdit={() => {
                          setShowToolsMenu(false);
                          setImageTool('edit');
                        }}
                      />
                    )}
                  </div>
                </div>
                <div className="input-toolbar-right">
                  <div className="mode-selector-wrapper">
                    <button
                      className="toolbar-button mode-selector wip"
                      title="模式切换（开发中）"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        alert('模式切换功能开发中');
                      }}
                      type="button"
                    >
                      <span>{currentMode}</span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="6 9 12 15 18 9"></polyline>
                      </svg>
                    </button>
                  </div>
                  <button
                    className="toolbar-button mic-button wip"
                    aria-label="语音输入（开发中）"
                    title="语音输入（开发中）"
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      alert('语音输入功能开发中');
                    }}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path>
                      <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
                      <line x1="12" y1="19" x2="12" y2="23"></line>
                      <line x1="8" y1="23" x2="16" y2="23"></line>
                    </svg>
                    <span className="wip-dot" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              style={{ display: 'none' }}
              onChange={handleFileSelect}
            />
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={handleImageSelect}
            />
          </div>
          <div className="recommend-section">
            <div className="recommend-title">为您推荐</div>
            <button
              type="button"
              className="recommend-item"
              onClick={() => setInputValue('帮我写一封给团队的电子邮件，说明本周的工作进展。')}
            >
              <span className="recommend-icon">✉️</span>
              <span>帮我写一封给团队的电子邮件</span>
            </button>
            <button
              type="button"
              className="recommend-item"
              onClick={() => setInputValue('请把下面这段文字改写得更自然、更像真人写的：\n\n')}
            >
              <span className="recommend-icon">📝</span>
              <span>把文字改写得更自然、更像真人写的</span>
            </button>
            <button
              type="button"
              className="recommend-item"
              onClick={() => canUseImageTools && setImageTool('edit')}
              disabled={!canUseImageTools}
              title={canUseImageTools ? '' : '当前模型不支持，请切换到 Qwen 或 Gemini'}
            >
              <span className="recommend-icon">🖼️</span>
              <span>上传图像并进行编辑</span>
            </button>
            {onOpenToolbox && (
              <button type="button" className="recommend-item" onClick={onOpenToolbox}>
                <span className="recommend-icon">🧰</span>
                <span>探索更多工具</span>
              </button>
            )}
          </div>
        </div>
        {imageTool && (
          <ImageToolDialog
            mode={imageTool}
            agentType={selectedAgent}
            onClose={() => setImageTool(null)}
            onResult={(msg, imageUrl) => {
              onSendMessage(msg, imageUrl);
              setImageTool(null);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className={`chat-area ${isMobile ? 'mobile' : ''}`}>
      <div className="chat-header">
        {isMobile && onToggleSidebar && (
          <button className="mobile-menu-button" onClick={onToggleSidebar} aria-label="打开菜单">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="3" y1="6" x2="21" y2="6"></line>
              <line x1="3" y1="12" x2="21" y2="12"></line>
              <line x1="3" y1="18" x2="21" y2="18"></line>
            </svg>
          </button>
        )}
        <div className="agent-selector">
          <div className="agent-select-wrap">
            <Select
              value={selectedAgent}
              options={AGENT_ORDER.map((agent) => ({ value: agent, label: AGENT_LABELS[agent] || agent }))}
              onChange={(v) => handleAgentChange(v as AgentType)}
              ariaLabel="选择 AI 提供方"
            />
          </div>
          {availableModels.length > 0 && (
            <div className={`model-select-wrap ${isChangingModel ? 'changing' : ''}`}>
              <Select
                value={selectedModel || conversation?.model || availableModels[0]?.value || ''}
                options={availableModels.map((model) => ({ value: model.value, label: model.label }))}
                onChange={(v) => handleModelChange(v)}
                ariaLabel="选择模型"
              />
            </div>
          )}
        </div>
        <div className="chat-header-right">
          <div className={`connection-status ${connectionStatus}`}>
            <span className={`status-dot ${connectionStatus}`}></span>
            <span>{connectionStatus === 'connected' ? '已连接' : '未连接'}</span>
          </div>
          {!isMobile && (
            <button className="save-button" aria-label="保存">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path>
                <polyline points="17 21 17 13 7 13 7 21"></polyline>
                <polyline points="7 3 7 8 15 8"></polyline>
              </svg>
            </button>
          )}
        </div>
      </div>

      <div className="messages-container" ref={messagesContainerRef} onScroll={handleMessagesScroll}>
        {hasMoreMessages && (
          <div className="messages-load-more">
            {loadingMoreMessages ? '加载中…' : '向上滚动加载更早的消息'}
          </div>
        )}
        {messages.map((message, idx) => {
          // 最后一条 assistant 消息才显示"重新生成"和流式光标
          const isLastAssistant =
            message.role === 'assistant' &&
            !messages.slice(idx + 1).some((m) => m.role === 'assistant');
          return (
            <MessageItem
              key={message.id}
              message={message}
              agentLabel={message.agent_type ? (AGENT_LABELS[message.agent_type] || 'AI') : 'IFixAI'}
              isLastAssistant={isLastAssistant}
              isStreaming={isStreaming}
              formatTime={formatTime}
              onRegenerate={onRegenerate}
              onEditResend={onEditResend}
              onResend={onResend}
            />
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      <div className="input-container">
        <div className="input-box">
          <div className="input-main">
            <textarea
              ref={inputRef}
              className="message-input"
              placeholder={imageMode ? '描述你想生成的画面，例如：夕阳下的海边小屋，水彩风格' : '输入消息，开始和 IFixAI 对话…'}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyPress={handleKeyPress}
              rows={1}
            />
            {imagePreview && (
              <div className="attach-preview">
                <div className="attach-thumb">
                  <img src={imagePreview} alt="待发送图片" />
                  <button
                    type="button"
                    className="attach-remove"
                    onClick={() => setImagePreview(null)}
                    aria-label="移除图片"
                    title="移除图片"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <line x1="18" y1="6" x2="6" y2="18"></line>
                      <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                  </button>
                </div>
              </div>
            )}
          </div>
          {imageMode && (
            <div className="image-mode-bar">
              <button
                type="button"
                className="image-mode-close"
                onClick={() => setImageMode(false)}
                aria-label="退出图片生成"
                title="退出图片生成"
              >
                ×
              </button>
              <span className="image-mode-tag">
                <span className="image-mode-tag-icon">🎨</span> Images
              </span>
              <div className="image-mode-control">
                <Select
                  value={imageModel}
                  options={imageModels.length > 0 ? imageModels : [{ value: '', label: '未配置图像模型' }]}
                  onChange={(v) => setImageModel(v)}
                  ariaLabel="选择图像模型"
                />
              </div>
              <div className="image-mode-control image-mode-ratio">
                <Select
                  value={aspectRatio}
                  options={ASPECT_RATIOS.map((r) => ({ value: r, label: r }))}
                  onChange={(v) => setAspectRatio(v)}
                  ariaLabel="画幅比例"
                />
              </div>
            </div>
          )}
          <div className="input-toolbar">
            <div className="input-toolbar-left">
              <div className="attach-button-wrapper" ref={attachMenuRef}>
                <button
                  className="toolbar-button attach-button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowAttachMenu(!showAttachMenu);
                  }}
                  aria-label="添加附件"
                  type="button"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                  </svg>
                </button>
                {showAttachMenu && (
                  <div className="attach-menu">
                    <button
                      className="attach-menu-item"
                      onClick={handleUploadFiles}
                      type="button"
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                        <polyline points="14 2 14 8 20 8"></polyline>
                        <line x1="16" y1="13" x2="8" y2="13"></line>
                        <line x1="16" y1="17" x2="8" y2="17"></line>
                        <polyline points="10 9 9 9 8 9"></polyline>
                      </svg>
                      <span>附件</span>
                    </button>
                    <button
                      className="attach-menu-item"
                      onClick={handleUploadPhotos}
                      type="button"
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                        <circle cx="8.5" cy="8.5" r="1.5"></circle>
                        <polyline points="21 15 16 10 5 21"></polyline>
                      </svg>
                      <span>照片</span>
                    </button>
                  </div>
                )}
              </div>
              <div className="tools-button-wrapper">
                <button
                  className="toolbar-button tools-button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowToolsMenu(!showToolsMenu);
                  }}
                  aria-label="工具"
                  type="button"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="3" width="7" height="7" rx="1"></rect>
                    <rect x="14" y="3" width="7" height="7" rx="1"></rect>
                    <rect x="3" y="14" width="7" height="7" rx="1"></rect>
                    <rect x="14" y="14" width="7" height="7" rx="1"></rect>
                  </svg>
                  <span>Tools</span>
                </button>
                {showToolsMenu && canUseImageTools && (
                  <ImageToolsMenu
                    onGenerate={() => {
                      setShowToolsMenu(false);
                      setImageMode(true);
                    }}
                    onEdit={() => {
                      setShowToolsMenu(false);
                      setImageTool('edit');
                    }}
                  />
                )}
              </div>
            </div>
            <div className="input-toolbar-right">
              <div className="mode-selector-wrapper">
                <button
                  className="toolbar-button mode-selector wip"
                  title="模式切换（开发中）"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    alert('模式切换功能开发中');
                  }}
                  type="button"
                >
                  <span>{currentMode}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="6 9 12 15 18 9"></polyline>
                  </svg>
                </button>
              </div>
              <button
                className="toolbar-button mic-button wip"
                aria-label="语音输入（开发中）"
                title="语音输入（开发中）"
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  alert('语音输入功能开发中');
                }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path>
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2"></path>
                  <line x1="12" y1="19" x2="12" y2="23"></line>
                  <line x1="8" y1="23" x2="16" y2="23"></line>
                </svg>
              </button>
            </div>
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          style={{ display: 'none' }}
          onChange={handleFileSelect}
        />
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: 'none' }}
          onChange={handleImageSelect}
        />
      </div>
      {imageTool && (
        <ImageToolDialog
          mode={imageTool}
          agentType={selectedAgent}
          onClose={() => setImageTool(null)}
          onResult={(msg, imageUrl) => {
            onSendMessage(msg, imageUrl);
            setImageTool(null);
          }}
        />
      )}
    </div>
  );
};

export default ChatArea;

