import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import type { CharacterLockProfile, ThemeMode, UserEffect, WheelAction } from '../../types';
import { appStore } from '../../utils/localforageStore';

const PREFS_KEY = 'making.preferences.v1';

const LEGACY_THEME_KEY = 'themeMode.v1';
const LEGACY_CLEAR_KEYS_ON_EXIT = 'security.clearKeysOnExit';
const LEGACY_CHARACTER_LOCKS = 'characterLocks.v1';
const LEGACY_ACTIVE_CHARACTER_LOCK = 'characterLocks.activeId';
const LEGACY_USER_EFFECTS = 'userEffects';
const LEGACY_LAYER_PANEL_MINIMIZED = 'layerPanelMinimized';
const LEGACY_INSPIRATION_PANEL_MINIMIZED = 'inspirationPanelMinimized';

export type PreferencesState = {
  hydrated: boolean;
  language: 'en' | 'zho';
  themeMode: ThemeMode;
  wheelAction: WheelAction;
  imageAspectRatio: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
  imageResolution: '512' | '1K' | '2K' | '4K';
  clearKeysOnExit: boolean;
  characterLocks: CharacterLockProfile[];
  activeCharacterLockId: string | null;
  userEffects: UserEffect[];
  isLayerPanelMinimized: boolean;
  isInspirationPanelMinimized: boolean;
};

type Action =
  | { type: 'hydrate'; payload: Omit<PreferencesState, 'hydrated'> }
  | { type: 'setLanguage'; value: PreferencesState['language'] }
  | { type: 'setThemeMode'; value: ThemeMode }
  | { type: 'setWheelAction'; value: WheelAction }
  | { type: 'setImageAspectRatio'; value: PreferencesState['imageAspectRatio'] }
  | { type: 'setImageResolution'; value: PreferencesState['imageResolution'] }
  | { type: 'setClearKeysOnExit'; value: boolean }
  | { type: 'setCharacterLocks'; value: CharacterLockProfile[] }
  | { type: 'setActiveCharacterLockId'; value: string | null }
  | { type: 'setUserEffects'; value: UserEffect[] }
  | { type: 'addUserEffect'; value: UserEffect }
  | { type: 'deleteUserEffect'; id: string }
  | { type: 'setLayerPanelMinimized'; value: boolean }
  | { type: 'setInspirationPanelMinimized'; value: boolean };

const initialState: PreferencesState = {
  hydrated: false,
  language: 'en',
  themeMode: 'system',
  wheelAction: 'zoom',
  imageAspectRatio: '1:1',
  imageResolution: '1K',
  clearKeysOnExit: false,
  characterLocks: [],
  activeCharacterLockId: null,
  userEffects: [],
  isLayerPanelMinimized: false,
  isInspirationPanelMinimized: false,
};

function reducer(state: PreferencesState, action: Action): PreferencesState {
  switch (action.type) {
    case 'hydrate':
      return { hydrated: true, ...action.payload };
    case 'setLanguage':
      return { ...state, language: action.value };
    case 'setThemeMode':
      return { ...state, themeMode: action.value };
    case 'setWheelAction':
      return { ...state, wheelAction: action.value };
    case 'setImageAspectRatio':
      return { ...state, imageAspectRatio: action.value };
    case 'setImageResolution':
      return { ...state, imageResolution: action.value };
    case 'setClearKeysOnExit':
      return { ...state, clearKeysOnExit: action.value };
    case 'setCharacterLocks':
      return { ...state, characterLocks: action.value };
    case 'setActiveCharacterLockId':
      return { ...state, activeCharacterLockId: action.value };
    case 'setUserEffects':
      return { ...state, userEffects: action.value };
    case 'addUserEffect':
      return { ...state, userEffects: [...state.userEffects, action.value] };
    case 'deleteUserEffect':
      return { ...state, userEffects: state.userEffects.filter(e => e.id !== action.id) };
    case 'setLayerPanelMinimized':
      return { ...state, isLayerPanelMinimized: action.value };
    case 'setInspirationPanelMinimized':
      return { ...state, isInspirationPanelMinimized: action.value };
    default:
      return state;
  }
}

async function loadPersistedPreferences(): Promise<Omit<PreferencesState, 'hydrated'> | null> {
  try {
    const raw = await appStore.getItem<string>(PREFS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Omit<PreferencesState, 'hydrated'>;
  } catch {
    return null;
  }
}

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function migrateLegacyPreferences(): Promise<Omit<PreferencesState, 'hydrated'>> {
  const themeMode = (localStorage.getItem(LEGACY_THEME_KEY) as ThemeMode | null) || initialState.themeMode;
  const clearKeysOnExit = localStorage.getItem(LEGACY_CLEAR_KEYS_ON_EXIT) === 'true';
  const characterLocks = safeJsonParse<CharacterLockProfile[]>(
    localStorage.getItem(LEGACY_CHARACTER_LOCKS),
    [],
  );
  const activeCharacterLockId = localStorage.getItem(LEGACY_ACTIVE_CHARACTER_LOCK) || null;
  const userEffects = safeJsonParse<UserEffect[]>(localStorage.getItem(LEGACY_USER_EFFECTS), []);
  const isLayerPanelMinimized = localStorage.getItem(LEGACY_LAYER_PANEL_MINIMIZED) === 'true';
  const isInspirationPanelMinimized = localStorage.getItem(LEGACY_INSPIRATION_PANEL_MINIMIZED) === 'true';

  const migrated: Omit<PreferencesState, 'hydrated'> = {
    ...initialState,
    themeMode,
    clearKeysOnExit,
    characterLocks,
    activeCharacterLockId,
    userEffects,
    isLayerPanelMinimized,
    isInspirationPanelMinimized,
  };

  await appStore.setItem(PREFS_KEY, JSON.stringify(migrated));

  localStorage.removeItem(LEGACY_THEME_KEY);
  localStorage.removeItem(LEGACY_CLEAR_KEYS_ON_EXIT);
  localStorage.removeItem(LEGACY_CHARACTER_LOCKS);
  localStorage.removeItem(LEGACY_ACTIVE_CHARACTER_LOCK);
  localStorage.removeItem(LEGACY_USER_EFFECTS);
  localStorage.removeItem(LEGACY_LAYER_PANEL_MINIMIZED);
  localStorage.removeItem(LEGACY_INSPIRATION_PANEL_MINIMIZED);

  return migrated;
}

type PreferencesStoreValue = {
  hydrated: boolean;
  language: PreferencesState['language'];
  themeMode: ThemeMode;
  wheelAction: WheelAction;
  imageAspectRatio: PreferencesState['imageAspectRatio'];
  imageResolution: PreferencesState['imageResolution'];
  clearKeysOnExit: boolean;
  characterLocks: CharacterLockProfile[];
  activeCharacterLockId: string | null;
  userEffects: UserEffect[];
  setLanguage: (lang: PreferencesState['language']) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setWheelAction: (action: WheelAction) => void;
  setImageAspectRatio: (ratio: PreferencesState['imageAspectRatio']) => void;
  setImageResolution: (size: PreferencesState['imageResolution']) => void;
  setClearKeysOnExit: (value: boolean) => void;
  setCharacterLocks: (locks: CharacterLockProfile[]) => void;
  setActiveCharacterLockId: (id: string | null) => void;
  setUserEffects: (effects: UserEffect[]) => void;
  addUserEffect: (effect: UserEffect) => void;
  deleteUserEffect: (id: string) => void;
};

const PreferencesStoreContext = createContext<PreferencesStoreValue | null>(null);

export function PreferencesStoreProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const persistDebounceRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const persisted = await loadPersistedPreferences();
      if (cancelled) return;
      const payload = persisted ?? (await migrateLegacyPreferences());
      if (cancelled) return;
      dispatch({ type: 'hydrate', payload });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!state.hydrated) return;
    if (persistDebounceRef.current) window.clearTimeout(persistDebounceRef.current);
    persistDebounceRef.current = window.setTimeout(() => {
      const { hydrated: _hydrated, ...persistable } = state;
      appStore.setItem(PREFS_KEY, JSON.stringify(persistable)).catch(err => console.error('Persist preferences failed:', err));
    }, 200);
  }, [state]);

  const setLanguage = useCallback((lang: PreferencesState['language']) => dispatch({ type: 'setLanguage', value: lang }), []);
  const setThemeMode = useCallback((mode: ThemeMode) => dispatch({ type: 'setThemeMode', value: mode }), []);
  const setWheelAction = useCallback((action: WheelAction) => dispatch({ type: 'setWheelAction', value: action }), []);
  const setImageAspectRatio = useCallback((ratio: PreferencesState['imageAspectRatio']) => dispatch({ type: 'setImageAspectRatio', value: ratio }), []);
  const setImageResolution = useCallback((size: PreferencesState['imageResolution']) => dispatch({ type: 'setImageResolution', value: size }), []);
  const setClearKeysOnExit = useCallback((value: boolean) => dispatch({ type: 'setClearKeysOnExit', value }), []);
  const setCharacterLocks = useCallback((locks: CharacterLockProfile[]) => dispatch({ type: 'setCharacterLocks', value: locks }), []);
  const setActiveCharacterLockId = useCallback((id: string | null) => dispatch({ type: 'setActiveCharacterLockId', value: id }), []);
  const setUserEffects = useCallback((effects: UserEffect[]) => dispatch({ type: 'setUserEffects', value: effects }), []);
  const addUserEffect = useCallback((effect: UserEffect) => dispatch({ type: 'addUserEffect', value: effect }), []);
  const deleteUserEffect = useCallback((id: string) => dispatch({ type: 'deleteUserEffect', id }), []);

  const value: PreferencesStoreValue = useMemo(
    () => ({
      hydrated: state.hydrated,
      language: state.language,
      themeMode: state.themeMode,
      wheelAction: state.wheelAction,
      imageAspectRatio: state.imageAspectRatio,
      imageResolution: state.imageResolution,
      clearKeysOnExit: state.clearKeysOnExit,
      characterLocks: state.characterLocks,
      activeCharacterLockId: state.activeCharacterLockId,
      userEffects: state.userEffects,
      setLanguage,
      setThemeMode,
      setWheelAction,
      setImageAspectRatio,
      setImageResolution,
      setClearKeysOnExit,
      setCharacterLocks,
      setActiveCharacterLockId,
      setUserEffects,
      addUserEffect,
      deleteUserEffect,
    }),
    [
      addUserEffect,
      deleteUserEffect,
      setActiveCharacterLockId,
      setCharacterLocks,
      setClearKeysOnExit,
      setImageAspectRatio,
      setImageResolution,
      setLanguage,
      setThemeMode,
      setUserEffects,
      setWheelAction,
      state.activeCharacterLockId,
      state.characterLocks,
      state.clearKeysOnExit,
      state.hydrated,
      state.imageAspectRatio,
      state.imageResolution,
      state.language,
      state.themeMode,
      state.userEffects,
      state.wheelAction,
    ],
  );

  return <PreferencesStoreContext.Provider value={value}>{children}</PreferencesStoreContext.Provider>;
}

export function usePreferencesStore(): PreferencesStoreValue {
  const ctx = useContext(PreferencesStoreContext);
  if (!ctx) throw new Error('usePreferencesStore must be used within PreferencesStoreProvider');
  return ctx;
}

