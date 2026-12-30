import React, { useState, useEffect, useRef } from 'react';
import Sidebar from './components/Sidebar';
import ChatArea from './components/ChatArea';
import Settings from './components/Settings';
import Toolbox from './components/Toolbox';
import { AGENT_ORDER, AgentType, Conversation, DEFAULT_AGENT, Message } from './types';
import { ChatWebSocket, WebSocketResponse } from './utils/websocket';
import { ChatSSE } from './utils/chatSSE';
import { api, apiFetch, UNAUTHORIZED_EVENT } from './utils/api';

// 聊天通道：默认走 SSE，可通过 localStorage 切回 WebSocket 作为回退。
// ChatSSE 与 ChatWebSocket 接口一致，App 里统一按此类型使用。
type ChatChannel = ChatWebSocket | ChatSSE;

// 读取通道偏好：localStorage 里 ifixai.chat.transport 为 'ws' 时用 WebSocket，否则默认 SSE。
const useWebSocketTransport = (): boolean => {
  try {
    return localStorage.getItem('ifixai.chat.transport') === 'ws';
  } catch {
    return false;
  }
};
import { extractData } from './utils/response';
import './styles/App.css';

function App() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentConversation, setCurrentConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<AgentType>(DEFAULT_AGENT);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [showSettings, setShowSettings] = useState(false);
  const [showToolbox, setShowToolbox] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'disconnected'>('disconnected');
  // AI 是否正在流式回复，用于聊天区显示打字态；由 WebSocket 的 start/done/error 事件驱动
  const [isStreaming, setIsStreaming] = useState(false);
  // 消息分页：是否还有更早的消息、向更早翻页的复合游标、是否正在加载更多
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [messagesCursor, setMessagesCursor] = useState<{ ts: number; id: string } | null>(null);
  const [loadingMoreMessages, setLoadingMoreMessages] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [unauthorized, setUnauthorized] = useState(false);
  const [showSidebar, setShowSidebar] = useState(false);
  const wsRef = useRef<ChatChannel | null>(null);
  const currentAssistantMessageRef = useRef<Message | null>(null);

  // 服务端要求访问口令（或口令不正确）时显示提示条
  useEffect(() => {
    const onUnauthorized = () => setUnauthorized(true);
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  useEffect(() => {
    // Check connection
    apiFetch(api('api/health'))
      .then(() => setConnectionStatus('connected'))
      .catch(() => setConnectionStatus('disconnected'));

    // Load conversations and restore from URL
    const initializeApp = async () => {
      const loadedConversations = await loadConversations();

      // Check URL parameters
      const urlParams = new URLSearchParams(window.location.search);
      const page = urlParams.get('page');
      const conversationId = urlParams.get('conversation');

      // Restore page state (Gems or Settings)
      if (page === 'gems' || page === 'toolbox') {
        setShowToolbox(true);
        setShowSettings(false);
        setCurrentConversation(null);
        updateUrlPage('gems');
      } else if (page === 'settings') {
        setShowSettings(true);
        setShowToolbox(false);
        setCurrentConversation(null);
        updateUrlPage('settings');
      } else if (conversationId) {
        // Restore conversation
        setShowSettings(false);
        setShowToolbox(false);
        // Find the conversation in the loaded list
        const conversation = loadedConversations.find((c: Conversation) => c.id === conversationId);
        if (conversation) {
          // Select the conversation
          await selectConversation(conversation);
        } else {
          // Conversation not found, try to load it from API
          try {
            const response = await apiFetch(api(`api/conversations/${conversationId}`));
            const result = await response.json();
            const data = extractData(result);
            if (data && data.id) {
              await selectConversation(data);
            } else {
              // Conversation doesn't exist, remove from URL
              updateUrlConversation(null);
            }
          } catch (error) {
            // Failed to load, remove from URL
            console.error('Failed to load conversation from URL:', error);
            updateUrlConversation(null);
          }
        }
      } else {
        // No page or conversation in URL, clear all
        setShowSettings(false);
        setShowToolbox(false);
        updateUrlPage(null);
        // 默认选中第一个已配置启用 API Key 的提供方；都没配则保持默认
        await applyDefaultAgentFromKeys();
      }
    };

    initializeApp();

    // Detect mobile device
    const checkMobile = () => {
      const mobile = window.innerWidth <= 768;
      setIsMobile(mobile);
      if (mobile) {
        setShowSidebar(false);
        setSidebarCollapsed(false);
      } else {
        setShowSidebar(true);
      }
    };

    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  useEffect(() => {
    if (currentConversation) {
      loadMessages(currentConversation.id);
      // Create WebSocket connection for this conversation
      connectWebSocket(currentConversation.id);
    } else {
      // Clear messages when no conversation is selected
      setMessages([]);
      // Disconnect WebSocket
      disconnectWebSocket();
    }

    // Cleanup: disconnect WebSocket when component unmounts or conversation changes
    return () => {
      disconnectWebSocket();
    };
  }, [currentConversation?.id]);

  const loadConversations = async () => {
    try {
      const response = await apiFetch(api('api/conversations'));
      const result = await response.json();
      const data = extractData(result);
      // Ensure data is an array
      if (Array.isArray(data)) {
        setConversations(data);
        return data;
      } else {
        console.error('Invalid conversations data:', data);
        setConversations([]);
        return [];
      }
    } catch (error) {
      console.error('Failed to load conversations:', error);
      setConversations([]);
      return [];
    }
  };

  // 按 AGENT_ORDER 选中第一个“已配置且启用 API Key”的提供方；都没有则保持当前默认
  const applyDefaultAgentFromKeys = async () => {
    try {
      const response = await apiFetch(api('api/settings/api-keys'));
      const result = await response.json();
      const data = extractData(result);
      const keys = Array.isArray(data) ? data : [];
      const configured = new Set(
        keys.filter((k: any) => k.is_active === 1).map((k: any) => k.agent_type)
      );
      const preferred = AGENT_ORDER.find((agent) => configured.has(agent));
      if (preferred) {
        setSelectedAgent(preferred);
      }
    } catch (error) {
      console.error('Failed to pick default agent:', error);
    }
  };

  // Update URL with conversation ID
  const updateUrlConversation = (conversationId: string | null) => {
    const url = new URL(window.location.href);
    if (conversationId) {
      url.searchParams.set('conversation', conversationId);
      // Remove page parameter when showing conversation
      url.searchParams.delete('page');
    } else {
      url.searchParams.delete('conversation');
    }
    // Use replaceState to avoid adding to browser history
    window.history.replaceState({}, '', url.toString());
  };

  // Update URL with page (gems/settings)
  const updateUrlPage = (page: string | null) => {
    const url = new URL(window.location.href);
    if (page) {
      url.searchParams.set('page', page);
      // Remove conversation parameter when showing page
      url.searchParams.delete('conversation');
    } else {
      url.searchParams.delete('page');
    }
    // Use replaceState to avoid adding to browser history
    window.history.replaceState({}, '', url.toString());
  };

  // 首屏加载会话最近一页消息（后端默认 5 条），并记录是否还有更早消息及翻页游标
  const loadMessages = async (conversationId: string) => {
    try {
      const response = await apiFetch(api(`api/conversations/${conversationId}`));
      const result = await response.json();
      const data = extractData(result);
      setMessages(data.messages || []);
      setHasMoreMessages(!!data.has_more);
      setMessagesCursor(data.has_more ? { ts: data.next_cursor, id: data.next_id } : null);
    } catch (error) {
      console.error('Failed to load messages:', error);
    }
  };

  // 向更早方向加载一页消息，前插到列表头部；滚动位置的保持由 ChatArea 处理
  const loadMoreMessages = async () => {
    if (!currentConversation || !hasMoreMessages || loadingMoreMessages || !messagesCursor) return;
    setLoadingMoreMessages(true);
    try {
      const q = `before=${messagesCursor.ts}&beforeId=${encodeURIComponent(messagesCursor.id)}&limit=5`;
      const response = await apiFetch(api(`api/conversations/${currentConversation.id}/messages?${q}`));
      const result = await response.json();
      const data = extractData(result);
      const older: Message[] = data.messages || [];
      if (older.length > 0) {
        setMessages((prev) => [...older, ...prev]);
      }
      setHasMoreMessages(!!data.has_more);
      setMessagesCursor(data.has_more ? { ts: data.next_cursor, id: data.next_id } : null);
    } catch (error) {
      console.error('Failed to load more messages:', error);
    } finally {
      setLoadingMoreMessages(false);
    }
  };

  const connectWebSocket = (conversationId: string) => {
    // 断开已有连接
    disconnectWebSocket();

    // 根据偏好建立通道：默认 SSE，回退 WebSocket。两者接口一致。
    const onMessage = (response: WebSocketResponse) => {
      handleWebSocketMessage(conversationId, response);
    };
    const onError = (error: Error) => {
      console.error('Chat channel error:', error);
      setConnectionStatus('disconnected');
    };

    const channel: ChatChannel = useWebSocketTransport()
      ? new ChatWebSocket(conversationId, onMessage, onError)
      : new ChatSSE(conversationId, onMessage, onError);

    wsRef.current = channel;
    channel.connect().catch((error) => {
      console.error('Failed to connect chat channel:', error);
      setConnectionStatus('disconnected');
    });
  };

  const disconnectWebSocket = () => {
    if (wsRef.current) {
      wsRef.current.disconnect();
      wsRef.current = null;
    }
    currentAssistantMessageRef.current = null;
  };

  // 发送后立刻插入一个“思考中”的助手占位（空内容），让等待期有可见反馈；
  // 后续 WebSocket 的 start/chunk/done/error 会复用并更新这条占位。
  const addAssistantPlaceholder = (conversationId: string) => {
    setIsStreaming(true);
    const placeholder: Message = {
      id: `temp-${Date.now()}`,
      conversation_id: conversationId,
      role: 'assistant',
      content: '',
      agent_type: selectedAgent,
      created_at: Date.now(),
    };
    currentAssistantMessageRef.current = placeholder;
    setMessages((prev) => [...prev, placeholder]);
  };

  // conversationId 取自这条连接本身：回调是建立连接时创建的，读 currentConversation 可能拿到旧值
  const handleWebSocketMessage = (conversationId: string, response: WebSocketResponse) => {
    switch (response.type) {
      case 'connected':
        console.log('WebSocket connected');
        setConnectionStatus('connected');
        break;

      case 'ack':
        console.log('Message acknowledged');
        break;

      case 'start':
        // 占位消息在发送时已插入；这里只确保存在并进入流式态，避免重复新建
        setIsStreaming(true);
        if (!currentAssistantMessageRef.current) {
          const assistantMessage: Message = {
            id: `temp-${Date.now()}`,
            conversation_id: conversationId,
            role: 'assistant',
            content: '',
            agent_type: selectedAgent,
            created_at: Date.now(),
          };
          currentAssistantMessageRef.current = assistantMessage;
          setMessages((prev) => [...prev, assistantMessage]);
        }
        break;

      case 'chunk': {
        // 追加内容：先取当前值的副本，setMessages 的回调稍后执行时 ref 可能已被 done/error 清空
        const current = currentAssistantMessageRef.current;
        if (current && response.content) {
          const updated: Message = { ...current, content: current.content + response.content };
          currentAssistantMessageRef.current = updated;
          setMessages((prev) => prev.map((msg) => (msg.id === updated.id ? updated : msg)));
        }
        break;
      }

      case 'done': {
        // 回复结束：把临时 id 换成服务端保存后的 id
        setIsStreaming(false);
        const current = currentAssistantMessageRef.current;
        currentAssistantMessageRef.current = null;
        if (current && response.messageId) {
          const tempId = current.id;
          // 用服务端返回的 agentType 标注这条回复的来源，没有则沿用占位时的值
          const finalMessage: Message = {
            ...current,
            id: response.messageId,
            agent_type: response.agentType || current.agent_type,
          };
          setMessages((prev) => prev.map((msg) => (msg.id === tempId ? finalMessage : msg)));
        }
        loadConversations(); // Refresh to update timestamp
        break;
      }

      case 'error':
        console.error('WebSocket error:', response.error);
        {
          setIsStreaming(false);
          const content = `错误: ${response.error}`;
          const placeholder = currentAssistantMessageRef.current;
          currentAssistantMessageRef.current = null;
          if (placeholder) {
            // 把“思考中”占位替换成错误内容，而不是突兀地新增一条
            const tempId = placeholder.id;
            const errorMessage: Message = { ...placeholder, content, agent_type: selectedAgent };
            setMessages((prev) => prev.map((msg) => (msg.id === tempId ? errorMessage : msg)));
          } else {
            const errorMessage: Message = {
              id: `error-${Date.now()}`,
              conversation_id: conversationId,
              role: 'assistant',
              content,
              agent_type: selectedAgent,
              created_at: Date.now(),
            };
            setMessages((prev) => [...prev, errorMessage]);
          }
        }
        break;
    }
  };

  const createNewConversation = async (agentType: AgentType, model?: string) => {
    try {
      const response = await apiFetch(api('api/conversations'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '新对话',
          agentType,
          model: model || undefined, // Send undefined instead of null
        }),
      });
      const result = await response.json();
      const conversation = extractData(result);
      setConversations([conversation, ...conversations]);
      setCurrentConversation(conversation);
      setSelectedAgent(agentType);
      setSelectedModel(conversation.model || '');
      setMessages([]);

      // Update URL with new conversation ID
      updateUrlConversation(conversation.id);

      // WebSocket will be connected automatically via useEffect
    } catch (error) {
      console.error('Failed to create conversation:', error);
    }
  };

  const selectConversation = async (conversation: Conversation) => {
    // Close settings and toolbox when selecting a conversation
    setShowSettings(false);
    setShowToolbox(false);

    // Set the conversation and agent
    setCurrentConversation(conversation);
    setSelectedAgent(conversation.agent_type as AgentType);

    // Update URL with conversation ID (this will also clear page parameter)
    updateUrlConversation(conversation.id);

    // Load messages immediately
    await loadMessages(conversation.id);

    // On mobile, close sidebar after selecting conversation
    if (isMobile) {
      setShowSidebar(false);
    }

    // Load models for the agent and set the model
    try {
      const response = await apiFetch(api(`api/models/${conversation.agent_type}`));
      const result = await response.json();
      const data = extractData(result);
      const models = Array.isArray(data) ? data : [];
      if (models.length > 0) {
        // Use conversation model if it exists and is valid, otherwise use default
        const modelExists = models.some((m: any) => m.model_value === conversation.model);
        if (conversation.model && modelExists) {
          setSelectedModel(conversation.model);
        } else {
          const defaultModel = models.find((m: any) => m.is_default === 1) || models[0];
          setSelectedModel(defaultModel.model_value);
          // Update conversation with default model if it doesn't have one
          if (!conversation.model) {
            await apiFetch(api(`api/conversations/${conversation.id}`), {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ model: defaultModel.model_value }),
            });
          }
        }
      }
    } catch (error) {
      console.error('Failed to load models:', error);
      setSelectedModel(conversation.model || '');
    }
  };

  // baseMessages：显式传入的消息基准（用于重新生成/编辑重发的截断场景）。
  // 不传时用当前 messages；传了则以它为准，避免闭包读到旧数组把截断覆盖掉。
  const sendMessage = async (content: string, imageUrl?: string, baseMessages?: Message[]) => {
    const base = baseMessages ?? messages;
    // If no conversation and no content, return early
    if (!content.trim() && !imageUrl) return;

    // If no conversation exists, create one first
    if (!currentConversation) {
      try {
        // Get default model for the selected agent
        const response = await apiFetch(api(`api/models/${selectedAgent}`));
        const result = await response.json();
        const data = extractData(result);
        const defaultModel = data.find((m: any) => m.is_default === 1) || data[0];
        const modelToUse = selectedModel || defaultModel?.model_value || '';

        // Create new conversation
        const convResponse = await apiFetch(api('api/conversations'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: content.substring(0, 30) || '新对话',
            agentType: selectedAgent,
            model: modelToUse || undefined,
          }),
        });
        const convResult = await convResponse.json();
        const newConversation = extractData(convResult);
        setConversations([newConversation, ...conversations]);
        setCurrentConversation(newConversation);
        setSelectedModel(newConversation.model || modelToUse);
        setMessages([]);

        // WebSocket will be connected automatically via useEffect
        // Wait a bit for WebSocket to connect, then send message
        setTimeout(() => {
          if (wsRef.current && wsRef.current.isConnected()) {
            const modelToUseForChat = selectedModel || newConversation.model || modelToUse;
            wsRef.current.sendChatMessage(content, selectedAgent, modelToUseForChat, undefined, imageUrl);
            addAssistantPlaceholder(newConversation.id);
          } else {
            console.warn('WebSocket not connected yet, retrying...');
            setTimeout(() => {
              if (wsRef.current && wsRef.current.isConnected()) {
                const modelToUseForChat = selectedModel || newConversation.model || modelToUse;
                wsRef.current.sendChatMessage(content, selectedAgent, modelToUseForChat, undefined, imageUrl);
                addAssistantPlaceholder(newConversation.id);
              }
            }, 1000);
          }
        }, 500);

        // Add user message to UI immediately
        const userMessage: Message = {
          id: Date.now().toString(),
          conversation_id: newConversation.id,
          role: 'user',
          content,
          image_url: imageUrl,
          created_at: Date.now(),
        };
        setMessages([userMessage]);

        return;
      } catch (error) {
        console.error('Failed to create conversation:', error);
        alert('创建对话失败，请重试');
        return;
      }
    }

    // Use WebSocket to send message if connected
    if (wsRef.current && wsRef.current.isConnected()) {
      // Update conversation model if it has changed
      const modelToUse = selectedModel || currentConversation.model;
      if (modelToUse && modelToUse !== currentConversation.model) {
        try {
          await apiFetch(api(`api/conversations/${currentConversation.id}`), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: modelToUse }),
          });
          setCurrentConversation({ ...currentConversation, model: modelToUse });
        } catch (error) {
          console.error('Failed to update conversation model:', error);
        }
      }

      // Add user message to UI immediately
      const userMessage: Message = {
        id: Date.now().toString(),
        conversation_id: currentConversation.id,
        role: 'user',
        content,
        image_url: imageUrl,
        created_at: Date.now(),
      };
      setMessages([...base, userMessage]);

      // Send via WebSocket
      wsRef.current.sendChatMessage(
        content,
        selectedAgent,
        modelToUse || currentConversation.model || undefined,
        undefined,
        imageUrl
      );
      // 立刻显示“思考中”占位，不等后端 start 事件
      addAssistantPlaceholder(currentConversation.id);
    } else {
      // Fallback to HTTP if WebSocket is not connected
      console.warn('WebSocket not connected, using HTTP fallback');
      const modelToUse = selectedModel || currentConversation.model;

      const userMessage: Message = {
        id: Date.now().toString(),
        conversation_id: currentConversation.id,
        role: 'user',
        content,
        image_url: imageUrl,
        created_at: Date.now(),
      };
      setMessages([...base, userMessage]);

      try {
        const response = await apiFetch(api(`api/chat/${currentConversation.id}`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: content,
            agentType: selectedAgent,
            model: modelToUse,
            imageUrl,
          }),
        });

        const result = await response.json();
        const data = extractData(result);

        if (data && typeof data === 'object' && 'error' in data) {
          throw new Error((data as any).error);
        }

        const assistantMessage: Message = {
          id: data.messageId || Date.now().toString(),
          conversation_id: currentConversation.id,
          role: 'assistant',
          content: data.message || '',
          agent_type: selectedAgent, // 标注本次回复的提供方，供消息头显示
          created_at: Date.now(),
        };

        setMessages([...base, userMessage, assistantMessage]);
        loadConversations();
      } catch (error: any) {
        console.error('Failed to send message:', error);
        const errorMessage: Message = {
          id: Date.now().toString(),
          conversation_id: currentConversation.id,
          role: 'assistant',
          content: `错误: ${error.message}`,
          agent_type: selectedAgent, // 错误消息也标注当前提供方
          created_at: Date.now(),
        };
        setMessages([...base, userMessage, errorMessage]);
      }
    }
  };

  // 重新生成：丢弃最后一条 AI 回复，用它前面那条用户消息重新发送。
  // 把截断后的基准数组显式传给 sendMessage，避免闭包读到旧 messages 把截断覆盖掉。
  const regenerateMessage = () => {
    if (isStreaming) return;
    let lastUserIdx = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx < 0) return;
    const target = messages[lastUserIdx];
    const base = messages.slice(0, lastUserIdx);
    setMessages(base);
    sendMessage(target.content, target.image_url, base);
  };

  // 编辑重发：把指定用户消息及其之后的内容截断，用新文本重新发送。
  const editResendMessage = (messageId: string, newContent: string) => {
    if (isStreaming) return;
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return;
    const original = messages[idx];
    const base = messages.slice(0, idx);
    setMessages(base);
    sendMessage(newContent, original.image_url, base);
  };

  const deleteConversation = async (id: string) => {
    try {
      await apiFetch(api(`api/conversations/${id}`), { method: 'DELETE' });
      setConversations(conversations.filter(c => c.id !== id));
      if (currentConversation?.id === id) {
        setCurrentConversation(null);
        setMessages([]);
        disconnectWebSocket();
        // Clear URL parameter
        updateUrlConversation(null);
      }
    } catch (error) {
      console.error('Failed to delete conversation:', error);
    }
  };

  const handleSave = () => {
    if (!currentConversation) {
      alert('请先选择一个对话');
      return;
    }
    // 这里可以实现保存功能，比如导出对话、保存到本地等
    // 目前先显示一个提示
    alert('对话已保存');
  };

  const goHome = () => {
    // Close settings and toolbox when going home
    setShowSettings(false);
    setShowToolbox(false);
    // Clear conversation and messages
    setCurrentConversation(null);
    setMessages([]);
    // Clear URL parameters
    updateUrlConversation(null);
    updateUrlPage(null);
    if (isMobile) {
      setShowSidebar(false);
    }
  };

  return (
    <div className="app">
      {unauthorized && !showSettings && (
        <div className="auth-banner" role="alert">
          <span>服务端需要访问口令，或口令不正确。请到「设置 → 服务端连接」填写。</span>
          <button
            type="button"
            onClick={() => {
              setUnauthorized(false);
              setShowToolbox(false);
              setShowSettings(true);
              setCurrentConversation(null);
              updateUrlPage('settings');
            }}
          >
            去设置
          </button>
          <button type="button" className="auth-banner-close" aria-label="关闭提示" onClick={() => setUnauthorized(false)}>
            ×
          </button>
        </div>
      )}
      {isMobile && showSidebar && (
        <div
          className="sidebar-overlay"
          onClick={() => setShowSidebar(false)}
        />
      )}
      <Sidebar
        conversations={conversations}
        currentConversation={currentConversation}
        onNewConversation={createNewConversation}
        defaultAgent={selectedAgent}
        onSelectConversation={selectConversation}
        onDeleteConversation={deleteConversation}
        onOpenSettings={() => {
          setShowSettings(false);
          setShowToolbox(false);
          setShowSettings(true);
          setCurrentConversation(null);
          updateUrlPage('settings');
          if (isMobile) setShowSidebar(false);
        }}
        onOpenToolbox={() => {
          setShowSettings(false);
          setShowToolbox(true);
          setCurrentConversation(null);
          updateUrlPage('gems');
          if (isMobile) setShowSidebar(false);
        }}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        isMobile={isMobile}
        showSidebar={showSidebar}
        onCloseSidebar={() => setShowSidebar(false)}
        onSave={handleSave}
        onGoHome={goHome}
      />
      {showSettings ? (
        <Settings onClose={() => {
          setShowSettings(false);
          updateUrlPage(null);
        }} />
      ) : showToolbox ? (
        <Toolbox onClose={() => {
          setShowToolbox(false);
          updateUrlPage(null);
        }} />
      ) : (
        <ChatArea
          conversation={currentConversation}
          messages={messages}
          selectedAgent={selectedAgent}
          selectedModel={selectedModel}
          isStreaming={isStreaming}
          hasMoreMessages={hasMoreMessages}
          loadingMoreMessages={loadingMoreMessages}
          onLoadMoreMessages={loadMoreMessages}
          onSendMessage={sendMessage}
          onRegenerate={regenerateMessage}
          onEditResend={editResendMessage}
          onResend={(content) => sendMessage(content)}
          onAgentChange={setSelectedAgent}
          onModelChange={setSelectedModel}
          onCreateConversation={createNewConversation}
          connectionStatus={connectionStatus}
          isMobile={isMobile}
          onToggleSidebar={() => setShowSidebar(!showSidebar)}
          onOpenToolbox={() => setShowToolbox(true)}
        />
      )}
    </div>
  );
}

export default App;

