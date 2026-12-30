// 支持的模型提供方；新增提供方时同步修改服务端 ifix-service 的 agents.go
export type AgentType = 'gemini' | 'claude' | 'qwen' | 'gpt' | 'cursor' | 'deepseek' | 'aion' | 'cohere';

// 设置页里提供方的显示顺序
export const AGENT_ORDER: AgentType[] = ['deepseek', 'qwen', 'cohere', 'aion', 'gemini', 'gpt', 'cursor', 'claude'];

// 新会话、设置页默认使用的提供方
export const DEFAULT_AGENT: AgentType = 'deepseek';

export interface Conversation {
  id: string;
  title: string;
  agent_type: string;
  model?: string | null;
  created_at: number;
  updated_at: number;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  image_url?: string;
  agent_type?: string; // assistant 消息所用提供方；用户消息和老数据为空，显示为 IFixAI
  created_at: number;
}

export interface ApiKey {
  id: string;
  agent_type: AgentType;
  key_name: string;
  is_active: number;
  created_at: number;
}

