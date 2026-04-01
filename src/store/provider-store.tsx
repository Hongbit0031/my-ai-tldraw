import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import type { AICapability, AIProvider, ProviderModelOption, ProviderProfile, UserApiKey } from '../../types';
import { appStore } from '../../utils/localforageStore';
import { decryptKeys, saveVaultEncrypted } from '../../utils/keyVault';
import { getDefaultBaseUrl, getExtraFields, getRecommendedModels } from '../provider/catalog';
import { validateApiKey } from '../../services/aiGateway';

const PROFILES_KEY = 'making.providerProfiles.v1';
const SELECTIONS_KEY = 'making.providerSelections.v1';
const VAULT_KEY = 'making.providerKeys.v1.vault';

const LEGACY_USER_KEYS_VAULT_KEY = 'userApiKeys.v1.vault';
const LEGACY_USER_KEYS_PLAIN_KEY = 'userApiKeys.v1';
const LEGACY_API_CONFIGS_KEY = 'apiConfigs.v2';
const LEGACY_MODEL_PREFERENCE_KEY = 'modelPreference.v1';

type ProviderKeyVault = Record<string, string>;

type ProviderSelections = {
  activeProfileIdByCapability: Partial<Record<AICapability, string>>;
  activeModelIdByCapability: Partial<Record<AICapability, string>>;
};

type ProviderState = {
  hydrated: boolean;
  profiles: ProviderProfile[];
  selections: ProviderSelections;
};

type HydratePayload = {
  profiles: ProviderProfile[];
  selections: ProviderSelections;
};

type Action =
  | { type: 'hydrate'; payload: HydratePayload }
  | { type: 'addProfile'; payload: ProviderProfile }
  | { type: 'updateProfile'; id: string; patch: Partial<ProviderProfile> }
  | { type: 'deleteProfile'; id: string }
  | { type: 'setActiveProfile'; capability: AICapability; id: string | null }
  | { type: 'setActiveModel'; capability: AICapability; modelId: string | null }
  | { type: 'setStatus'; id: string; capability: AICapability; status: 'unknown' | 'ok' | 'error' }
  | { type: 'clearSecrets' };

const initialState: ProviderState = {
  hydrated: false,
  profiles: [],
  selections: { activeProfileIdByCapability: {}, activeModelIdByCapability: {} },
};

function reducer(state: ProviderState, action: Action): ProviderState {
  switch (action.type) {
    case 'hydrate':
      return { hydrated: true, profiles: action.payload.profiles, selections: action.payload.selections };
    case 'addProfile':
      return { ...state, profiles: [action.payload, ...state.profiles] };
    case 'updateProfile':
      return {
        ...state,
        profiles: state.profiles.map(p =>
          p.id === action.id ? { ...p, ...action.patch, updatedAt: Date.now() } : p,
        ),
      };
    case 'deleteProfile': {
      const nextProfiles = state.profiles.filter(p => p.id !== action.id);
      const nextSelections: ProviderSelections = {
        activeProfileIdByCapability: { ...state.selections.activeProfileIdByCapability },
        activeModelIdByCapability: { ...state.selections.activeModelIdByCapability },
      };
      for (const cap of Object.keys(nextSelections.activeProfileIdByCapability) as AICapability[]) {
        if (nextSelections.activeProfileIdByCapability[cap] === action.id) {
          nextSelections.activeProfileIdByCapability[cap] = null as any;
          nextSelections.activeModelIdByCapability[cap] = null as any;
        }
      }
      return { ...state, profiles: nextProfiles, selections: nextSelections };
    }
    case 'setActiveProfile':
      return {
        ...state,
        selections: {
          ...state.selections,
          activeProfileIdByCapability: {
            ...state.selections.activeProfileIdByCapability,
            [action.capability]: action.id,
          },
        },
      };
    case 'setActiveModel':
      return {
        ...state,
        selections: {
          ...state.selections,
          activeModelIdByCapability: {
            ...state.selections.activeModelIdByCapability,
            [action.capability]: action.modelId,
          },
        },
      };
    case 'setStatus':
      return {
        ...state,
        profiles: state.profiles.map(p => {
          if (p.id !== action.id) return p;
          return {
            ...p,
            statusByCapability: { ...(p.statusByCapability || {}), [action.capability]: action.status },
            updatedAt: Date.now(),
          };
        }),
      };
    case 'clearSecrets':
      return {
        ...state,
        profiles: state.profiles.map(p => ({
          ...p,
          apiKey: '',
          statusByCapability: p.capabilities.reduce((acc, cap) => {
            acc[cap] = 'unknown';
            return acc;
          }, {} as NonNullable<ProviderProfile['statusByCapability']>),
          updatedAt: Date.now(),
        })),
      };
    default:
      return state;
  }
}

function nowId(prefix = 'pp'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

function normalizeModels(models: ProviderModelOption[] | undefined): ProviderModelOption[] {
  return (models || []).filter(m => !!m?.id).map(m => ({ id: m.id.trim(), name: (m.name || m.id).trim() }));
}

function stripApiKey(profile: ProviderProfile): Omit<ProviderProfile, 'apiKey'> {
  const { apiKey: _apiKey, ...rest } = profile;
  return rest;
}

async function loadPersistedProfiles(): Promise<Omit<ProviderProfile, 'apiKey'>[] | null> {
  try {
    const raw = await appStore.getItem<string>(PROFILES_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function loadPersistedSelections(): Promise<ProviderSelections | null> {
  try {
    const raw = await appStore.getItem<string>(SELECTIONS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ProviderSelections;
  } catch {
    return null;
  }
}

async function loadPersistedVault(): Promise<ProviderKeyVault | null> {
  try {
    const raw = await appStore.getItem<string>(VAULT_KEY);
    if (!raw) return null;
    const decrypted = await decryptKeys<ProviderKeyVault>(raw);
    return decrypted ?? null;
  } catch {
    return null;
  }
}

function deobfuscate(encoded: string): string {
  try {
    return decodeURIComponent(escape(atob(encoded)));
  } catch {
    return encoded;
  }
}

function inferLegacyCapabilitiesByProvider(provider: AIProvider): AICapability[] {
  switch (provider) {
    case 'google':
    case 'openai':
    case 'stability':
    case 'custom':
      return ['image'];
    default:
      return ['image'];
  }
}

function buildProfileFromLegacyUserKey(item: Partial<UserApiKey>): ProviderProfile | null {
  if (!item?.id || !item.provider || !item.key) return null;
  const capabilities =
    Array.isArray(item.capabilities) && item.capabilities.length > 0
      ? (item.capabilities as AICapability[])
      : inferLegacyCapabilitiesByProvider(item.provider);

  const modelsByCapability: ProviderProfile['modelsByCapability'] = {};
  const defaultModelByCapability: ProviderProfile['defaultModelByCapability'] = {};

  for (const cap of capabilities) {
    const recommended = getRecommendedModels(item.provider, cap);
    const normalized = normalizeModels(recommended);
    if (normalized.length > 0) {
      modelsByCapability[cap] = normalized;
      defaultModelByCapability[cap] = item.defaultModel && normalized.some(m => m.id === item.defaultModel)
        ? item.defaultModel
        : normalized[0].id;
    }
  }

  const now = Date.now();
  return {
    id: item.id,
    provider: item.provider,
    capabilities,
    apiKey: item.key,
    baseUrl: item.baseUrl,
    name: item.name,
    modelsByCapability,
    defaultModelByCapability,
    extraConfig: undefined,
    statusByCapability: capabilities.reduce((acc, cap) => {
      acc[cap] = item.status || 'unknown';
      return acc;
    }, {} as NonNullable<ProviderProfile['statusByCapability']>),
    createdAt: item.createdAt || now,
    updatedAt: item.updatedAt || now,
  };
}

type LegacyAPIConfigState = {
  configs: Array<{
    id: string;
    name: string;
    provider: 'banana' | 'google_veo' | 'openai_sora' | 'custom';
    apiKey: string;
    apiBaseUrl: string;
    models: Array<{ id: string; name: string }>;
    defaultModel: string;
    extraConfig?: Record<string, string>;
    createdAt: number;
    updatedAt: number;
  }>;
  activeConfigId: string | null;
  activeModelId: string | null;
};

function mapLegacyConfigProvider(provider: LegacyAPIConfigState['configs'][number]['provider']): AIProvider {
  if (provider === 'google_veo') return 'google';
  if (provider === 'openai_sora') return 'openai';
  return provider;
}

function buildProfileFromLegacyAPIConfig(cfg: LegacyAPIConfigState['configs'][number]): ProviderProfile {
  const models = normalizeModels(cfg.models as ProviderModelOption[]);
  const defaultModel = cfg.defaultModel || models[0]?.id || '';
  return {
    id: cfg.id,
    provider: mapLegacyConfigProvider(cfg.provider),
    capabilities: ['video'],
    apiKey: cfg.apiKey,
    baseUrl: cfg.apiBaseUrl,
    name: cfg.name,
    modelsByCapability: { video: models },
    defaultModelByCapability: { video: defaultModel },
    extraConfig: cfg.extraConfig,
    statusByCapability: { video: 'unknown' },
    createdAt: cfg.createdAt || Date.now(),
    updatedAt: cfg.updatedAt || Date.now(),
  };
}

function ensureUniqueProfileIds(profiles: ProviderProfile[]): ProviderProfile[] {
  const used = new Set<string>();
  return profiles.map(p => {
    if (!used.has(p.id)) {
      used.add(p.id);
      return p;
    }
    const nextId = nowId('pp');
    used.add(nextId);
    return { ...p, id: nextId };
  });
}

function chooseInitialSelections(
  profiles: ProviderProfile[],
  legacyModelPreferenceRaw: string | null,
  legacyApiConfigActive: { activeConfigId: string | null; activeModelId: string | null } | null,
): ProviderSelections {
  const selections: ProviderSelections = { activeProfileIdByCapability: {}, activeModelIdByCapability: {} };

  const pickFirstForCapability = (cap: AICapability) =>
    profiles.find(p => p.capabilities.includes(cap))?.id ?? null;

  // Image selections
  const legacyImageModel = (() => {
    if (!legacyModelPreferenceRaw) return null;
    try {
      const parsed = JSON.parse(legacyModelPreferenceRaw) as { imageModel?: string };
      return parsed.imageModel || null;
    } catch {
      return null;
    }
  })();

  const imageProfiles = profiles.filter(p => p.capabilities.includes('image'));
  const defaultImageProfile = imageProfiles.find(p => (p as any).isDefault) ?? imageProfiles[0];
  selections.activeProfileIdByCapability.image = defaultImageProfile?.id ?? pickFirstForCapability('image');

  if (legacyImageModel) {
    selections.activeModelIdByCapability.image = legacyImageModel;
  } else {
    const activeProfile = profiles.find(p => p.id === selections.activeProfileIdByCapability.image);
    const fallback =
      activeProfile?.defaultModelByCapability.image ||
      activeProfile?.modelsByCapability.image?.[0]?.id ||
      null;
    selections.activeModelIdByCapability.image = fallback;
  }

  // Video selections (from legacy api config store)
  if (legacyApiConfigActive?.activeConfigId) {
    selections.activeProfileIdByCapability.video = legacyApiConfigActive.activeConfigId;
    selections.activeModelIdByCapability.video = legacyApiConfigActive.activeModelId;
  } else {
    selections.activeProfileIdByCapability.video = pickFirstForCapability('video');
    const activeVideoProfile = profiles.find(p => p.id === selections.activeProfileIdByCapability.video);
    selections.activeModelIdByCapability.video =
      activeVideoProfile?.defaultModelByCapability.video ||
      activeVideoProfile?.modelsByCapability.video?.[0]?.id ||
      null;
  }

  return selections;
}

async function migrateIfNeeded(): Promise<HydratePayload> {
  const persisted = await loadPersistedProfiles();
  const persistedSelections = await loadPersistedSelections();
  const persistedVault = await loadPersistedVault();

  if (persisted && persisted.length > 0) {
    const profilesWithKeys: ProviderProfile[] = persisted.map(p => {
      const apiKey = (persistedVault && (persistedVault as any)[(p as any).id]) || '';
      const modelsByCapability = (p as any).modelsByCapability || {};
      const defaultModelByCapability = (p as any).defaultModelByCapability || {};
      return {
        ...(p as any),
        apiKey,
        modelsByCapability,
        defaultModelByCapability,
      } as ProviderProfile;
    });

    return {
      profiles: profilesWithKeys,
      selections: persistedSelections || { activeProfileIdByCapability: {}, activeModelIdByCapability: {} },
    };
  }

  // ── Legacy migration ──────────────────────────────────────────
  const migratedProfiles: ProviderProfile[] = [];

  // 1) Legacy userApiKeys vault (encrypted localStorage) or plaintext
  const legacyVaultRaw = localStorage.getItem(LEGACY_USER_KEYS_VAULT_KEY);
  const legacyPlainRaw = localStorage.getItem(LEGACY_USER_KEYS_PLAIN_KEY);
  const legacyUserKeyList: Array<Partial<UserApiKey>> = [];

  if (legacyVaultRaw) {
    const decrypted = await decryptKeys<Array<Partial<UserApiKey>>>(legacyVaultRaw);
    if (Array.isArray(decrypted)) legacyUserKeyList.push(...decrypted);
  } else if (legacyPlainRaw) {
    try {
      const parsed = JSON.parse(legacyPlainRaw);
      if (Array.isArray(parsed)) legacyUserKeyList.push(...parsed);
    } catch {
      // ignore
    }
  }

  for (const item of legacyUserKeyList) {
    const profile = buildProfileFromLegacyUserKey(item);
    if (profile) migratedProfiles.push(profile);
  }

  // 2) Legacy apiConfigs store (obfuscated localStorage)
  let legacyApiConfigActive: { activeConfigId: string | null; activeModelId: string | null } | null = null;
  const legacyApiConfigsRaw = localStorage.getItem(LEGACY_API_CONFIGS_KEY);
  if (legacyApiConfigsRaw) {
    try {
      const parsed = JSON.parse(legacyApiConfigsRaw) as LegacyAPIConfigState;
      if (parsed && Array.isArray(parsed.configs)) {
        for (const cfg of parsed.configs) {
          const profile = buildProfileFromLegacyAPIConfig({
            ...cfg,
            apiKey: deobfuscate(cfg.apiKey || ''),
          });
          migratedProfiles.push(profile);
        }
        legacyApiConfigActive = { activeConfigId: parsed.activeConfigId, activeModelId: parsed.activeModelId };
      }
    } catch {
      // ignore
    }
  }

  const profilesUnique = ensureUniqueProfileIds(migratedProfiles);
  const legacyModelPreferenceRaw = localStorage.getItem(LEGACY_MODEL_PREFERENCE_KEY);
  const selections = chooseInitialSelections(profilesUnique, legacyModelPreferenceRaw, legacyApiConfigActive);

  // Persist migrated data (profiles + vault + selections) and clean up legacy keys.
  const vault: ProviderKeyVault = {};
  for (const p of profilesUnique) {
    if (p.apiKey) vault[p.id] = p.apiKey;
  }

  await saveVaultEncrypted(VAULT_KEY, vault);
  await appStore.setItem(PROFILES_KEY, JSON.stringify(profilesUnique.map(stripApiKey)));
  await appStore.setItem(SELECTIONS_KEY, JSON.stringify(selections));

  if (legacyVaultRaw) localStorage.removeItem(LEGACY_USER_KEYS_VAULT_KEY);
  if (legacyPlainRaw) localStorage.removeItem(LEGACY_USER_KEYS_PLAIN_KEY);
  if (legacyApiConfigsRaw) localStorage.removeItem(LEGACY_API_CONFIGS_KEY);
  if (legacyModelPreferenceRaw) localStorage.removeItem(LEGACY_MODEL_PREFERENCE_KEY);

  return { profiles: profilesUnique, selections };
}

async function persistState(state: ProviderState): Promise<void> {
  const vault: ProviderKeyVault = {};
  for (const p of state.profiles) {
    if (p.apiKey) vault[p.id] = p.apiKey;
  }
  await saveVaultEncrypted(VAULT_KEY, vault);
  await appStore.setItem(PROFILES_KEY, JSON.stringify(state.profiles.map(stripApiKey)));
  await appStore.setItem(SELECTIONS_KEY, JSON.stringify(state.selections));
}

type ProviderStoreValue = {
  hydrated: boolean;
  profiles: ProviderProfile[];
  selections: ProviderSelections;
  profilesForCapability: (capability: AICapability) => ProviderProfile[];
  getActiveProfile: (capability: AICapability) => ProviderProfile | null;
  getAvailableModels: (capability: AICapability) => ProviderModelOption[];
  getActiveModelId: (capability: AICapability) => string | null;
  getEffectiveBaseUrl: (profile: ProviderProfile, capability: AICapability) => string;
  addProfile: (draft: Omit<ProviderProfile, 'id' | 'createdAt' | 'updatedAt' | 'statusByCapability'>) => string;
  updateProfile: (id: string, patch: Partial<Omit<ProviderProfile, 'id' | 'createdAt'>>) => void;
  deleteProfile: (id: string) => void;
  setActiveProfile: (capability: AICapability, id: string | null) => void;
  setActiveModel: (capability: AICapability, modelId: string | null) => void;
  validateProfile: (id: string, capability: AICapability) => Promise<{ ok: boolean; message?: string }>;
  clearSecrets: () => Promise<void>;
  clearAll: () => Promise<void>;
};

const ProviderStoreContext = createContext<ProviderStoreValue | null>(null);

export function ProviderStoreProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const persistDebounceRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const payload = await migrateIfNeeded();
      if (cancelled) return;
      hydratedRef.current = true;
      dispatch({ type: 'hydrate', payload });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist (debounced) after hydration
  useEffect(() => {
    if (!state.hydrated || !hydratedRef.current) return;
    if (persistDebounceRef.current) window.clearTimeout(persistDebounceRef.current);
    persistDebounceRef.current = window.setTimeout(() => {
      persistState(state).catch(err => console.error('Persist provider store failed:', err));
    }, 250);
  }, [state]);

  const profilesForCapability = useCallback(
    (capability: AICapability) => state.profiles.filter(p => p.capabilities.includes(capability)),
    [state.profiles],
  );

  const getActiveProfile = useCallback(
    (capability: AICapability) => {
      const id = state.selections.activeProfileIdByCapability[capability];
      if (id) return state.profiles.find(p => p.id === id) ?? null;
      const first = state.profiles.find(p => p.capabilities.includes(capability)) ?? null;
      return first;
    },
    [state.profiles, state.selections.activeProfileIdByCapability],
  );

  const getEffectiveBaseUrl = useCallback((profile: ProviderProfile, capability: AICapability) => {
    const base = profile.baseUrl?.trim();
    if (base) return base;
    return getDefaultBaseUrl(profile.provider, capability);
  }, []);

  const getAvailableModels = useCallback(
    (capability: AICapability) => {
      const active = getActiveProfile(capability);
      const list = active?.modelsByCapability?.[capability];
      if (list && list.length > 0) return normalizeModels(list);
      if (!active) return [];
      return normalizeModels(getRecommendedModels(active.provider, capability));
    },
    [getActiveProfile],
  );

  const getActiveModelId = useCallback(
    (capability: AICapability) => {
      const selected = state.selections.activeModelIdByCapability[capability];
      if (selected) return selected;
      const active = getActiveProfile(capability);
      return (
        active?.defaultModelByCapability?.[capability] ||
        active?.modelsByCapability?.[capability]?.[0]?.id ||
        null
      );
    },
    [getActiveProfile, state.selections.activeModelIdByCapability],
  );

  const addProfile = useCallback(
    (draft: Omit<ProviderProfile, 'id' | 'createdAt' | 'updatedAt' | 'statusByCapability'>) => {
      const now = Date.now();
      const statusByCapability = draft.capabilities.reduce((acc, cap) => {
        acc[cap] = 'unknown';
        return acc;
      }, {} as NonNullable<ProviderProfile['statusByCapability']>);

      const profile: ProviderProfile = {
        ...draft,
        id: nowId(),
        createdAt: now,
        updatedAt: now,
        modelsByCapability: draft.modelsByCapability || {},
        defaultModelByCapability: draft.defaultModelByCapability || {},
        statusByCapability,
      };
      dispatch({ type: 'addProfile', payload: profile });
      return profile.id;
    },
    [],
  );

  const updateProfile = useCallback((id: string, patch: Partial<Omit<ProviderProfile, 'id' | 'createdAt'>>) => {
    dispatch({ type: 'updateProfile', id, patch: patch as Partial<ProviderProfile> });
  }, []);

  const deleteProfile = useCallback((id: string) => dispatch({ type: 'deleteProfile', id }), []);

  const setActiveProfile = useCallback((capability: AICapability, id: string | null) => {
    dispatch({ type: 'setActiveProfile', capability, id });
  }, []);

  const setActiveModel = useCallback((capability: AICapability, modelId: string | null) => {
    dispatch({ type: 'setActiveModel', capability, modelId });
  }, []);

  const validateProfile = useCallback(
    async (id: string, capability: AICapability) => {
      const profile = state.profiles.find(p => p.id === id);
      if (!profile) return { ok: false, message: '配置不存在' };
      const apiKey = profile.apiKey?.trim();
      if (!apiKey) return { ok: false, message: 'API Key 为空' };

      const baseUrl = getEffectiveBaseUrl(profile, capability);

      // Special handling for Google video (needs projectId)
      if (profile.provider === 'google' && capability === 'video') {
        const missing = getExtraFields('google', 'video').filter(f => !(profile.extraConfig?.[f] || '').trim());
        if (missing.length > 0) {
          dispatch({ type: 'setStatus', id, capability, status: 'error' });
          return { ok: false, message: `缺少字段：${missing.join(', ')}` };
        }

        try {
          const projectId = (profile.extraConfig?.projectId || '').trim();
	          const url = `${baseUrl.replace(/\/$/, '')}/projects/${projectId}/locations/us-central1/publishers/google/models`;
          const res = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${apiKey}` } });
          if (res.ok) {
            dispatch({ type: 'setStatus', id, capability, status: 'ok' });
            return { ok: true, message: '连接成功 ✓' };
          }
          dispatch({ type: 'setStatus', id, capability, status: 'error' });
          return { ok: false, message: `HTTP ${res.status}` };
        } catch (err) {
          dispatch({ type: 'setStatus', id, capability, status: 'error' });
          return { ok: false, message: err instanceof Error ? err.message : '网络错误' };
        }
      }

      const result = await validateApiKey(profile.provider as AIProvider, apiKey, baseUrl || undefined);
      dispatch({ type: 'setStatus', id, capability, status: result.ok ? 'ok' : 'error' });
      return result;
    },
    [getEffectiveBaseUrl, state.profiles],
  );

  const clearAll = useCallback(async () => {
    await appStore.removeItem(PROFILES_KEY);
    await appStore.removeItem(SELECTIONS_KEY);
    await appStore.removeItem(VAULT_KEY);
    dispatch({ type: 'hydrate', payload: { profiles: [], selections: { activeProfileIdByCapability: {}, activeModelIdByCapability: {} } } });
  }, []);

  const clearSecrets = useCallback(async () => {
    await appStore.removeItem(VAULT_KEY);
    dispatch({ type: 'clearSecrets' });
  }, []);

  const value: ProviderStoreValue = useMemo(
    () => ({
      hydrated: state.hydrated,
      profiles: state.profiles,
      selections: state.selections,
      profilesForCapability,
      getActiveProfile,
      getAvailableModels,
      getActiveModelId,
      getEffectiveBaseUrl,
      addProfile,
      updateProfile,
      deleteProfile,
      setActiveProfile,
      setActiveModel,
      validateProfile,
      clearSecrets,
      clearAll,
    }),
    [
      addProfile,
      clearSecrets,
      clearAll,
      deleteProfile,
      getActiveModelId,
      getActiveProfile,
      getAvailableModels,
      getEffectiveBaseUrl,
      profilesForCapability,
      setActiveModel,
      setActiveProfile,
      state.hydrated,
      state.profiles,
      state.selections,
      updateProfile,
      validateProfile,
    ],
  );

  return <ProviderStoreContext.Provider value={value}>{children}</ProviderStoreContext.Provider>;
}

export function useProviderStore(): ProviderStoreValue {
  const ctx = useContext(ProviderStoreContext);
  if (!ctx) throw new Error('useProviderStore must be used within ProviderStoreProvider');
  return ctx;
}

export type ProviderStore = ReturnType<typeof useProviderStore>;
