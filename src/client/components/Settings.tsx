import React, { useState, useEffect } from 'react';
import { AGENT_ORDER, AgentType, ApiKey, DEFAULT_AGENT } from '../types';
import { api, apiBase, apiFetch } from '../utils/api';
import { LOCAL_SERVER_LABEL, ProbeLine, SERVER_PRESETS, getServerConfig, normalizeServerUrl, probeServer, setServerConfig } from '../utils/server-config';
import { extractData } from '../utils/response';
import Select from './Select';
import '../styles/components/Settings.css';

// 模型类型下拉选项（聊天模型 / 图像模型），两处表单共用
const CAPABILITY_OPTIONS: { value: 'chat' | 'image'; label: string }[] = [
  { value: 'chat', label: '聊天模型' },
  { value: 'image', label: '图像模型' },
];

interface SettingsProps {
  onClose: () => void;
}

interface AgentModel {
  id: string;
  agent_type: AgentType;
  model_value: string;
  model_label: string;
  capability?: 'chat' | 'image';
  vision?: boolean;
  is_default: number;
  is_active: number;
  display_order: number;
  created_at: number;
}

// baseUrlRule 描述某提供方 base URL 的填写规则：
//   placeholder 默认地址示例；hint 填写说明；suffix 服务端会自动拼接的路径后缀（用于预览完整链接）；
//   hostOnly 为 true 表示只接受主机名（Gemini），不展示路径后缀。
interface BaseUrlRule {
  placeholder: string;
  hint: string;
  suffix: string;
  hostOnly?: boolean;
}

const BASE_URL_RULES: Record<AgentType, BaseUrlRule> = {
  deepseek: {
    placeholder: 'https://api.deepseek.com',
    hint: '填到域名即可，服务端会自动补上 /chat/completions。留空使用默认地址。',
    suffix: '/chat/completions',
  },
  qwen: {
    placeholder: 'https://xxx.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
    hint: '填阿里云百炼「兼容模式」地址（通常以 /compatible-mode/v1 结尾），服务端会自动补上 /chat/completions。留空使用默认地址。',
    suffix: '/chat/completions',
  },
  cursor: {
    placeholder: 'https://api.cursor.com',
    hint: '填到域名即可，服务端会自动补上 /v1/chat/completions。留空使用默认地址。',
    suffix: '/v1/chat/completions',
  },
  gpt: {
    placeholder: 'https://api.openai.com/v1',
    hint: '填 OpenAI 兼容地址，需自带 /v1；SDK 会在其后请求 /chat/completions。留空使用默认地址。',
    suffix: '/chat/completions',
  },
  claude: {
    placeholder: 'https://api.anthropic.com',
    hint: '填到域名即可，服务端会自动补上 /v1/messages。留空使用默认地址。',
    suffix: '/v1/messages',
  },
  gemini: {
    placeholder: 'generativelanguage.googleapis.com',
    hint: '只填主机名（不含 http:// 和路径），作为 SDK 的 endpoint。留空使用默认地址。',
    suffix: '',
    hostOnly: true,
  },
  aion: {
    placeholder: 'https://api.aionlabs.ai/v1',
    hint: 'OpenAI 兼容地址，需自带 /v1；服务端会在其后请求 /chat/completions。留空使用默认地址。',
    suffix: '/chat/completions',
  },
  cohere: {
    placeholder: 'https://api.cohere.ai/compatibility/v1',
    hint: 'Cohere 的 OpenAI 兼容地址（含 /compatibility/v1）；服务端会在其后请求 /chat/completions。留空使用默认地址。',
    suffix: '/chat/completions',
  },
};

// baseUrlPreview 根据规则拼出「实际请求地址」预览；输入为空时返回空串（表示用默认）。
function baseUrlPreview(agent: AgentType, value: string): string {
  const v = value.trim();
  if (!v) return '';
  const rule = BASE_URL_RULES[agent];
  if (rule.hostOnly) {
    // 只保留主机名：去掉协议和路径
    const host = v.replace(/^https?:\/\//, '').split('/')[0];
    return host;
  }
  return v.replace(/\/+$/, '') + rule.suffix;
}

const Settings: React.FC<SettingsProps> = ({ onClose }) => {
  const [activeTab, setActiveTab] = useState<'api-keys' | 'models' | 'server'>('api-keys');
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [models, setModels] = useState<AgentModel[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<AgentType>(DEFAULT_AGENT);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  // 正在编辑的 Key id 与编辑中的名称/新密钥（新密钥留空表示不修改）
  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editKeyName, setEditKeyName] = useState('');
  const [editKeyValue, setEditKeyValue] = useState('');
  // 已点击"显示"的 Key 明文（id -> 明文），用于显示和复制
  const [revealedKeys, setRevealedKeys] = useState<Record<string, string>>({});
  // 当前提供方已保存的 base URL（输入框内容）与保存状态提示
  const [baseUrl, setBaseUrl] = useState('');
  const [baseUrlSaving, setBaseUrlSaving] = useState(false);
  const [baseUrlSaved, setBaseUrlSaved] = useState(false);
  const [showAddModelForm, setShowAddModelForm] = useState(false);
  const [newModelValue, setNewModelValue] = useState('');
  const [newModelLabel, setNewModelLabel] = useState('');
  const [newModelIsDefault, setNewModelIsDefault] = useState(false);
  const [newModelCapability, setNewModelCapability] = useState<'chat' | 'image'>('chat');
  const [newModelVision, setNewModelVision] = useState(false);
  // 正在编辑的模型 id 及编辑值（显示名 / 类型 / 是否识图）
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [editModelLabel, setEditModelLabel] = useState('');
  const [editModelCapability, setEditModelCapability] = useState<'chat' | 'image'>('chat');
  const [editModelVision, setEditModelVision] = useState(false);
  const [serverUrl, setServerUrl] = useState(() => getServerConfig().baseUrl);
  const [serverToken, setServerToken] = useState(() => getServerConfig().token);
  const [showToken, setShowToken] = useState(false);
  const [probe, setProbe] = useState<{ testing: boolean; lines: ProbeLine[] }>({ testing: false, lines: [] });

  useEffect(() => {
    if (activeTab === 'api-keys') {
      loadApiKeys();
      loadBaseUrl();
    } else if (activeTab === 'models') {
      loadModels();
    }
  }, [selectedAgent, activeTab]);

  const loadApiKeys = async () => {
    try {
      const response = await apiFetch(api(`api/settings/api-keys/${selectedAgent}`));
      const result = await response.json();
      const data = extractData(result);
      setApiKeys(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Failed to load API keys:', error);
    }
  };

  const loadBaseUrl = async () => {
    setBaseUrlSaved(false);
    try {
      const response = await apiFetch(api(`api/settings/base-url/${selectedAgent}`));
      const result = await response.json();
      const data = extractData(result);
      setBaseUrl((data && typeof data.baseUrl === 'string') ? data.baseUrl : '');
    } catch (error) {
      console.error('Failed to load base url:', error);
      setBaseUrl('');
    }
  };

  const saveBaseUrl = async () => {
    setBaseUrlSaving(true);
    setBaseUrlSaved(false);
    try {
      const response = await apiFetch(api(`api/settings/base-url/${selectedAgent}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: baseUrl.trim() }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || error.error || 'Failed to save base url');
      }
      setBaseUrlSaved(true);
    } catch (error: any) {
      alert(`保存失败: ${error.message}`);
    } finally {
      setBaseUrlSaving(false);
    }
  };

  const loadModels = async () => {
    try {
      // 设置页要显示已停用的模型，才能重新启用
      const response = await apiFetch(api(`api/models/${selectedAgent}?includeInactive=1`));
      const result = await response.json();
      const data = extractData(result);
      setModels(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Failed to load models:', error);
    }
  };

  const handleAddKey = async () => {
    if (!newKeyName.trim() || !newApiKey.trim()) {
      alert('请输入密钥名称和API密钥');
      return;
    }

    try {
      const response = await apiFetch(api('api/settings/api-keys'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentType: selectedAgent,
          keyName: newKeyName,
          apiKey: newApiKey,
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || error.error || 'Failed to add API key');
      }

      setNewKeyName('');
      setNewApiKey('');
      setShowAddForm(false);
      loadApiKeys();
    } catch (error: any) {
      alert(`添加失败: ${error.message}`);
    }
  };

  const handleToggleActive = async (id: string, isActive: number) => {
    try {
      await apiFetch(api(`api/settings/api-keys/${id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isActive: !isActive,
        }),
      });
      loadApiKeys();
    } catch (error: any) {
      alert(`更新失败: ${error.message}`);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('确定要删除这个API密钥吗？')) return;

    try {
      await apiFetch(api(`api/settings/api-keys/${id}`), {
        method: 'DELETE',
      });
      loadApiKeys();
    } catch (error: any) {
      alert(`删除失败: ${error.message}`);
    }
  };

  // 进入编辑：预填名称，密钥留空（留空保存表示不修改）
  const startEditKey = (id: string, keyName: string) => {
    setEditingKeyId(id);
    setEditKeyName(keyName);
    setEditKeyValue('');
  };

  const cancelEditKey = () => {
    setEditingKeyId(null);
    setEditKeyName('');
    setEditKeyValue('');
  };

  const saveEditKey = async (id: string) => {
    if (!editKeyName.trim()) {
      alert('请输入密钥名称');
      return;
    }
    try {
      const body: Record<string, string> = { keyName: editKeyName.trim() };
      if (editKeyValue.trim()) body.apiKey = editKeyValue.trim();
      const response = await apiFetch(api(`api/settings/api-keys/${id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || error.error || '保存失败');
      }
      // 若改了密钥，清掉已显示的旧明文缓存
      if (editKeyValue.trim()) {
        setRevealedKeys((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
      cancelEditKey();
      loadApiKeys();
    } catch (error: any) {
      alert(`保存失败: ${error.message}`);
    }
  };

  // 拉取并缓存某把 Key 的明文；已缓存则直接返回
  const fetchKeyValue = async (id: string): Promise<string | null> => {
    if (revealedKeys[id] !== undefined) return revealedKeys[id];
    try {
      const response = await apiFetch(api(`api/settings/api-key-reveal/${id}`));
      const result = await response.json();
      const data = extractData(result);
      const value = data && typeof data.apiKey === 'string' ? data.apiKey : '';
      setRevealedKeys((prev) => ({ ...prev, [id]: value }));
      return value;
    } catch (error) {
      console.error('Failed to reveal key:', error);
      return null;
    }
  };

  const toggleRevealKey = async (id: string) => {
    if (revealedKeys[id] !== undefined) {
      // 已显示则隐藏
      setRevealedKeys((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    await fetchKeyValue(id);
  };

  const copyKey = async (id: string) => {
    const value = await fetchKeyValue(id);
    if (!value) {
      alert('获取密钥失败');
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      alert('复制失败，请手动复制');
    }
  };

  const handleAddModel = async () => {
    if (!newModelValue.trim() || !newModelLabel.trim()) {
      alert('请输入模型值和显示名称');
      return;
    }

    try {
      const response = await apiFetch(api('api/models'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentType: selectedAgent,
          modelValue: newModelValue,
          modelLabel: newModelLabel,
          capability: newModelCapability,
          vision: newModelVision,
          isDefault: newModelIsDefault,
          displayOrder: models.length,
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || error.error || 'Failed to add model');
      }

      setNewModelValue('');
      setNewModelLabel('');
      setNewModelCapability('chat');
      setNewModelVision(false);
      setNewModelIsDefault(false);
      setShowAddModelForm(false);
      loadModels();
    } catch (error: any) {
      alert(`添加失败: ${error.message}`);
    }
  };

  const handleToggleModelActive = async (id: string, isActive: number) => {
    try {
      await apiFetch(api(`api/models/${id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isActive: !isActive,
        }),
      });
      loadModels();
    } catch (error: any) {
      alert(`更新失败: ${error.message}`);
    }
  };

  const handleSetDefaultModel = async (id: string) => {
    try {
      await apiFetch(api(`api/models/${id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isDefault: true,
        }),
      });
      loadModels();
    } catch (error: any) {
      alert(`设置失败: ${error.message}`);
    }
  };

  const handleDeleteModel = async (id: string) => {
    if (!window.confirm('确定要删除这个模型吗？')) return;

    try {
      await apiFetch(api(`api/models/${id}`), {
        method: 'DELETE',
      });
      loadModels();
    } catch (error: any) {
      alert(`删除失败: ${error.message}`);
    }
  };

  const startEditModel = (model: AgentModel) => {
    setEditingModelId(model.id);
    setEditModelLabel(model.model_label);
    setEditModelCapability(model.capability === 'image' ? 'image' : 'chat');
    setEditModelVision(!!model.vision);
  };

  const cancelEditModel = () => {
    setEditingModelId(null);
    setEditModelLabel('');
    setEditModelCapability('chat');
    setEditModelVision(false);
  };

  const saveEditModel = async (id: string) => {
    if (!editModelLabel.trim()) {
      alert('请输入显示名称');
      return;
    }
    try {
      const response = await apiFetch(api(`api/models/${id}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modelLabel: editModelLabel.trim(),
          capability: editModelCapability,
          // 图像模型没有识图概念，统一按 false 保存
          vision: editModelCapability === 'chat' ? editModelVision : false,
        }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || error.error || '保存失败');
      }
      cancelEditModel();
      loadModels();
    } catch (error: any) {
      alert(`保存失败: ${error.message}`);
    }
  };

  const testConnection = async () => {
    setProbe({ testing: true, lines: [] });
    const result = await probeServer(serverUrl, serverToken.trim());
    setProbe({ testing: false, lines: result.lines });
  };

  // 保存后刷新页面，让会话列表、WebSocket 都改用新的服务端
  const saveServer = () => {
    try {
      setServerConfig({ baseUrl: normalizeServerUrl(serverUrl), token: serverToken.trim() });
      window.location.reload();
    } catch (error) {
      setProbe({ testing: false, lines: [{ ok: false, text: error instanceof Error ? error.message : String(error) }] });
    }
  };

  const agentNames = {
    gemini: 'Gemini',
    claude: 'Claude',
    qwen: 'Qwen Code',
    gpt: 'GPT',
    cursor: 'Cursor',
    deepseek: 'DeepSeek',
    aion: 'Aion Labs',
    cohere: 'Cohere',
  };

  return (
    <div className="settings">
      <div className="settings-header">
        <h2>设置</h2>
        <button className="close-button" onClick={onClose}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>

      <div className="settings-content">
        <div className="settings-tabs">
          <button
            className={`settings-tab ${activeTab === 'api-keys' ? 'active' : ''}`}
            onClick={() => setActiveTab('api-keys')}
          >
            API 密钥
          </button>
          <button
            className={`settings-tab ${activeTab === 'models' ? 'active' : ''}`}
            onClick={() => setActiveTab('models')}
          >
            模型管理
          </button>
          <button
            className={`settings-tab ${activeTab === 'server' ? 'active' : ''}`}
            onClick={() => setActiveTab('server')}
          >
            服务端连接
          </button>
        </div>

        {activeTab === 'api-keys' && (
          <div className="settings-section">
            <h3>API 密钥管理</h3>
            <p className="section-description">为每个 AI Agent 添加和管理 API 密钥</p>

            <div className="agent-tabs">
              {AGENT_ORDER.map((agent) => (
                <button
                  key={agent}
                  className={`agent-tab ${selectedAgent === agent ? 'active' : ''}`}
                  onClick={() => setSelectedAgent(agent)}
                >
                  {agentNames[agent]}
                </button>
              ))}
            </div>

            <div className="base-url-config">
              <label className="base-url-label" htmlFor="base-url-input">
                接口地址（Base URL）
              </label>
              <div className="base-url-row">
                <input
                  id="base-url-input"
                  type="text"
                  className="form-input"
                  placeholder={BASE_URL_RULES[selectedAgent].placeholder}
                  value={baseUrl}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => {
                    setBaseUrl(e.target.value);
                    setBaseUrlSaved(false);
                  }}
                />
                <button
                  type="button"
                  className="save-button"
                  disabled={baseUrlSaving}
                  onClick={saveBaseUrl}
                >
                  {baseUrlSaving ? '保存中…' : baseUrlSaved ? '已保存' : '保存'}
                </button>
              </div>
              <p className="base-url-hint">{BASE_URL_RULES[selectedAgent].hint}</p>
              <p className="base-url-preview">
                实际请求地址：
                <code>
                  {baseUrl.trim()
                    ? baseUrlPreview(selectedAgent, baseUrl)
                    : `默认（${BASE_URL_RULES[selectedAgent].placeholder}${BASE_URL_RULES[selectedAgent].suffix}）`}
                </code>
              </p>
            </div>

            <div className="api-keys-list">
              {apiKeys.map((key) => (
                <div key={key.id} className="api-key-item">
                  {editingKeyId === key.id ? (
                    <div className="add-key-form" style={{ width: '100%' }}>
                      <input
                        type="text"
                        placeholder="密钥名称"
                        value={editKeyName}
                        onChange={(e) => setEditKeyName(e.target.value)}
                        className="form-input"
                      />
                      <input
                        type="text"
                        placeholder="新 API 密钥（留空表示不修改）"
                        value={editKeyValue}
                        onChange={(e) => setEditKeyValue(e.target.value)}
                        className="form-input"
                        spellCheck={false}
                        autoComplete="off"
                      />
                      <div className="form-actions">
                        <button className="cancel-button" onClick={cancelEditKey}>取消</button>
                        <button className="save-button" onClick={() => saveEditKey(key.id)}>保存</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="api-key-info">
                        <div className="api-key-name">{key.key_name}</div>
                        <div className="api-key-meta">
                          创建于 {new Date(key.created_at).toLocaleDateString('zh-CN')}
                        </div>
                        {revealedKeys[key.id] !== undefined && (
                          <div className="api-key-reveal"><code>{revealedKeys[key.id] || '（空）'}</code></div>
                        )}
                      </div>
                      <div className="api-key-actions">
                        <button className="text-action-button" onClick={() => toggleRevealKey(key.id)}>
                          {revealedKeys[key.id] !== undefined ? '隐藏' : '显示'}
                        </button>
                        <button className="text-action-button" onClick={() => copyKey(key.id)}>复制</button>
                        <button className="text-action-button" onClick={() => startEditKey(key.id, key.key_name)}>编辑</button>
                        <label className="toggle-switch">
                          <input
                            type="checkbox"
                            checked={key.is_active === 1}
                            onChange={() => handleToggleActive(key.id, key.is_active)}
                          />
                          <span className="toggle-slider"></span>
                        </label>
                        <button
                          className="delete-key-button"
                          onClick={() => handleDelete(key.id)}
                          aria-label="删除"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                          </svg>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}

              {!showAddForm && (
                <button className="add-key-button" onClick={() => setShowAddForm(true)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                  </svg>
                  添加新的 API 密钥
                </button>
              )}

              {showAddForm && (
                <div className="add-key-form">
                  <input
                    type="text"
                    placeholder="密钥名称（例如：主密钥、备用密钥）"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    className="form-input"
                  />
                  <input
                    type="password"
                    placeholder="API 密钥"
                    value={newApiKey}
                    onChange={(e) => setNewApiKey(e.target.value)}
                    className="form-input"
                  />
                  <div className="form-actions">
                    <button className="cancel-button" onClick={() => {
                      setShowAddForm(false);
                      setNewKeyName('');
                      setNewApiKey('');
                    }}>
                      取消
                    </button>
                    <button className="save-button" onClick={handleAddKey}>
                      保存
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'models' && (
          <div className="settings-section">
            <h3>模型管理</h3>
            <p className="section-description">为每个 AI Agent 配置可用的模型列表</p>

            <div className="agent-tabs">
              {AGENT_ORDER.map((agent) => (
                <button
                  key={agent}
                  className={`agent-tab ${selectedAgent === agent ? 'active' : ''}`}
                  onClick={() => setSelectedAgent(agent)}
                >
                  {agentNames[agent]}
                </button>
              ))}
            </div>

            <div className="api-keys-list">
              {models.map((model) => (
                <div key={model.id} className={`api-key-item ${model.is_active === 1 ? '' : 'inactive'}`}>
                  {editingModelId === model.id ? (
                    <div className="add-key-form" style={{ width: '100%' }}>
                      <input
                        type="text"
                        placeholder="显示名称"
                        value={editModelLabel}
                        onChange={(e) => setEditModelLabel(e.target.value)}
                        className="form-input"
                      />
                      <label className="model-capability-label">
                        模型类型
                        <Select
                          value={editModelCapability}
                          options={CAPABILITY_OPTIONS}
                          onChange={setEditModelCapability}
                          ariaLabel="模型类型"
                        />
                      </label>
                      {editModelCapability === 'chat' && (
                        <label className="checkbox-label">
                          <input
                            type="checkbox"
                            checked={editModelVision}
                            onChange={(e) => setEditModelVision(e.target.checked)}
                          />
                          <span>支持识图（聊天里可发图片）</span>
                        </label>
                      )}
                      <div className="form-actions">
                        <button className="cancel-button" onClick={cancelEditModel}>取消</button>
                        <button className="save-button" onClick={() => saveEditModel(model.id)}>保存</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="api-key-info">
                        <div className="api-key-name">
                          {model.model_label}
                          {model.capability === 'image' && (
                            <span className="capability-badge">图像</span>
                          )}
                          {model.vision && (
                            <span className="capability-badge">识图</span>
                          )}
                          {model.is_default === 1 && (
                            <span className="default-badge">默认</span>
                          )}
                          {model.is_active !== 1 && <span className="inactive-badge">已停用</span>}
                        </div>
                        <div className="api-key-meta">
                          {model.model_value} • 创建于 {new Date(model.created_at).toLocaleDateString('zh-CN')}
                        </div>
                      </div>
                      <div className="api-key-actions">
                        {model.is_default === 0 && (
                          <button
                            className="set-default-button"
                            onClick={() => handleSetDefaultModel(model.id)}
                            title="设为默认"
                          >
                            设为默认
                          </button>
                        )}
                        <button className="text-action-button" onClick={() => startEditModel(model)}>编辑</button>
                        <label className="toggle-switch">
                          <input
                            type="checkbox"
                            checked={model.is_active === 1}
                            onChange={() => handleToggleModelActive(model.id, model.is_active)}
                          />
                          <span className="toggle-slider"></span>
                        </label>
                        <button
                          className="delete-key-button"
                          onClick={() => handleDeleteModel(model.id)}
                          aria-label="删除"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                          </svg>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}

              {!showAddModelForm && (
                <button className="add-key-button" onClick={() => setShowAddModelForm(true)}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                  </svg>
                  添加新模型
                </button>
              )}

              {showAddModelForm && (
                <div className="add-key-form">
                  <input
                    type="text"
                    placeholder="模型值（例如：gpt-4o, gemini-pro）"
                    value={newModelValue}
                    onChange={(e) => setNewModelValue(e.target.value)}
                    className="form-input"
                  />
                  <input
                    type="text"
                    placeholder="显示名称（例如：GPT-4o, Gemini Pro）"
                    value={newModelLabel}
                    onChange={(e) => setNewModelLabel(e.target.value)}
                    className="form-input"
                  />
                  <label className="model-capability-label">
                    模型类型
                    <Select
                      value={newModelCapability}
                      options={CAPABILITY_OPTIONS}
                      onChange={setNewModelCapability}
                      ariaLabel="模型类型"
                    />
                  </label>
                  <p className="model-capability-hint">
                    图像模型只能在聊天页的 Tools → AI 生成图片 使用，不会出现在聊天模型下拉里。
                  </p>
                  {newModelCapability === 'chat' && (
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={newModelVision}
                        onChange={(e) => setNewModelVision(e.target.checked)}
                      />
                      <span>支持识图（聊天里可发图片）</span>
                    </label>
                  )}
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={newModelIsDefault}
                      onChange={(e) => setNewModelIsDefault(e.target.checked)}
                    />
                    <span>设为默认模型</span>
                  </label>
                  <div className="form-actions">
                    <button className="cancel-button" onClick={() => {
                      setShowAddModelForm(false);
                      setNewModelValue('');
                      setNewModelLabel('');
                      setNewModelCapability('chat');
                      setNewModelVision(false);
                      setNewModelIsDefault(false);
                    }}>
                      取消
                    </button>
                    <button className="save-button" onClick={handleAddModel}>
                      保存
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'server' && (
          <div className="settings-section">
            <h3>服务端连接</h3>
            <p className="section-description">页面连接哪个 ifix-service。留空使用本地服务；部署到服务器后填写服务器的域名。</p>

            <div className="server-form">
              <div className="server-current">
                当前使用：<strong>{apiBase() || LOCAL_SERVER_LABEL}</strong>
              </div>

              <label className="server-label" htmlFor="server-url">
                服务端地址
              </label>
              <input
                id="server-url"
                type="text"
                className="form-input"
                placeholder="留空使用本地服务，例如 https://api.ifixt.xyz"
                value={serverUrl}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setServerUrl(e.target.value)}
              />
              <div className="server-presets">
                {SERVER_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`preset-chip ${serverUrl.trim() === preset.url ? 'active' : ''}`}
                    onClick={() => setServerUrl(preset.url)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <label className="server-label" htmlFor="server-token">
                访问口令
              </label>
              <div className="token-row">
                <input
                  id="server-token"
                  type={showToken ? 'text' : 'password'}
                  className="form-input"
                  placeholder="服务端设置了 ACCESS_TOKEN 时填写"
                  value={serverToken}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => setServerToken(e.target.value)}
                />
                <button type="button" className="token-toggle" onClick={() => setShowToken((v) => !v)}>
                  {showToken ? '隐藏' : '显示'}
                </button>
              </div>
              <p className="server-hint">口令只保存在这个浏览器里，不会上传到别处。使用公共电脑时请在用完后清空。</p>
              <p className="server-hint">
                当前页面地址是 {window.location.origin}，服务端的 CORS_ORIGINS 需要包含它，否则浏览器会拦截请求。
              </p>

              <div className="form-actions">
                <button type="button" className="cancel-button" disabled={probe.testing} onClick={testConnection}>
                  {probe.testing ? '测试中…' : '测试连接'}
                </button>
                <button type="button" className="save-button" onClick={saveServer}>
                  保存并刷新
                </button>
              </div>

              {probe.lines.length > 0 && (
                <ul className="probe-result" aria-live="polite">
                  {probe.lines.map((line, index) => (
                    <li key={index} className={line.ok ? 'ok' : 'error'}>
                      <span aria-hidden="true">{line.ok ? '✓' : '✕'}</span> {line.text}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Settings;

