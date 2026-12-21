// 支持的模型提供方；新增提供方时同步修改服务端 ifix-service 的 agents.go
export type AgentType = 'gemini' | 'claude' | 'qwen' | 'gpt' | 'cursor' | 'deepseek';

// 设置页里提供方的显示顺序
export const AGENT_ORDER: AgentType[] = ['deepseek', 'cursor', 'gemini', 'claude', 'qwen', 'gpt'];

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
  created_at: number;
}

export interface ApiKey {
  id: string;
  agent_type: AgentType;
  key_name: string;
  is_active: number;
  created_at: number;
}

