import React from 'react';
import type { WheelAction, AIProvider, ProviderProfile, ThemeMode } from '../types';
import { validateApiKey } from '../services/aiGateway';
import type { ProviderStore } from '../src/store/provider-store';
import { ConfigList } from './ConfigManager/ConfigList';
import { ConfigForm } from './ConfigManager/ConfigForm';
import { getImageModelDisplayName } from '../utils/modelLabels';
import { getDefaultBaseUrl, getRecommendedModels } from '../src/provider/catalog';

interface CanvasSettingsProps {
    isOpen: boolean;
    onClose: () => void;
    language: 'en' | 'zho';
    setLanguage: (lang: 'en' | 'zho') => void;
    themeMode: ThemeMode;
    resolvedTheme: 'light' | 'dark';
    setThemeMode: (mode: ThemeMode) => void;
    wheelAction: WheelAction;
    setWheelAction: (action: WheelAction) => void;
    imageAspectRatio: string;
    imageResolution: string;
    setImageAspectRatio: (ratio: string) => void;
    setImageResolution: (size: string) => void;
    t: (key: string) => string;
    providerStore: ProviderStore;
    clearKeysOnExit: boolean;
    setClearKeysOnExit: (value: boolean) => void;
}

const imageAspectOptions = ['1:1', '16:9', '9:16', '4:3', '3:4'];
const imageResolutionOptions = ['512', '1K', '2K', '4K'];

export const CanvasSettings = React.memo(function CanvasSettings({
    isOpen,
    onClose,
    language,
    setLanguage,
    themeMode,
    resolvedTheme,
	    setThemeMode,
	    wheelAction,
	    setWheelAction,
	    imageAspectRatio,
	    imageResolution,
	    setImageAspectRatio,
	    setImageResolution,
	    providerStore,
	    clearKeysOnExit,
	    setClearKeysOnExit,
	}: CanvasSettingsProps) {
	    const [provider, setProvider] = React.useState<AIProvider>('google');
	    const [apiKey, setApiKey] = React.useState('');
	    const [baseUrl, setBaseUrl] = React.useState(getDefaultBaseUrl('google', 'image'));
	    const [displayName, setDisplayName] = React.useState('');
	    const [showKey, setShowKey] = React.useState(false);
	    const [isValidating, setIsValidating] = React.useState(false);
	    const [validationResult, setValidationResult] = React.useState<{ ok: boolean; message?: string } | null>(null);
	    const [showConfigForm, setShowConfigForm] = React.useState(false);
	    const [editingProfile, setEditingProfile] = React.useState<ProviderProfile | null>(null);

	    if (!isOpen) return null;

	    const isDark = resolvedTheme === 'dark';
	    const inputClass =
	        'w-full rounded-[var(--radius-control)] border border-[var(--border-color)] bg-[var(--panel-strong)] px-3 py-2.5 text-sm text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-subtle)] focus:border-[var(--border-strong)]';
	    const chipClass =
	        'rounded-full border border-[var(--border-color)] bg-[var(--panel-soft)] px-3 py-2 text-sm text-[var(--text-secondary)] transition hover:bg-[var(--panel-muted)]';

    const maskKey = (key: string) => {
        if (key.length < 10) return '****';
        return `${key.slice(0, 4)}****${key.slice(-4)}`;
    };

	    const handleProviderChange = (next: AIProvider) => {
	        setProvider(next);
	        setBaseUrl(getDefaultBaseUrl(next, 'image'));
	    };

    const handleSaveKey = async () => {
        if (!apiKey.trim()) return;

        // 先验证 key 是否有效
        setIsValidating(true);
        setValidationResult(null);
        const result = await validateApiKey(provider, apiKey.trim(), baseUrl.trim() || undefined);
        setIsValidating(false);
        setValidationResult(result);

	        if (!result.ok) return; // 验证失败不保存

	        const recommended = getRecommendedModels(provider, 'image');
	        const defaultModel = recommended[0]?.id || '';
	        const id = providerStore.addProfile({
	            provider,
	            capabilities: ['image'],
	            apiKey: apiKey.trim(),
	            baseUrl: baseUrl.trim() || undefined,
	            name: displayName.trim() || undefined,
	            modelsByCapability: { image: recommended },
	            defaultModelByCapability: defaultModel ? { image: defaultModel } : {},
	            extraConfig: undefined,
	        });
	        providerStore.updateProfile(id, { statusByCapability: { image: 'ok' } });
	        providerStore.setActiveProfile('image', id);
	        if (defaultModel) providerStore.setActiveModel('image', defaultModel);
	        setApiKey('');
	        setDisplayName('');
	        setValidationResult(null);
	    };

	    return (
	        <div className="theme-aware fixed inset-0 z-[100] flex items-center justify-center bg-black/35 backdrop-blur-sm" onClick={onClose}>
	            <div
	                className="relative max-h-[88vh] w-[92%] max-w-[680px] overflow-y-auto rounded-[var(--radius-panel)] border border-[var(--border-color)] bg-[var(--panel-bg)] p-6 shadow-[var(--shadow-elevated)]"
	                onClick={(event) => event.stopPropagation()}
	            >
                <div className="mb-6 flex items-center justify-between">
                    <div>
	                        <h3 className="text-xl font-semibold text-[var(--text-primary)]">设置</h3>
	                        <p className="mt-1 text-sm text-[var(--text-muted)]">
	                            管理主题模式、交互方式、API 能力和默认模型。
	                        </p>
	                    </div>
	                    <button
	                        type="button"
	                        onClick={onClose}
	                        className="flex h-10 w-10 items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-color)] text-[var(--text-muted)] transition hover:bg-[var(--panel-muted)]"
	                    >
	                        ×
	                    </button>
	                </div>

                <div className="space-y-6">
                    <section className="space-y-3">
                        <div className={`text-xs font-semibold uppercase tracking-[0.18em] ${isDark ? 'text-[#667085]' : 'text-[#98A2B3]'}`}>
                            界面主题
                        </div>
                        <div className="grid gap-3 md:grid-cols-3">
                            {([
                                ['light', '浅色模式', '明亮白板与柔和面板'],
                                ['dark', '黑夜模式', '深色工作台与高对比内容'],
                                ['system', '跟随系统', '自动跟随设备主题'],
                            ] as Array<[ThemeMode, string, string]>).map(([mode, title, description]) => (
                                <button
                                    key={mode}
                                    type="button"
                                    onClick={() => setThemeMode(mode)}
                                    className={`rounded-[24px] border p-4 text-left transition ${
                                        themeMode === mode
                                            ? isDark
                                                ? 'border-[#4B5B78] bg-[#1B2330] shadow-[0_10px_30px_rgba(0,0,0,0.18)]'
                                                : 'border-[#B2CCFF] bg-[#EEF4FF] shadow-[0_10px_30px_rgba(23,92,211,0.08)]'
                                            : isDark
                                                ? 'border-[#2A3140] bg-[#161A22] hover:bg-[#1B2029]'
                                                : 'border-[#E4E7EC] bg-[#F8FAFC] hover:bg-white'
                                    }`}
                                >
                                    <div className="mb-3 flex items-center justify-between">
                                        <div className={`text-sm font-semibold ${isDark ? 'text-[#F3F4F6]' : 'text-[#101828]'}`}>{title}</div>
                                        {themeMode === mode && (
                                            <span className={`rounded-full px-2 py-1 text-[11px] font-medium ${
                                                isDark ? 'bg-[#7CB4FF]/20 text-[#7CB4FF]' : 'bg-[#DCEBFF] text-[#175CD3]'
                                            }`}>
                                                当前
                                            </span>
                                        )}
                                    </div>
                                    <div className={`mb-4 text-xs ${isDark ? 'text-[#98A2B3]' : 'text-[#667085]'}`}>{description}</div>
                                    <div className={`grid h-16 grid-cols-[1fr_56px] gap-2 rounded-2xl p-2 ${
                                        mode === 'dark' || (mode === 'system' && resolvedTheme === 'dark')
                                            ? 'bg-[#0F141C]'
                                            : 'bg-white'
                                    }`}>
                                        <div className={`rounded-xl border ${
                                            mode === 'dark' || (mode === 'system' && resolvedTheme === 'dark')
                                                ? 'border-[#2A3140] bg-[#161A22]'
                                                : 'border-[#E4E7EC] bg-[#F8FAFC]'
                                        }`} />
                                        <div className={`rounded-xl border ${
                                            mode === 'dark' || (mode === 'system' && resolvedTheme === 'dark')
                                                ? 'border-[#2A3140] bg-[#12151B]'
                                                : 'border-[#E4E7EC] bg-white'
                                        }`} />
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>

                    <section className="space-y-3">
                        <div className={`text-xs font-semibold uppercase tracking-[0.18em] ${isDark ? 'text-[#667085]' : 'text-[#98A2B3]'}`}>
                            语言与交互
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                            <div className={`rounded-2xl p-3 ${isDark ? 'bg-[#161A22]' : 'bg-[#F8FAFC]'}`}>
                                <div className={`mb-2 text-sm font-medium ${isDark ? 'text-[#D0D5DD]' : 'text-[#344054]'}`}>语言</div>
                                <div className={`inline-flex w-full rounded-full border p-1 ${isDark ? 'border-[#2A3140] bg-[#12151B]' : 'border-[#E4E7EC] bg-white'}`}>
                                    {([
                                        ['en', 'English'],
                                        ['zho', '中文'],
                                    ] as Array<['en' | 'zho', string]>).map(([value, label]) => (
                                        <button
                                            key={value}
                                            type="button"
                                            onClick={() => setLanguage(value)}
                                            className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                                                language === value
                                                    ? isDark
                                                        ? 'bg-[#F3F4F6] text-[#111827]'
                                                        : 'bg-[#111827] text-white'
                                                    : isDark
                                                        ? 'text-[#98A2B3]'
                                                        : 'text-[#667085]'
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className={`rounded-2xl p-3 ${isDark ? 'bg-[#161A22]' : 'bg-[#F8FAFC]'}`}>
                                <div className={`mb-2 text-sm font-medium ${isDark ? 'text-[#D0D5DD]' : 'text-[#344054]'}`}>滚轮行为</div>
                                <div className={`inline-flex w-full rounded-full border p-1 ${isDark ? 'border-[#2A3140] bg-[#12151B]' : 'border-[#E4E7EC] bg-white'}`}>
                                    {([
                                        ['zoom', '缩放'],
                                        ['pan', '平移'],
                                    ] as Array<[WheelAction, string]>).map(([value, label]) => (
                                        <button
                                            key={value}
                                            type="button"
                                            onClick={() => setWheelAction(value)}
                                            className={`flex-1 rounded-full px-3 py-2 text-sm transition ${
                                                wheelAction === value
                                                    ? isDark
                                                        ? 'bg-[#F3F4F6] text-[#111827]'
                                                        : 'bg-[#111827] text-white'
                                                    : isDark
                                                        ? 'text-[#98A2B3]'
                                                        : 'text-[#667085]'
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </section>

	                    {/* ── Video Provider Profiles (CRUD) ─────────────────── */}
	                    <section className="space-y-3">
	                        <div className="flex items-center justify-between">
	                            <div className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-subtle)]">
	                                视频 Provider 配置
	                            </div>
	                            <button
	                                type="button"
	                                onClick={() => { setEditingProfile(null); setShowConfigForm(true); }}
	                                className="rounded-full border border-[var(--border-color)] bg-[var(--panel-soft)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--panel-muted)]"
	                            >
	                                + 新建
	                            </button>
	                        </div>
	                        <ConfigList
	                            profiles={providerStore.profilesForCapability('video')}
	                            activeProfileId={providerStore.selections.activeProfileIdByCapability.video ?? null}
	                            onSelect={(id) => providerStore.setActiveProfile('video', id)}
	                            onEdit={(profile) => { setEditingProfile(profile); setShowConfigForm(true); }}
	                            onDelete={providerStore.deleteProfile}
	                            onTest={(profile) => providerStore.validateProfile(profile.id, 'video')}
	                        />
	                    </section>

                    <section className="space-y-3">
                        <div className={`text-xs font-semibold uppercase tracking-[0.18em] ${isDark ? 'text-[#667085]' : 'text-[#98A2B3]'}`}>
                            API 配置
                        </div>
                        <div className={`rounded-[24px] border p-4 ${isDark ? 'border-[#2A3140] bg-[#161A22]' : 'border-[#E4E7EC] bg-[#F8FAFC]'}`}>
                            <div className="grid gap-3 md:grid-cols-2">
                                <select value={provider} onChange={(event) => handleProviderChange(event.target.value as AIProvider)} className={inputClass}>
                                    <option value="google">Google</option>
                                    <option value="openai">OpenAI</option>
                                    <option value="stability">Stability</option>
                                    <option value="custom">Custom</option>
                                </select>
                                <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="备注名称（可选）" className={inputClass} />
                            </div>

                            <div className="mt-3 space-y-3">
                                <div className="flex gap-2">
                                    <input
                                        value={apiKey}
                                        onChange={(event) => setApiKey(event.target.value)}
                                        type={showKey ? 'text' : 'password'}
                                        placeholder="粘贴 API Key"
                                        className={inputClass}
                                    />
                                    <button type="button" onClick={() => setShowKey(prev => !prev)} className={chipClass}>
                                        {showKey ? '隐藏' : '显示'}
                                    </button>
                                </div>

                                <input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="Base URL（可选）" className={inputClass} />

                                <div className={`rounded-xl px-3 py-2 text-sm ${isDark ? 'bg-[#1B2029] text-[#98A2B3]' : 'bg-[#F8FAFC] text-[#667085]'}`}>
                                    该 API 仅用于图片生成
                                </div>

                                <button
                                    type="button"
                                    onClick={handleSaveKey}
                                    disabled={!apiKey.trim() || isValidating}
                                    className={`rounded-full px-4 py-2.5 text-sm font-medium transition disabled:cursor-not-allowed ${
                                        isDark
                                            ? 'bg-[#F3F4F6] text-[#111827] hover:bg-white disabled:bg-[#3A4458] disabled:text-[#98A2B3]'
                                            : 'bg-[#111827] text-white hover:bg-[#0F172A] disabled:bg-[#D0D5DD]'
                                    }`}
                                >
                                    {isValidating ? '验证中...' : '验证并保存'}
                                </button>

	                                {validationResult && (
	                                    <div
	                                        className={`mt-2 rounded-[var(--radius-control)] px-3 py-2 text-sm ${
	                                            validationResult.ok
	                                                ? 'bg-[var(--success-bg)] text-[var(--success-text)]'
	                                                : 'bg-[var(--danger-bg)] text-[var(--danger-text)]'
	                                        }`}
	                                    >
	                                        {validationResult.ok
	                                            ? '✓ Key 验证通过，已保存'
	                                            : `✗ 验证失败：${validationResult.message || 'API Key 无效'}`
	                                        }
	                                    </div>
	                                )}
                            </div>
	                        </div>

	                        <div className="space-y-2">
		                            {providerStore.profilesForCapability('image').length === 0 ? (
		                                <div className="rounded-[var(--radius-card)] border border-dashed border-[var(--border-color)] bg-[var(--panel-soft)] px-4 py-6 text-center text-sm text-[var(--text-muted)]">
		                                    <div className="font-medium text-[var(--text-secondary)]">还没有配置图片 Provider</div>
		                                    <div className="mt-1 text-xs">
		                                        在上方选择供应商、粘贴 Key，点击「验证并保存」即可开始使用图片生成能力
		                                    </div>
		                                </div>
		                            ) : (
		                                providerStore.profilesForCapability('image').map(profile => {
		                                    const status = profile.statusByCapability?.image || 'unknown';
		                                    const statusDotClass =
		                                        status === 'ok'
		                                            ? 'bg-[var(--success-text)]'
		                                            : status === 'error'
		                                                ? 'bg-[var(--danger-text)]'
		                                                : 'bg-[var(--warning-text)]';

		                                    return (
		                                        <div
		                                            key={profile.id}
		                                            className="flex items-center justify-between rounded-[var(--radius-card)] border border-[var(--border-color)] bg-[var(--panel-strong)] px-4 py-3"
		                                        >
		                                            <div className="min-w-0">
		                                                <div className="flex items-center gap-2">
		                                                    <span
		                                                        className={`inline-block h-2 w-2 rounded-full ${statusDotClass}`}
		                                                        title={
		                                                            status === 'ok'
		                                                                ? '已验证'
		                                                                : status === 'error'
		                                                                    ? '验证失败'
		                                                                    : '未验证'
		                                                        }
		                                                    />
		                                                    <span className="truncate text-sm font-medium text-[var(--text-primary)]">
		                                                        {profile.name || profile.provider}
		                                                    </span>
		                                                </div>
		                                                <div className="mt-1 text-xs text-[var(--text-muted)]">{maskKey(profile.apiKey)}</div>
		                                                <div className="mt-2 inline-flex rounded-full bg-[var(--panel-muted)] px-2 py-1 text-[11px] text-[var(--text-muted)]">
		                                                    图片
		                                                </div>
		                                            </div>
		                                            <div className="ml-3 flex items-center gap-2">
		                                                {providerStore.selections.activeProfileIdByCapability.image === profile.id ? (
		                                                    <span className="rounded-full bg-[var(--success-bg)] px-3 py-2 text-xs font-medium text-[var(--success-text)]">
		                                                        当前
		                                                    </span>
		                                                ) : (
		                                                    <button
		                                                        type="button"
		                                                        onClick={() => providerStore.setActiveProfile('image', profile.id)}
		                                                        className={chipClass}
		                                                    >
		                                                        设为当前
		                                                    </button>
		                                                )}
		                                                <button
		                                                    type="button"
		                                                    onClick={() => providerStore.deleteProfile(profile.id)}
		                                                    className="rounded-full border border-[var(--border-color)] bg-[var(--panel-soft)] px-3 py-2 text-xs font-medium text-[var(--danger-text)] transition hover:bg-[var(--panel-muted)]"
		                                                >
		                                                    删除
		                                                </button>
		                                            </div>
		                                        </div>
		                                    );
		                                })
		                            )}
		                        </div>

	                            <div className="mt-3 rounded-[var(--radius-card)] border border-[var(--border-color)] bg-[var(--panel-soft)] p-3">
	                                <label className="flex items-center justify-between gap-3">
	                                    <div>
	                                        <div className="text-sm font-medium text-[var(--text-secondary)]">退出时清除 Provider Keys</div>
	                                        <div className="mt-1 text-xs text-[var(--text-muted)]">下次打开需要重新输入 API Key</div>
	                                    </div>
	                                    <input
	                                        type="checkbox"
	                                        checked={clearKeysOnExit}
	                                        onChange={(e) => setClearKeysOnExit(e.target.checked)}
	                                        className="h-5 w-5"
	                                    />
	                                </label>
	                            </div>
	                    </section>

		                    <section className="space-y-3">
		                        <div className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--text-subtle)]">
		                            图片模型与参数
		                        </div>
		                        <div className="grid gap-3 md:grid-cols-2">
		                            <label className="rounded-[var(--radius-card)] bg-[var(--panel-soft)] p-3">
		                                <div className="mb-2 text-sm font-medium text-[var(--text-secondary)]">图片模型</div>
		                                <select
	                                        value={providerStore.getActiveModelId('image') || ''}
	                                        onChange={(event) => providerStore.setActiveModel('image', event.target.value)}
	                                        className={inputClass}
	                                    >
		                                    {providerStore.getAvailableModels('image').map(model => (
	                                            <option key={model.id} value={model.id}>{getImageModelDisplayName(model.id) || model.name}</option>
	                                        ))}
		                                </select>
		                            </label>
		                            <label className="rounded-[var(--radius-card)] bg-[var(--panel-soft)] p-3">
		                                <div className="mb-2 text-sm font-medium text-[var(--text-secondary)]">图片画幅 (Gemini)</div>
		                                <select value={imageAspectRatio} onChange={(event) => setImageAspectRatio(event.target.value)} className={inputClass}>
	                                    {imageAspectOptions.map(r => <option key={r} value={r}>{r}</option>)}
	                                </select>
		                            </label>
		                            <label className="rounded-[var(--radius-card)] bg-[var(--panel-soft)] p-3">
	                                <div className="mb-2 text-sm font-medium text-[var(--text-secondary)]">图片分辨率 (Gemini)</div>
	                                <select value={imageResolution} onChange={(event) => setImageResolution(event.target.value)} className={inputClass}>
	                                    {imageResolutionOptions.map(r => <option key={r} value={r}>{r}</option>)}
	                                </select>
	                                <div className="mt-1 text-[11px] text-[var(--text-subtle)]">3.x 支持 512/1K/2K/4K；2.5 系列仅支持画幅</div>
	                            </label>
		                        </div>
		                    </section>
                </div>
            </div>

            {/* ConfigForm 弹窗 */}
            {showConfigForm && (
                <ConfigForm
                    editProfile={editingProfile}
                    onSave={(draft) => { providerStore.addProfile(draft); }}
                    onUpdate={(id, patch) => { providerStore.updateProfile(id, patch); }}
                    onClose={() => { setShowConfigForm(false); setEditingProfile(null); }}
                />
            )}
        </div>
    );
});
