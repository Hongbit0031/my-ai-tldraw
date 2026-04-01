/**
 * ConfigList — ProviderProfile 列表（用于视频 capability 配置管理）
 *
 * 展示所有已保存的 Provider Profile，支持切换激活、编辑、测试、删除。
 */

import React, { useState } from 'react';
import type { ProviderProfile } from '../../types';

interface ConfigListProps {
  profiles: ProviderProfile[];
  activeProfileId: string | null;
  onSelect: (id: string) => void;
  onEdit: (profile: ProviderProfile) => void;
  onDelete: (id: string) => void;
  onTest: (profile: ProviderProfile) => Promise<{ ok: boolean; message?: string }>;
}

export const ConfigList: React.FC<ConfigListProps> = ({
  profiles,
  activeProfileId,
  onSelect,
  onEdit,
  onDelete,
  onTest,
}) => {
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message?: string }>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const maskKey = (key: string) => {
    if (!key || key.length < 10) return '****';
    return `${key.slice(0, 4)}····${key.slice(-4)}`;
  };

  const handleTest = async (profile: ProviderProfile) => {
    setTestingId(profile.id);
    const result = await onTest(profile);
    setTestResults(prev => ({ ...prev, [profile.id]: result }));
    setTestingId(null);
  };

  const handleDelete = (id: string) => {
    if (confirmDeleteId === id) {
      onDelete(id);
      setConfirmDeleteId(null);
    } else {
      setConfirmDeleteId(id);
      setTimeout(() => setConfirmDeleteId(null), 3000);
    }
  };

  const chipClass =
    'rounded-full border border-[var(--border-color)] bg-[var(--panel-soft)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--panel-muted)]';

  if (profiles.length === 0) {
    return (
      <div className="rounded-[var(--radius-card)] border border-dashed border-[var(--border-color)] bg-[var(--panel-soft)] px-4 py-8 text-center text-sm text-[var(--text-muted)]">
        <div className="font-medium text-[var(--text-secondary)]">还没有视频 Provider 配置</div>
        <div className="mt-1 text-xs">点击「新建」来添加你的第一个配置</div>
      </div>
    );
  }

  return (
    <div className="theme-aware space-y-2">
      {profiles.map(profile => {
        const isActive = profile.id === activeProfileId;
        const testResult = testResults[profile.id];
        const models = profile.modelsByCapability.video ?? [];
        const defaultModel = profile.defaultModelByCapability.video;

        return (
          <div
            key={profile.id}
            onClick={() => onSelect(profile.id)}
            className={`cursor-pointer rounded-[var(--radius-card)] border p-4 transition ${
              isActive
                ? 'border-[var(--border-strong)] bg-[var(--accent-bg)] shadow-[var(--shadow-soft)]'
                : 'border-[var(--border-color)] bg-[var(--panel-strong)] hover:bg-[var(--panel-soft)]'
            }`}
          >
            <div className="flex items-start justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={`inline-block h-2.5 w-2.5 rounded-full ${isActive ? 'bg-[var(--success-text)]' : 'bg-[var(--border-strong)]'}`} />
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    {profile.name?.trim() || profile.provider}
                  </span>
                  <span className="rounded-full bg-[var(--panel-muted)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                    {profile.provider}
                  </span>
                </div>

                <div className="mt-1.5 text-xs font-mono text-[var(--text-subtle)]">
                  Key: {maskKey(profile.apiKey)}
                </div>

                <div className="mt-2 flex flex-wrap gap-1">
                  {models.map(m => (
                    <span
                      key={m.id}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        m.id === defaultModel
                          ? 'bg-[var(--accent-bg)] text-[var(--accent-text)]'
                          : 'bg-[var(--panel-muted)] text-[var(--text-muted)]'
                      }`}
                    >
                      {m.name}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-2" onClick={e => e.stopPropagation()}>
              <button type="button" onClick={() => onEdit(profile)} className={chipClass}>
                编辑
              </button>
              <button
                type="button"
                onClick={() => handleTest(profile)}
                disabled={testingId === profile.id}
                className={chipClass}
              >
                {testingId === profile.id ? '测试中...' : '测试'}
              </button>
              <button
                type="button"
                onClick={() => handleDelete(profile.id)}
                className={`rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition ${
                  confirmDeleteId === profile.id
                    ? 'border-[var(--danger-text)] bg-[var(--danger-bg)] text-[var(--danger-text)]'
                    : 'border-[var(--border-color)] bg-[var(--panel-soft)] text-[var(--danger-text)] hover:bg-[var(--panel-muted)]'
                }`}
              >
                {confirmDeleteId === profile.id ? '确认删除？' : '删除'}
              </button>

              {testResult && (
                <span className={`ml-auto text-[11px] ${testResult.ok ? 'text-[var(--success-text)]' : 'text-[var(--danger-text)]'}`}>
                  {testResult.message || (testResult.ok ? 'OK' : 'Error')}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
