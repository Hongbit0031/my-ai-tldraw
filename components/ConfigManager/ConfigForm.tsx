/**
 * ConfigForm — 新建 / 编辑 ProviderProfile（用于视频 capability）
 *
 * - 快捷预设按钮：Banana / Veo / Sora / 自定义
 * - 表单字段：名称、API KEY、基础地址、额外字段（如 projectId）
 * - 模型列表管理：添加、删除、选择默认模型
 * - 测试连接
 */

import React, { useEffect, useMemo, useState } from 'react';
import type { AIProvider, ProviderModelOption, ProviderProfile } from '../../types';
import { getDefaultBaseUrl, getExtraFields, getRecommendedModels } from '../../src/provider/catalog';
import { validateApiKey } from '../../services/aiGateway';

type VideoProvider = Extract<AIProvider, 'openai' | 'google' | 'banana' | 'custom'>;

interface ConfigFormProps {
  /** 编辑时传入已有配置，新建时传 null */
  editProfile: ProviderProfile | null;
  onSave: (draft: Omit<ProviderProfile, 'id' | 'createdAt' | 'updatedAt' | 'statusByCapability'>) => void;
  onUpdate: (id: string, patch: Partial<Omit<ProviderProfile, 'id' | 'createdAt'>>) => void;
  onClose: () => void;
}

export const ConfigForm: React.FC<ConfigFormProps> = ({
  editProfile,
  onSave,
  onUpdate,
  onClose,
}) => {
  const isEditing = !!editProfile;

  const [provider, setProvider] = useState<VideoProvider>(
    (editProfile?.provider as VideoProvider) ?? 'openai',
  );
  const [name, setName] = useState(editProfile?.name ?? '');
  const [apiKey, setApiKey] = useState(editProfile?.apiKey ?? '');
  const [baseUrl, setBaseUrl] = useState(editProfile?.baseUrl ?? getDefaultBaseUrl(provider, 'video'));
  const [models, setModels] = useState<ProviderModelOption[]>(editProfile?.modelsByCapability.video ?? []);
  const [defaultModel, setDefaultModel] = useState(editProfile?.defaultModelByCapability.video ?? '');
  const [extraConfig, setExtraConfig] = useState<Record<string, string>>(editProfile?.extraConfig ?? {});
  const [showKey, setShowKey] = useState(false);
  const [newModelId, setNewModelId] = useState('');
  const [newModelName, setNewModelName] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; message?: string } | null>(null);
  const [isTesting, setIsTesting] = useState(false);

  const presets = useMemo(
    () =>
      [
        { key: 'banana', label: 'Banana2' },
        { key: 'google', label: 'Google Veo' },
        { key: 'openai', label: 'OpenAI Sora' },
        { key: 'custom', label: '自定义' },
      ] as Array<{ key: VideoProvider; label: string }>,
    [],
  );

  const applyPreset = (p: VideoProvider) => {
    setProvider(p);
    setBaseUrl(getDefaultBaseUrl(p, 'video'));
    const recommended = getRecommendedModels(p, 'video');
    setModels(recommended.map(m => ({ ...m })));
    setDefaultModel(recommended[0]?.id ?? '');
    setExtraConfig({});
    setTestResult(null);
    if (!name || presets.some(pr => pr.label === name)) {
      const next = presets.find(pr => pr.key === p)?.label ?? p;
      setName(next);
    }
  };

  useEffect(() => {
    if (!isEditing) applyPreset(provider);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addModel = () => {
    const id = newModelId.trim();
    const nm = (newModelName.trim() || id).trim();
    if (!id || models.some(m => m.id === id)) return;
    const next = [...models, { id, name: nm }];
    setModels(next);
    if (!defaultModel) setDefaultModel(id);
    setNewModelId('');
    setNewModelName('');
  };

  const removeModel = (id: string) => {
    const next = models.filter(m => m.id !== id);
    setModels(next);
    if (defaultModel === id) setDefaultModel(next[0]?.id ?? '');
  };

  const handleTest = async () => {
    const apiKeyTrimmed = apiKey.trim();
    if (!apiKeyTrimmed) {
      setTestResult({ ok: false, message: 'API Key 为空' });
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    // Special case: Google video requires projectId and uses Vertex endpoint.
    if (provider === 'google') {
      const projectId = (extraConfig.projectId || '').trim();
      if (!projectId) {
        setIsTesting(false);
        setTestResult({ ok: false, message: '缺少字段：projectId' });
        return;
      }
      try {
        const url = `${(baseUrl || getDefaultBaseUrl('google', 'video')).replace(/\/$/, '')}/projects/${projectId}/locations/us-central1/publishers/google/models`;
        const res = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${apiKeyTrimmed}` } });
        setTestResult(res.ok ? { ok: true, message: '连接成功 ✓' } : { ok: false, message: `HTTP ${res.status}` });
      } catch (err) {
        setTestResult({ ok: false, message: err instanceof Error ? err.message : '网络错误' });
      } finally {
        setIsTesting(false);
      }
      return;
    }

    const result = await validateApiKey(provider, apiKeyTrimmed, baseUrl.trim() || undefined);
    setTestResult(result);
    setIsTesting(false);
  };

  const handleSubmit = () => {
    if (!name.trim() || !apiKey.trim()) return;
    const payload: Omit<ProviderProfile, 'id' | 'createdAt' | 'updatedAt' | 'statusByCapability'> = {
      provider,
      capabilities: ['video'],
      apiKey: apiKey.trim(),
      baseUrl: baseUrl.trim() || undefined,
      name: name.trim(),
      modelsByCapability: { video: models },
      defaultModelByCapability: { video: defaultModel || models[0]?.id || '' },
      extraConfig: Object.keys(extraConfig).length > 0 ? extraConfig : undefined,
    };

    if (isEditing && editProfile) {
      onUpdate(editProfile.id, payload);
    } else {
      onSave(payload);
    }
    onClose();
  };

  const inputClass =
    'w-full rounded-[var(--radius-control)] border border-[var(--border-color)] bg-[var(--panel-strong)] px-3 py-2.5 text-sm text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-subtle)] focus:border-[var(--border-strong)]';

  const chipBase =
    'rounded-full border border-[var(--border-color)] bg-[var(--panel-soft)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--panel-muted)]';
  const chipActive =
    'border-[var(--border-strong)] bg-[var(--accent-bg)] text-[var(--accent-text)] hover:bg-[var(--accent-bg)]';

  const extraFields = getExtraFields(provider, 'video');

  return (
    <div
      className="theme-aware fixed inset-0 z-[110] flex items-center justify-center bg-black/35 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative max-h-[88vh] w-[92%] max-w-[560px] overflow-y-auto rounded-[var(--radius-panel)] border border-[var(--border-color)] bg-[var(--panel-bg)] p-6 shadow-[var(--shadow-elevated)]"
        onClick={e => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[var(--text-primary)]">
            {isEditing ? '编辑视频 Provider' : '新建视频 Provider'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-color)] text-[var(--text-muted)] transition hover:bg-[var(--panel-muted)]"
          >
            ×
          </button>
        </div>

        <div className="mb-4">
          <div className="mb-2 text-xs font-medium text-[var(--text-muted)]">快捷选择</div>
          <div className="flex flex-wrap gap-2">
            {presets.map(p => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p.key)}
                className={`${chipBase} ${provider === p.key ? chipActive : ''}`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          <input value={name} onChange={e => setName(e.target.value)} placeholder="配置名称" className={inputClass} />

          <div className="flex gap-2">
            <input
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              type={showKey ? 'text' : 'password'}
              placeholder="粘贴 API Key"
              className={inputClass}
            />
            <button
              type="button"
              onClick={() => setShowKey(v => !v)}
              className="shrink-0 rounded-[var(--radius-control)] border border-[var(--border-color)] bg-[var(--panel-soft)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--panel-muted)]"
            >
              {showKey ? '隐藏' : '显示'}
            </button>
          </div>

          <input value={baseUrl} onChange={e => setBaseUrl(e.target.value)} placeholder="API 基础地址" className={inputClass} />

          {extraFields.map(field => (
            <div key={field}>
              <div className="mb-1 text-xs font-medium text-[var(--text-secondary)]">{field}</div>
              <input
                value={extraConfig[field] ?? ''}
                onChange={e => setExtraConfig(prev => ({ ...prev, [field]: e.target.value }))}
                placeholder={`输入 ${field}`}
                className={inputClass}
              />
            </div>
          ))}

          <div>
            <div className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">可用模型</div>
            <div className="space-y-1.5">
              {models.map(m => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded-[var(--radius-control)] border border-[var(--border-color)] bg-[var(--panel-strong)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <span className="text-sm font-medium text-[var(--text-primary)]">{m.name}</span>
                    <span className="ml-2 text-xs text-[var(--text-subtle)]">({m.id})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {m.id === defaultModel ? (
                      <span className="rounded-full bg-[var(--success-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--success-text)]">
                        默认
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDefaultModel(m.id)}
                        className="text-[10px] text-[var(--text-muted)] hover:text-[var(--accent-text)]"
                      >
                        设为默认
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeModel(m.id)}
                      className="text-xs text-[var(--danger-text)] hover:opacity-90"
                    >
                      ✕
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-3 flex gap-2">
              <input
                value={newModelId}
                onChange={e => setNewModelId(e.target.value)}
                placeholder="模型 id"
                className={inputClass}
              />
              <input
                value={newModelName}
                onChange={e => setNewModelName(e.target.value)}
                placeholder="显示名称(可选)"
                className={inputClass}
              />
              <button
                type="button"
                onClick={addModel}
                className="shrink-0 rounded-[var(--radius-control)] border border-[var(--border-color)] bg-[var(--panel-soft)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--panel-muted)]"
              >
                + 添加
              </button>
            </div>
          </div>

          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={isTesting}
              className="rounded-[var(--radius-control)] border border-[var(--border-color)] bg-[var(--panel-soft)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--panel-muted)] disabled:opacity-60"
            >
              {isTesting ? '测试中...' : '测试连接'}
            </button>
            {testResult && (
              <span className={`text-xs ${testResult.ok ? 'text-[var(--success-text)]' : 'text-[var(--danger-text)]'}`}>
                {testResult.message || (testResult.ok ? 'OK' : 'Error')}
              </span>
            )}
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[var(--radius-control)] border border-[var(--border-color)] bg-[var(--panel-soft)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--panel-muted)]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                className="rounded-[var(--radius-control)] bg-[var(--primary-bg)] px-3 py-2 text-xs font-semibold text-[var(--primary-text)] transition hover:opacity-95"
              >
                {isEditing ? '保存' : '创建'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
