import React, { useState, useEffect } from 'react';
import { AGENT_ORDER, AgentType, ApiKey, DEFAULT_AGENT } from '../types';
import { api, apiBase, apiFetch } from '../utils/api';
import { LOCAL_SERVER_LABEL, ProbeLine, SERVER_PRESETS, getServerConfig, normalizeServerUrl, probeServer, setServerConfig } from '../utils/server-config';
import { extractData } from '../utils/response';
import '../styles/components/Settings.css';

interface SettingsProps {
  onClose: () => void;
}

interface AgentModel {
  id: string;
  agent_type: AgentType;
  model_value: string;
  model_label: string;
  is_default: number;
  is_active: number;
  display_order: number;
  created_at: number;
}

const Settings: React.FC<SettingsProps> = ({ onClose }) => {
  const [activeTab, setActiveTab] = useState<'api-keys' | 'models' | 'server'>('api-keys');
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [models, setModels] = useState<AgentModel[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<AgentType>(DEFAULT_AGENT);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  const [showAddModelForm, setShowAddModelForm] = useState(false);
  const [newModelValue, setNewModelValue] = useState('');
  const [newModelLabel, setNewModelLabel] = useState('');
  const [newModelIsDefault, setNewModelIsDefault] = useState(false);
  const [serverUrl, setServerUrl] = useState(() => getServerConfig().baseUrl);
  const [serverToken, setServerToken] = useState(() => getServerConfig().token);
  const [showToken, setShowToken] = useState(false);
  const [probe, setProbe] = useState<{ testing: boolean; lines: ProbeLine[] }>({ testing: false, lines: [] });

  useEffect(() => {
    if (activeTab === 'api-keys') {
      loadApiKeys();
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

            <div className="api-keys-list">
              {apiKeys.map((key) => (
                <div key={key.id} className="api-key-item">
                  <div className="api-key-info">
                    <div className="api-key-name">{key.key_name}</div>
                    <div className="api-key-meta">
                      创建于 {new Date(key.created_at).toLocaleDateString('zh-CN')}
                    </div>
                  </div>
                  <div className="api-key-actions">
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
                  <div className="api-key-info">
                    <div className="api-key-name">
                      {model.model_label}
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

