





import React, { useState, useRef, useCallback, useEffect, useMemo, useDeferredValue } from 'react';
import { Toolbar } from './components/Toolbar';
import { Loader } from './components/Loader';
import { CanvasSettings } from './components/CanvasSettings';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import type { Tool, Point, Element, ImageElement, PathElement, ShapeElement, TextElement, ArrowElement, LineElement, GroupElement, Board, VideoElement, GenerationNodeElement, AssetLibrary, AssetCategory, AssetItem, GenerationHistoryItem, ChatAttachment, CharacterLockProfile, UserEffect } from './types';
import { AssetLibraryPanel } from './components/AssetLibraryPanel';
import { InspirationPanel } from './components/InspirationPanel';
import { RightPanel } from './components/RightPanel';
import { AssetAddModal } from './components/AssetAddModal';
import { loadAssetLibrary, addAsset, removeAsset, renameAsset, migrateAssetLibraryFromLocalStorage } from './utils/assetStorage';
import { loadGenerationHistory, addGenerationHistoryItem, migrateHistoryFromLocalStorage } from './utils/generationHistory';
import {
    migrateBoardsFromLocalStorage,
    loadBoards as loadBoardsFromDB,
    saveBoards as saveBoardsToDB,
    loadActiveBoardId as loadActiveBoardIdFromDB,
    saveActiveBoardId as saveActiveBoardIdToDB,
} from './utils/boardStorage';
import { editImage, setGeminiRuntimeConfig } from './services/geminiService';
import { generateImageWithProvider } from './services/aiGateway';
import { fileToDataUrl } from './utils/fileUtils';
import { translations } from './translations';
import { rasterizeElement, rasterizeElements, rasterizeMask } from './utils/rasterize';
import { ProviderStoreProvider, useProviderStore } from './src/store/provider-store';
import { PreferencesStoreProvider, usePreferencesStore } from './src/store/preferences-store';
import type { PreferencesDispatch } from './src/store/preferences-store';
import { getCompactChromeMetrics } from './utils/uiScale';

const generateId = crypto.randomUUID;
const clamp = (val: number, min: number, max: number) => Math.min(max, Math.max(min, val));
const GENERATION_NODE_GAP = 40;
const GENERATION_NODE_PROGRESS_START = 6;
const GENERATION_NODE_PROGRESS_CAP = 92;
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 10;

const RESOLUTION_TO_PX: Record<string, number> = {
    '512': 512,
    '1K': 1024,
    '2K': 2048,
    '4K': 4096,
};
const SNAP_THRESHOLD = 6; // pixels in screen space

// ─── 画布尺寸计算 ─────────────────────────────────────────────────────────────

const getGenerationSizeFromSettings = (aspectRatio: string, resolution: string) => {
    const base = RESOLUTION_TO_PX[resolution] ?? 1024;
    const [w, h] = aspectRatio.split(':').map(Number);
    const ratio = w > 0 && h > 0 ? w / h : 1;
    if (ratio >= 1) {
        return { width: base, height: Math.max(1, Math.round(base / ratio)) };
    }
    return { width: Math.max(1, Math.round(base * ratio)), height: base };
};

// ─── 类型别名 ─────────────────────────────────────────────────────────────────

type Rect = { x: number; y: number; width: number; height: number };
type Guide = { type: 'v' | 'h'; position: number; start: number; end: number };
type MouseMoveSnapshot = { clientX: number; clientY: number; shiftKey: boolean };
type DragSession = {
    movingElementIds: Set<string>;
    startPositions: Map<string, { x: number; y: number } | Point[]>;
};
type GenerationNodeRuntime = {
    progress: number;
    status: 'running' | 'failed';
    message?: string;
};

// ─── 几何算法 ────────────────────────────────────────────────────────────────

// Ray-casting algorithm to check if a point is inside a polygon
const isPointInPolygon = (point: Point, polygon: Point[]): boolean => {
    let isInside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i].x, yi = polygon[i].y;
        const xj = polygon[j].x, yj = polygon[j].y;
        const intersect = ((yi > point.y) !== (yj > point.y)) &&
            (point.x < (xj - xi) * (point.y - yi) / (yj - yi) + xi);
        if (intersect) isInside = !isInside;
    }
    return isInside;
};

const createNewBoard = (name: string): Board => {
    const id = generateId();
    return {
        id,
        name,
        elements: [],
        history: [[]],
        historyIndex: 0,
        panOffset: { x: 0, y: 0 },
        zoom: 1,
        canvasBackgroundColor: '#FFFFFF',
    };
};

const DEFAULT_BOARD: Board = createNewBoard('Board 1');

const THEME_PALETTES = {
    light: {
        appBackground: '#f3f5f9',
        canvasBackground: '#f7f8fb',
        uiBgColor: 'rgba(255, 255, 255, 0.92)',
        buttonBgColor: '#111827',
    },
    dark: {
        appBackground: '#0c0f14',
        canvasBackground: '#11151c',
        uiBgColor: 'rgba(18, 21, 27, 0.94)',
        buttonBgColor: '#f3f4f6',
    },
} as const;

const loadBoardsFromStorage = async (): Promise<Board[]> => {
    const loaded = await loadBoardsFromDB();
    if (loaded.length > 0) return loaded;
    return [DEFAULT_BOARD];
};

const AppInner: React.FC = () => {
    const [boards, setBoards] = useState<Board[]>([DEFAULT_BOARD]);
    const [activeBoardId, setActiveBoardId] = useState<string>(DEFAULT_BOARD.id);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            await migrateBoardsFromLocalStorage();
            const loadedBoards = await loadBoardsFromStorage();
            if (cancelled) return;
            const nextBoards = loadedBoards.length ? loadedBoards : [DEFAULT_BOARD];
            setBoards(nextBoards);
            const savedActiveId = await loadActiveBoardIdFromDB();
            if (cancelled) return;
            const fallbackId = nextBoards[0]?.id || DEFAULT_BOARD.id;
            const nextActiveId =
                savedActiveId && nextBoards.some(b => b.id === savedActiveId) ? savedActiveId : fallbackId;
            setActiveBoardId(nextActiveId);
        })();
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            await migrateHistoryFromLocalStorage();
            const history = await loadGenerationHistory();
            if (!cancelled) setGenerationHistory(history);
        })();
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            await migrateAssetLibraryFromLocalStorage();
            const lib = await loadAssetLibrary();
            if (!cancelled) setAssetLibrary(lib);
        })();
        return () => { cancelled = true; };
    }, []);

    const activeBoard = useMemo(() => {
        return boards.find(b => b.id === activeBoardId) ?? boards[0];
    }, [boards, activeBoardId]);

    const { elements, history, historyIndex, panOffset, zoom } = activeBoard;

    const [activeTool, setActiveTool] = useState<Tool>('select');
    const [drawingOptions, setDrawingOptions] = useState({ strokeColor: '#111827', strokeWidth: 5 });
    const [selectedElementIds, setSelectedElementIds] = useState<string[]>([]);
    const [selectionBox, setSelectionBox] = useState<Rect | null>(null);
    const [alignmentGuides, setAlignmentGuides] = useState<Guide[]>([]);
    const [prompt, setPrompt] = useState('');
    const [promptAttachments, setPromptAttachments] = useState<ChatAttachment[]>([]);
    const [chatAttachments, setChatAttachments] = useState<ChatAttachment[]>([]);
    // @ 瀵洜鏁ら崗鍐 id 閸掓銆冮敍鍫㈡暠 PromptBar 閸︺劎鏁ら幋椋庡仯閸戣崵鏁撻幋鎰閸氬本顒炴潻鍥ㄦ降閿?
    const [mentionedElementIds, setMentionedElementIds] = useState<string[]>([]);
    const [loadingCount, setLoadingCount] = useState(0);
    const [generationNodeRuntime, setGenerationNodeRuntime] = useState<Record<string, GenerationNodeRuntime>>({});
	    const [error, setError] = useState<string | null>(null);
	    const [isSettingsPanelOpen, setIsSettingsPanelOpen] = useState(false);

        // Global error handlers (non-React async errors)
        useEffect(() => {
            const onUnhandledRejection = (event: PromiseRejectionEvent) => {
                const reason = (event as any).reason;
                const message =
                    reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'Unhandled rejection';
                setError(prev => prev ?? message);
                console.error('Unhandled rejection:', reason);
            };
            const onWindowError = (event: ErrorEvent) => {
                const message = event.error instanceof Error ? event.error.message : event.message || 'Window error';
                setError(prev => prev ?? message);
                console.error('Window error:', event.error || event.message);
            };

            window.addEventListener('unhandledrejection', onUnhandledRejection);
            window.addEventListener('error', onWindowError);
            return () => {
                window.removeEventListener('unhandledrejection', onUnhandledRejection);
                window.removeEventListener('error', onWindowError);
            };
        }, []);
    // ─── Panel Minimize State (Managed by Preferences Store) ───
    const { isLayerPanelMinimized, isInspirationPanelMinimized, preferencesDispatch } = usePreferencesStore();
    
    // Remove local state and useEffect persistence, using store instead
    const isLayerMinimized = isLayerPanelMinimized;
    const setIsLayerMinimized = (value: boolean | ((prev: boolean) => boolean)) => {
        const newValue = typeof value === 'function' ? value(isLayerMinimized) : value;
        preferencesDispatch({ type: 'setLayerPanelMinimized', value: newValue });
    };
    const isInspirationMinimized = isInspirationPanelMinimized;
    const setIsInspirationMinimized = (value: boolean | ((prev: boolean) => boolean)) => {
        const newValue = typeof value === 'function' ? value(isInspirationMinimized) : value;
        preferencesDispatch({ type: 'setInspirationPanelMinimized', value: newValue });
    };
    // ─── End Panel Minimize State ───
	    const [toolbarLeft, setToolbarLeft] = useState(68); // 瀹搞儱鍙块弽蹇曟畱 left 娴ｅ秶鐤?
	    const [rightPanelWidth, setRightPanelWidth] = useState(2); // 閸欏厖鏅堕棃銏℃緲鐎圭偤妾€硅棄瀹抽敍鍫㈡暏閿?PromptBar 閸氬本顒為敓?
	    const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
	    const [croppingState, setCroppingState] = useState<{ elementId: string; originalElement: ImageElement; cropBox: Rect } | null>(null);
    const [dragPreview, setDragPreview] = useState<{ movingElementIds: Set<string>; dx: number; dy: number } | null>(null);
    const dragPreviewRef = useRef<{ movingElementIds: Set<string>; dx: number; dy: number } | null>(null);
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number; elementId: string | null } | null>(null);
    const [assetLibrary, setAssetLibrary] = useState<AssetLibrary>({ character: [], scene: [], prop: [] });
    const [generationHistory, setGenerationHistory] = useState<GenerationHistoryItem[]>([]);
    const [isAssetPanelOpen, setIsAssetPanelOpen] = useState(false);
    const [addAssetModal, setAddAssetModal] = useState<{ open: boolean; dataUrl: string; mimeType: string; width: number; height: number } | null>(null);
    const boardsSaveTimerRef = useRef<number | null>(null);
    const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
    const generationTimersRef = useRef<Record<string, number>>({});
    const generationAnchorByBoardRef = useRef<Record<string, Rect>>({});
    const noop = useCallback(() => {}, []);
    const handleToggleLayerSidebar = useCallback(() => setIsLayerMinimized(prev => !prev), [preferencesDispatch, isLayerMinimized]);
    const handleToggleInspirationSidebar = useCallback(() => setIsInspirationMinimized(prev => !prev), [preferencesDispatch, isInspirationMinimized]);
    const handleOpenSettings = useCallback(() => setIsSettingsPanelOpen(true), []);
    const handleCloseSettings = useCallback(() => setIsSettingsPanelOpen(false), []);
    const handleCloseAssetModal = useCallback(() => setAddAssetModal(null), []);
    const handleSelectElementInSidebar = useCallback((id: string | null) => setSelectedElementIds(id ? [id] : []), []);
    const handleRemoveFromLibrary = useCallback((cat: AssetCategory, id: string) => setAssetLibrary(prev => removeAsset(prev, cat, id)), []);
    const handleRenameInLibrary = useCallback((cat: AssetCategory, id: string, name: string) => setAssetLibrary(prev => renameAsset(prev, cat, id, name)), []);
    
    // Panel minimize state persistence now handled by preferences-store
    
    useEffect(() => {
        const handleResize = () => setViewportWidth(window.innerWidth);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    useEffect(() => {
        return () => {
            if (mouseMoveRafId.current !== null) {
                cancelAnimationFrame(mouseMoveRafId.current);
            }
            if (wheelRafId.current !== null) {
                cancelAnimationFrame(wheelRafId.current);
            }
            Object.values(generationTimersRef.current).forEach(timerId => window.clearInterval(timerId));
            generationTimersRef.current = {};
        };
    }, []);

    const chromeMetrics = useMemo(() => getCompactChromeMetrics(viewportWidth), [viewportWidth]);

    useEffect(() => {
        if (boardsSaveTimerRef.current !== null) {
            window.clearTimeout(boardsSaveTimerRef.current);
        }
        boardsSaveTimerRef.current = window.setTimeout(() => {
            void saveBoardsToDB(boards).catch(err => {
                console.error('Persist boards failed:', err);
                setError(prev => prev ?? '保存画布到本地数据库失败，请稍后重试。');
            });
        }, 350);

        return () => {
            if (boardsSaveTimerRef.current !== null) {
                window.clearTimeout(boardsSaveTimerRef.current);
            }
        };
    }, [boards]);

    useEffect(() => {
        if (!activeBoardId) return;
        let cancelled = false;
        (async () => {
            try {
                await saveActiveBoardIdToDB(activeBoardId);
            } catch (err) {
                console.error('Persist active board failed:', err);
                if (!cancelled) setError(prev => prev ?? '保存当前画布 ID 到本地数据库失败。');
            }
        })();
        return () => { cancelled = true; };
    }, [activeBoardId]);
    
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const updateTheme = (event?: MediaQueryListEvent) => {
            setSystemTheme((event ? event.matches : media.matches) ? 'dark' : 'light');
        };

        updateTheme();
        if (typeof media.addEventListener === 'function') {
            media.addEventListener('change', updateTheme);
            return () => media.removeEventListener('change', updateTheme);
        }

        media.addListener(updateTheme);
        return () => media.removeListener(updateTheme);
    }, []);

    const [editingElement, setEditingElement] = useState<{ id: string; text: string; } | null>(null);
    const [lassoPath, setLassoPath] = useState<Point[] | null>(null);

    const providerStore = useProviderStore();
    const prefs = usePreferencesStore();
    const {
        language,
        setLanguage,
        themeMode,
        setThemeMode,
        wheelAction,
        setWheelAction,
        imageAspectRatio,
        imageResolution,
        setImageAspectRatio,
        setImageResolution,
        clearKeysOnExit,
        setClearKeysOnExit,
        characterLocks,
        activeCharacterLockId,
        setCharacterLocks,
        setActiveCharacterLockId,
        userEffects,
        addUserEffect,
        deleteUserEffect,
    } = prefs;

    const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(() => {
        if (typeof window === 'undefined') return 'light';
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    });
    const [progressMessage, setProgressMessage] = useState<string>('');
    const isLoading = loadingCount > 0;

    const resolvedTheme = themeMode === 'system' ? systemTheme : themeMode;
    const themePalette = THEME_PALETTES[resolvedTheme];
    const canvasBackgroundColor = themePalette.canvasBackground;

    const interactionMode = useRef<string | null>(null);
    const startPoint = useRef<Point>({ x: 0, y: 0 });
    const currentDrawingElementId = useRef<string | null>(null);
    const resizeStartInfo = useRef<{ originalElement: ImageElement | ShapeElement | TextElement | VideoElement; startCanvasPoint: Point; handle: string; shiftKey: boolean } | null>(null);
    const cropStartInfo = useRef<{ originalCropBox: Rect, startCanvasPoint: Point } | null>(null);
    const dragStartElementPositions = useRef<Map<string, {x: number, y: number} | Point[]>>(new Map());
    const dragSessionRef = useRef<DragSession | null>(null);
    const pendingMouseMoveRef = useRef<MouseMoveSnapshot | null>(null);
    const mouseMoveRafId = useRef<number | null>(null);
    const pendingWheelUpdate = useRef<{ zoom: number; panOffset: Point } | null>(null);
    const wheelRafId = useRef<number | null>(null);
    const processMouseMoveRef = useRef<(snapshot: MouseMoveSnapshot) => void>(() => {});
    const handleMouseUpRef = useRef<() => void>(() => {});
    const elementsRef = useRef(elements);
    const svgRef = useRef<SVGSVGElement>(null);
    const editingTextareaRef = useRef<HTMLTextAreaElement>(null);
    const previousToolRef = useRef<Tool>('select');
    const spacebarDownTime = useRef<number | null>(null);
    elementsRef.current = elements;
    const deferredElements = useDeferredValue(elements);

    useEffect(() => {
        setSelectedElementIds([]);
        setEditingElement(null);
        setCroppingState(null);
        setSelectionBox(null);
        setPrompt('');
    }, [activeBoardId]);

    useEffect(() => {
        if (!boards.length) return;
        if (!boards.some(board => board.id === activeBoardId)) {
            setActiveBoardId(boards[0].id);
        }
    }, [boards, activeBoardId]);

    useEffect(() => {
        if (activeCharacterLockId && !characterLocks.some(lock => lock.id === activeCharacterLockId)) {
            setActiveCharacterLockId(null);
            setCharacterLocks(prev => prev.map(lock => ({ ...lock, isActive: false })));
        }
    }, [characterLocks, activeCharacterLockId, setActiveCharacterLockId, setCharacterLocks]);

    useEffect(() => {
        if (!clearKeysOnExit) return;
        const handleBeforeUnload = () => { void providerStore.clearSecrets(); };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [clearKeysOnExit, providerStore]);

    const selectedImageModel = providerStore.getActiveModelId('image') || '';
    const activeImageProfile = providerStore.getActiveProfile('image');
    useEffect(() => {
        const provider = activeImageProfile?.provider;
        setGeminiRuntimeConfig({
            imageApiKey: provider === 'google' ? activeImageProfile?.apiKey : undefined,
            imageModel:
                provider === 'google' && selectedImageModel.startsWith('gemini')
                    ? selectedImageModel
                    : undefined,
            textToImageModel:
                provider === 'google' && selectedImageModel.startsWith('imagen')
                    ? selectedImageModel
                    : undefined,
            imageAspectRatio,
            imageSize: imageResolution,
        });
    }, [activeImageProfile, selectedImageModel, imageAspectRatio, imageResolution]);

    const handleAddUserEffect = useCallback((effect: UserEffect) => {
        addUserEffect(effect);
    }, [addUserEffect]);

    const handleDeleteUserEffect = useCallback((id: string) => {
        deleteUserEffect(id);
    }, [deleteUserEffect]);

    const selectedSingleImage = useMemo<ImageElement | null>(() => {
        if (selectedElementIds.length !== 1) return null;
        const selected = elements.find(el => el.id === selectedElementIds[0]);
        return selected && selected.type === 'image' ? selected : null;
    }, [elements, selectedElementIds]);

    const activeCharacterLock = useMemo(() => {
        if (!activeCharacterLockId) return null;
        return characterLocks.find(lock => lock.id === activeCharacterLockId) || null;
    }, [activeCharacterLockId, characterLocks]);

    const handleLockCharacterFromSelection = useCallback((name?: string) => {
        if (!selectedSingleImage) {
            setError('Please select an image before locking a character.');
            return;
        }
        const lockName = name?.trim() || selectedSingleImage.name || `Character ${characterLocks.length + 1}`;
        const descriptor = [
            `Character lock: ${lockName}.`,
            'Keep face, hairstyle, costume, body shape, and age consistent across all shots.',
            'Do not alter identity unless explicitly requested.',
        ].join(' ');

        const next: CharacterLockProfile = {
            id: generateId(),
            name: lockName,
            anchorElementId: selectedSingleImage.id,
            referenceImage: selectedSingleImage.href,
            descriptor,
            createdAt: Date.now(),
            isActive: true,
        };

        setCharacterLocks(prev => [...prev.map(lock => ({ ...lock, isActive: false })), next]);
        setActiveCharacterLockId(next.id);
        setError(null);
    }, [selectedSingleImage, characterLocks.length]);

    const handleSetActiveCharacterLock = useCallback((id: string | null) => {
        setActiveCharacterLockId(id);
        setCharacterLocks(prev =>
            prev.map(lock => ({ ...lock, isActive: id ? lock.id === id : false }))
        );
    }, []);

    const saveGenerationToHistory = useCallback((payload: {
        name?: string;
        dataUrl: string;
        mimeType: string;
        width: number;
        height: number;
        prompt: string;
    }) => {
        const item: GenerationHistoryItem = {
            id: generateId(),
            name: payload.name,
            dataUrl: payload.dataUrl,
            mimeType: payload.mimeType,
            width: payload.width,
            height: payload.height,
            prompt: payload.prompt,
            createdAt: Date.now(),
        };

        setGenerationHistory(prev => addGenerationHistoryItem(prev, item));
    }, []);

    const addChatAttachment = useCallback((payload: Omit<ChatAttachment, 'id'>) => {
        setChatAttachments(prev => {
            const exists = prev.some(item => item.href === payload.href);
            if (exists) return prev;
            return [...prev, { ...payload, id: generateId() }];
        });
    }, []);

    const addPromptAttachment = useCallback((payload: Omit<ChatAttachment, 'id'>) => {
        setPromptAttachments(prev => {
            const exists = prev.some(item => item.href === payload.href);
            if (exists) return prev;
            return [...prev, { ...payload, id: generateId() }];
        });
    }, []);

    const handleAddAttachmentFromCanvas = useCallback((payload: { id: string; name?: string; href: string; mimeType: string }) => {
        addChatAttachment({
            name: payload.name || `Canvas ${payload.id.slice(-4)}`,
            href: payload.href,
            mimeType: payload.mimeType,
            source: 'canvas',
        });
    }, [addChatAttachment]);

    const handleAddAttachmentFiles = useCallback(async (files: FileList | File[]) => {
        const list = Array.from(files).filter(file => file.type.startsWith('image/'));
        if (list.length === 0) return;
        try {
            const dataList = await Promise.all(list.map(fileToDataUrl));
            dataList.forEach((item, index) => {
                addChatAttachment({
                    name: list[index].name || `Upload ${index + 1}`,
                    href: item.dataUrl,
                    mimeType: item.mimeType,
                    source: 'upload',
                });
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Attachment upload failed.';
            setError(message);
        }
    }, [addChatAttachment]);

    const handleAddPromptAttachmentFiles = useCallback(async (files: FileList | File[]) => {
        const list = Array.from(files).filter(file => file.type.startsWith('image/'));
        if (list.length === 0) return;
        try {
            const dataList = await Promise.all(list.map(fileToDataUrl));
            dataList.forEach((item, index) => {
                addPromptAttachment({
                    name: list[index].name || `Upload ${index + 1}`,
                    href: item.dataUrl,
                    mimeType: item.mimeType,
                    source: 'upload',
                });
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Attachment upload failed.';
            setError(message);
        }
    }, [addPromptAttachment]);

    const handleRemoveChatAttachment = useCallback((id: string) => {
        setChatAttachments(prev => prev.filter(item => item.id !== id));
    }, []);

    const handleRemovePromptAttachment = useCallback((id: string) => {
        setPromptAttachments(prev => prev.filter(item => item.id !== id));
    }, []);

    const t = useCallback((key: string, ...args: any[]): any => {
        const keys = key.split('.');
        let result: any = translations[language];
        for (const k of keys) {
            result = result?.[k];
        }
        if (typeof result === 'function') {
            return result(...args);
        }
        return result || key;
    }, [language]);

    useEffect(() => {
        const root = document.documentElement;
        root.dataset.theme = resolvedTheme;
        root.style.setProperty('--ui-bg-color', themePalette.uiBgColor);
        root.style.setProperty('--button-bg-color', themePalette.buttonBgColor);
        document.body.style.backgroundColor = themePalette.appBackground;
    }, [resolvedTheme, themePalette]);

    // (moved below commitAction)

    const beginLoading = useCallback(() => {
        setLoadingCount(prev => prev + 1);
    }, []);

    const endLoading = useCallback(() => {
        setLoadingCount(prev => Math.max(0, prev - 1));
    }, []);

    const clearGenerationTimer = useCallback((nodeId: string) => {
        const timerId = generationTimersRef.current[nodeId];
        if (timerId != null) {
            window.clearInterval(timerId);
            delete generationTimersRef.current[nodeId];
        }
    }, []);

    const clearGenerationRuntime = useCallback((nodeIds: string[]) => {
        if (nodeIds.length === 0) return;
        nodeIds.forEach(id => clearGenerationTimer(id));
        setGenerationNodeRuntime(prev => {
            const next = { ...prev };
            nodeIds.forEach(id => {
                delete next[id];
            });
            return next;
        });
    }, [clearGenerationTimer]);

    const updateBoardById = useCallback((boardId: string, updater: (board: Board) => Board) => {
        setBoards(prevBoards => prevBoards.map(board =>
            board.id === boardId ? updater(board) : board
        ));
    }, []);

    const updateActiveBoard = useCallback((updater: (board: Board) => Board) => {
        updateBoardById(activeBoardId, updater);
    }, [activeBoardId, updateBoardById]);

    const setBoardElements = useCallback((boardId: string, updater: (prev: Element[]) => Element[], commit: boolean = true) => {
        updateBoardById(boardId, board => {
            const newElements = updater(board.elements);
            if (commit) {
                const newHistory = [...board.history.slice(0, board.historyIndex + 1), newElements];
                return {
                    ...board,
                    elements: newElements,
                    history: newHistory,
                    historyIndex: newHistory.length - 1,
                };
            } else {
                 const tempHistory = [...board.history];
                 tempHistory[board.historyIndex] = newElements;
                 return { ...board, elements: newElements, history: tempHistory };
            }
        });
    }, [updateBoardById]);

    const setElements = useCallback((updater: (prev: Element[]) => Element[], commit: boolean = true) => {
        setBoardElements(activeBoardId, updater, commit);
    }, [activeBoardId, setBoardElements]);
    
    const commitBoardAction = useCallback((boardId: string, updater: (prev: Element[]) => Element[]) => {
        updateBoardById(boardId, board => {
            const newElements = updater(board.elements);
            const newHistory = [...board.history.slice(0, board.historyIndex + 1), newElements];
            return {
                ...board,
                elements: newElements,
                history: newHistory,
                historyIndex: newHistory.length - 1,
            };
        });
    }, [updateBoardById]);

    const commitAction = useCallback((updater: (prev: Element[]) => Element[]) => {
        commitBoardAction(activeBoardId, updater);
    }, [activeBoardId, commitBoardAction]);

    const handleUndo = useCallback(() => {
        updateActiveBoard(board => {
            if (board.historyIndex > 0) {
                return { ...board, historyIndex: board.historyIndex - 1, elements: board.history[board.historyIndex - 1] };
            }
            return board;
        });
    }, [updateActiveBoard]);

    const handleRedo = useCallback(() => {
        updateActiveBoard(board => {
            if (board.historyIndex < board.history.length - 1) {
                return { ...board, historyIndex: board.historyIndex + 1, elements: board.history[board.historyIndex + 1] };
            }
            return board;
        });
    }, [updateActiveBoard]);

    // Handle drop from AssetLibraryPanel (after commitAction and getCanvasPoint are defined)
    const handleAssetDropRef = useRef<(e: React.DragEvent) => void>();
    handleAssetDropRef.current = (e: React.DragEvent) => {
        const payload = e.dataTransfer.getData('text/plain');
        try {
            const parsed = JSON.parse(payload);
            if (parsed?.__makingAsset && parsed.item) {
                const item: AssetItem = parsed.item as AssetItem;
                const canvasPoint = getCanvasPoint(e.clientX, e.clientY);
                const img = new Image();
                img.onload = () => {
                    const newImage: ImageElement = {
                        id: generateId(),
                        type: 'image',
                        name: item.name || 'Asset',
                        x: canvasPoint.x - img.width / 2,
                        y: canvasPoint.y - img.height / 2,
                        width: img.width,
                        height: img.height,
                        href: item.dataUrl,
                        mimeType: item.mimeType,
                    };
                    commitAction(prev => [...prev, newImage]);
                    setSelectedElementIds([newImage.id]);
                    setActiveTool('select');
                };
                img.src = item.dataUrl;
            }
        } catch {}
    };

    const getDescendants = useCallback((elementId: string, allElements: Element[]): Element[] => {
        const descendants: Element[] = [];
        const children = allElements.filter(el => el.parentId === elementId);
        for (const child of children) {
            descendants.push(child);
            if (child.type === 'group') {
                descendants.push(...getDescendants(child.id, allElements));
            }
        }
        return descendants;
    }, []);

    const handleDeleteSelection = useCallback(() => {
        if (selectedElementIds.length === 0) return;
        const generationNodeIds = elementsRef.current
            .filter(el => selectedElementIds.includes(el.id) && el.type === 'generationNode')
            .map(el => el.id);
        commitAction(prev => {
            const idsToDelete = new Set<string>(selectedElementIds);
            selectedElementIds.forEach(id => {
                getDescendants(id, prev).forEach(desc => idsToDelete.add(desc.id));
            });
            return prev.filter(el => !idsToDelete.has(el.id));
        });
        clearGenerationRuntime(generationNodeIds);
        setSelectedElementIds([]);
    }, [selectedElementIds, commitAction, getDescendants, clearGenerationRuntime]);

    const handleStopEditing = useCallback(() => {
        if (!editingElement) return;
        commitAction(prev => prev.map(el =>
            el.id === editingElement.id && el.type === 'text'
                ? { ...el, text: editingElement.text }
                // Persist auto-height change on blur
                : el.id === editingElement.id && el.type === 'text' && editingTextareaRef.current ? { ...el, text: editingElement.text, height: editingTextareaRef.current.scrollHeight }
                : el
        ));
        setEditingElement(null);
    }, [commitAction, editingElement]);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (editingElement) {
                if(e.key === 'Escape') handleStopEditing();
                return;
            }

            const target = e.target as HTMLElement;
            const isTyping = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;

            if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); handleUndo(); return; }
            if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) { e.preventDefault(); handleRedo(); return; }
            
            if (!isTyping && (e.key === 'Delete' || e.key === 'Backspace') && selectedElementIds.length > 0) {
                e.preventDefault();
                commitAction(prev => {
                    const idsToDelete = new Set(selectedElementIds);
                    selectedElementIds.forEach(id => {
                        getDescendants(id, prev).forEach(desc => idsToDelete.add(desc.id));
                    });
                    return prev.filter(el => !idsToDelete.has(el.id));
                });
                setSelectedElementIds([]);
                return;
            }

            if (e.key === ' ' && !isTyping) {
                e.preventDefault();
                if (spacebarDownTime.current === null) {
                    spacebarDownTime.current = Date.now();
                    previousToolRef.current = activeTool;
                    setActiveTool('pan');
                }
            }
        };

        const handleKeyUp = (e: KeyboardEvent) => {
            if (e.key === ' ' && !editingElement) {
                const target = e.target as HTMLElement;
                const isTyping = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA';
                if (isTyping || spacebarDownTime.current === null) return;
                
                e.preventDefault();

                const duration = Date.now() - spacebarDownTime.current;
                spacebarDownTime.current = null;
                
                const toolBeforePan = previousToolRef.current;

                if (duration < 200) { // Tap
                    if (toolBeforePan === 'pan') {
                        setActiveTool('select');
                    } else if (toolBeforePan === 'select') {
                        setActiveTool('pan');
                    } else {
                        setActiveTool('select');
                    }
                } else { // Hold
                    setActiveTool(toolBeforePan);
                }
            }
        };


        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
        };
    }, [handleUndo, handleRedo, selectedElementIds, editingElement, activeTool, commitAction, getDescendants, handleStopEditing]);
    
    const getCanvasPoint = useCallback((screenX: number, screenY: number): Point => {
        if (!svgRef.current) return { x: 0, y: 0 };
        const svgBounds = svgRef.current.getBoundingClientRect();
        const xOnSvg = screenX - svgBounds.left;
        const yOnSvg = screenY - svgBounds.top;
        
        return {
            x: (xOnSvg - panOffset.x) / zoom,
            y: (yOnSvg - panOffset.y) / zoom,
        };
    }, [panOffset, zoom]);

    const getNextGenerationNodePlacement = useCallback((boardId: string) => {
        const size = getGenerationSizeFromSettings(imageAspectRatio, imageResolution);
        const previous = generationAnchorByBoardRef.current[boardId];
        if (previous) {
            return {
                x: previous.x,
                y: previous.y + previous.height + GENERATION_NODE_GAP,
                width: size.width,
                height: size.height,
            };
        }

        if (svgRef.current) {
            const svgBounds = svgRef.current.getBoundingClientRect();
            const screenCenter = { x: svgBounds.left + svgBounds.width / 2, y: svgBounds.top + svgBounds.height / 2 };
            const canvasPoint = getCanvasPoint(screenCenter.x, screenCenter.y);
            return {
                x: canvasPoint.x - size.width / 2,
                y: canvasPoint.y - size.height / 2,
                width: size.width,
                height: size.height,
            };
        }

        return {
            x: 120,
            y: 120,
            width: size.width,
            height: size.height,
        };
    }, [getCanvasPoint, imageAspectRatio, imageResolution]);

    const createGenerationNode = useCallback((boardId: string, promptText: string) => {
        const placement = getNextGenerationNodePlacement(boardId);
        generationAnchorByBoardRef.current[boardId] = placement;

        const node: GenerationNodeElement = {
            id: generateId(),
            type: 'generationNode',
            name: 'Generating Image',
            x: placement.x,
            y: placement.y,
            width: placement.width,
            height: placement.height,
            prompt: promptText,
            progress: GENERATION_NODE_PROGRESS_START,
            status: 'running',
            message: '正在排队生成...',
            createdAt: Date.now(),
        };

        commitBoardAction(boardId, prev => [...prev, node]);
        setGenerationNodeRuntime(prev => ({
            ...prev,
            [node.id]: {
                progress: GENERATION_NODE_PROGRESS_START,
                status: 'running',
                message: '正在排队生成...',
            },
        }));

        generationTimersRef.current[node.id] = window.setInterval(() => {
            setGenerationNodeRuntime(prev => {
                const current = prev[node.id];
                if (!current || current.status !== 'running') return prev;
                const remaining = GENERATION_NODE_PROGRESS_CAP - current.progress;
                if (remaining <= 0) return prev;
                const step = Math.max(1, Math.min(8, Math.round(remaining * 0.18)));
                return {
                    ...prev,
                    [node.id]: {
                        ...current,
                        progress: Math.min(GENERATION_NODE_PROGRESS_CAP, current.progress + step),
                        message: current.progress < 24 ? '正在准备模型...' : current.progress < 64 ? '正在生成图像...' : '正在整理结果...',
                    },
                };
            });
        }, 220);

        return node;
    }, [commitBoardAction, getNextGenerationNodePlacement]);

    const markGenerationNodeFailed = useCallback((boardId: string, nodeId: string, message: string) => {
        clearGenerationTimer(nodeId);
        setGenerationNodeRuntime(prev => ({
            ...prev,
            [nodeId]: {
                progress: prev[nodeId]?.progress ?? GENERATION_NODE_PROGRESS_START,
                status: 'failed',
                message,
            },
        }));
        setBoardElements(boardId, prev => prev.map(el => (
            el.id === nodeId && el.type === 'generationNode'
                ? {
                    ...el,
                    progress: generationNodeRuntime[nodeId]?.progress ?? el.progress,
                    status: 'failed',
                    message,
                    name: 'Generation Failed',
                }
                : el
        )), false);
    }, [clearGenerationTimer, generationNodeRuntime, setBoardElements]);

    const resolveGenerationNode = useCallback((boardId: string, nodeId: string, payload: {
        href: string;
        mimeType: string;
        width: number;
        height: number;
        name?: string;
    }) => {
        clearGenerationTimer(nodeId);
        setGenerationNodeRuntime(prev => {
            const next = { ...prev };
            delete next[nodeId];
            return next;
        });

        commitBoardAction(boardId, prev => prev.flatMap(el => {
            if (el.id !== nodeId || el.type !== 'generationNode') return [el];
            const image: ImageElement = {
                id: generateId(),
                type: 'image',
                name: payload.name || 'Generated Image',
                x: el.x,
                y: el.y,
                width: payload.width,
                height: payload.height,
                href: payload.href,
                mimeType: payload.mimeType,
            };
            generationAnchorByBoardRef.current[boardId] = {
                x: image.x,
                y: image.y,
                width: image.width,
                height: image.height,
            };
            return [image];
        }));
    }, [clearGenerationTimer, commitBoardAction]);

    const handleAddImageElement = useCallback(async (file: File) => {
        if (!file.type.startsWith('image/')) {
            setError('Only image files are supported.');
            return;
        }
        setError(null);
        try {
            const { dataUrl, mimeType } = await fileToDataUrl(file);
            const img = new Image();
            img.onload = () => {
                if (!svgRef.current) return;
                const svgBounds = svgRef.current.getBoundingClientRect();
                const screenCenter = { x: svgBounds.left + svgBounds.width / 2, y: svgBounds.top + svgBounds.height / 2 };
                const canvasPoint = getCanvasPoint(screenCenter.x, screenCenter.y);

                const newImage: ImageElement = {
                    id: generateId(),
                    type: 'image',
                    name: file.name,
                    x: canvasPoint.x - (img.width / 2),
                    y: canvasPoint.y - (img.height / 2),
                    width: img.width,
                    height: img.height,
                    href: dataUrl,
                    mimeType: mimeType,
                };
                setElements(prev => [...prev, newImage]);
                setSelectedElementIds([newImage.id]);
                setActiveTool('select');
            };
            img.src = dataUrl;
        } catch (err) {
            setError('Failed to load image.');
            console.error(err);
        }
    }, [getCanvasPoint, activeBoardId, setElements]);

     const getSelectableElement = (elementId: string, allElements: Element[]): Element | null => {
        const element = allElements.find(el => el.id === elementId);
        if (!element) return null;
        if (element.isLocked) return null;

        let current = element;
        while (current.parentId) {
            const parent = allElements.find(el => el.id === current.parentId);
            if (!parent) return current; // Orphaned, treat as top-level
            if (parent.isLocked) return null; // Parent is locked, nothing inside is selectable
            current = parent;
        }
        return current;
    };
    
    const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
        if (editingElement) return;
        if (contextMenu) setContextMenu(null);

        if (e.button === 1) { // Middle mouse button for panning
            interactionMode.current = 'pan';
            startPoint.current = { x: e.clientX, y: e.clientY };
            e.preventDefault();
            return;
        }

        startPoint.current = { x: e.clientX, y: e.clientY };
        const canvasStartPoint = getCanvasPoint(e.clientX, e.clientY);

        const target = e.target as SVGElement;
        const handleName = target.getAttribute('data-handle');

        if (croppingState) {
             if (handleName) {
                 interactionMode.current = `crop-${handleName}`;
                 cropStartInfo.current = { originalCropBox: { ...croppingState.cropBox }, startCanvasPoint: canvasStartPoint };
             }
             return;
        }
         if (activeTool === 'text') {
            const newText: TextElement = {
                id: generateId(), type: 'text', name: 'Text',
                x: canvasStartPoint.x, y: canvasStartPoint.y,
                width: 150, height: 40,
                text: "Text", fontSize: 24, fontColor: drawingOptions.strokeColor
            };
            setElements(prev => [...prev, newText]);
            setSelectedElementIds([newText.id]);
            setEditingElement({ id: newText.id, text: newText.text });
            setActiveTool('select');
            return;
        }

        if (activeTool === 'pan') {
            interactionMode.current = 'pan';
            return;
        }
        
        if (handleName && activeTool === 'select' && selectedElementIds.length === 1) {
            interactionMode.current = `resize-${handleName}`;
            const element = elements.find(el => el.id === selectedElementIds[0]) as ImageElement | ShapeElement | TextElement | VideoElement;
            resizeStartInfo.current = {
                originalElement: { ...element },
                startCanvasPoint: canvasStartPoint,
                handle: handleName,
                shiftKey: e.shiftKey,
            };
            return;
        }

        if (activeTool === 'draw' || activeTool === 'highlighter') {
            interactionMode.current = 'draw';
            const newPath: PathElement = {
                id: generateId(),
                type: 'path', name: 'Path',
                points: [canvasStartPoint],
                strokeColor: drawingOptions.strokeColor,
                strokeWidth: drawingOptions.strokeWidth,
                strokeOpacity: activeTool === 'highlighter' ? 0.5 : 1,
                x: 0, y: 0 
            };
            currentDrawingElementId.current = newPath.id;
            setElements(prev => [...prev, newPath], false);
        } else if (activeTool === 'rectangle' || activeTool === 'circle' || activeTool === 'triangle') {
            interactionMode.current = 'drawShape';
            const newShape: ShapeElement = {
                id: generateId(),
                type: 'shape', name: activeTool.charAt(0).toUpperCase() + activeTool.slice(1),
                shapeType: activeTool,
                x: canvasStartPoint.x,
                y: canvasStartPoint.y,
                width: 0,
                height: 0,
                strokeColor: drawingOptions.strokeColor,
                strokeWidth: drawingOptions.strokeWidth,
                fillColor: 'transparent',
            }
            currentDrawingElementId.current = newShape.id;
            setElements(prev => [...prev, newShape], false);
        } else if (activeTool === 'arrow') {
            interactionMode.current = 'drawArrow';
            const newArrow: ArrowElement = {
                id: generateId(), type: 'arrow', name: 'Arrow',
                x: canvasStartPoint.x, y: canvasStartPoint.y,
                points: [canvasStartPoint, canvasStartPoint],
                strokeColor: drawingOptions.strokeColor, strokeWidth: drawingOptions.strokeWidth
            };
            currentDrawingElementId.current = newArrow.id;
            setElements(prev => [...prev, newArrow], false);
        } else if (activeTool === 'line') {
            interactionMode.current = 'drawLine';
            const newLine: LineElement = {
                id: generateId(), type: 'line', name: 'Line',
                x: canvasStartPoint.x, y: canvasStartPoint.y,
                points: [canvasStartPoint, canvasStartPoint],
                strokeColor: drawingOptions.strokeColor, strokeWidth: drawingOptions.strokeWidth
            };
            currentDrawingElementId.current = newLine.id;
            setElements(prev => [...prev, newLine], false);
        } else if (activeTool === 'erase') {
            interactionMode.current = 'erase';
        } else if (activeTool === 'lasso') {
            interactionMode.current = 'lasso';
            setLassoPath([canvasStartPoint]);
        } else if (activeTool === 'select') {
            const clickedElementId = target.closest('[data-id]')?.getAttribute('data-id');
            const selectableElement = clickedElementId ? getSelectableElement(clickedElementId, elementsRef.current) : null;
            const selectableElementId = selectableElement?.id;

            if (selectableElementId) {
                if (e.detail === 2 && elements.find(el => el.id === selectableElementId)?.type === 'text') {
                     const textEl = elements.find(el => el.id === selectableElementId) as TextElement;
                     setEditingElement({ id: textEl.id, text: textEl.text });
                     return;
                }
                if (!e.shiftKey && !selectedElementIds.includes(selectableElementId)) {
                     setSelectedElementIds([selectableElementId]);
                } else if (e.shiftKey) {
                    setSelectedElementIds(prev => 
                        prev.includes(selectableElementId) ? prev.filter(id => id !== selectableElementId) : [...prev, selectableElementId]
                    );
                }
                interactionMode.current = 'dragElements';
                const idsToDrag = new Set<string>();
                 if (selectableElement.type === 'group') {
                    idsToDrag.add(selectableElement.id);
                    getDescendants(selectableElement.id, elementsRef.current).forEach(desc => idsToDrag.add(desc.id));
                } else {
                    idsToDrag.add(selectableElement.id);
                }

                const initialPositions = new Map<string, {x: number, y: number} | Point[]>();
                elementsRef.current.forEach(el => {
                    if (idsToDrag.has(el.id)) {
                         if (el.type !== 'path' && el.type !== 'arrow' && el.type !== 'line') {
                            initialPositions.set(el.id, { x: el.x, y: el.y });
                         } else {
                            initialPositions.set(el.id, el.points);
                         }
                    }
                });
                dragStartElementPositions.current = initialPositions;
                dragSessionRef.current = {
                    movingElementIds: idsToDrag,
                    startPositions: initialPositions,
                };
                dragOffsetRef.current = { dx: 0, dy: 0 };
                dragPreviewRef.current = { movingElementIds: idsToDrag, dx: 0, dy: 0 };
                setDragPreview({ movingElementIds: idsToDrag, dx: 0, dy: 0 });

            } else {
                setSelectedElementIds([]);
                interactionMode.current = 'selectBox';
                setSelectionBox({ x: canvasStartPoint.x, y: canvasStartPoint.y, width: 0, height: 0 });
            }
        }
    };

    const processMouseMove = (snapshot: MouseMoveSnapshot) => {
        if (!interactionMode.current) return;
        const point = getCanvasPoint(snapshot.clientX, snapshot.clientY);
        const startCanvasPoint = getCanvasPoint(startPoint.current.x, startPoint.current.y);

        if (interactionMode.current === 'erase') {
            const eraseRadius = drawingOptions.strokeWidth / zoom;
            const idsToDelete = new Set<string>();

            elementsRef.current.forEach(el => {
                if (el.type === 'path') {
                    for (let i = 0; i < el.points.length - 1; i++) {
                        const distance = Math.hypot(point.x - el.points[i].x, point.y - el.points[i].y);
                        if (distance < eraseRadius) {
                            idsToDelete.add(el.id);
                            return;
                        }
                    }
                }
            });

            if (idsToDelete.size > 0) {
                setElements(prev => prev.filter(el => !idsToDelete.has(el.id)), false);
            }
            return;
        }

        if (interactionMode.current.startsWith('resize-')) {
            if (!resizeStartInfo.current) return;
            const { originalElement, handle, startCanvasPoint: resizeStartPoint, shiftKey } = resizeStartInfo.current;
            let { x, y, width, height } = originalElement;
            const aspectRatio = originalElement.width / originalElement.height;
            const dx = point.x - resizeStartPoint.x;
            const dy = point.y - resizeStartPoint.y;

            if (handle.includes('r')) { width = originalElement.width + dx; }
            if (handle.includes('l')) { width = originalElement.width - dx; x = originalElement.x + dx; }
            if (handle.includes('b')) { height = originalElement.height + dy; }
            if (handle.includes('t')) { height = originalElement.height - dy; y = originalElement.y + dy; }

            if (originalElement.type !== 'text' && !shiftKey) {
                if (handle.includes('r') || handle.includes('l')) {
                    height = width / aspectRatio;
                    if (handle.includes('t')) y = (originalElement.y + originalElement.height) - height;
                } else {
                    width = height * aspectRatio;
                    if (handle.includes('l')) x = (originalElement.x + originalElement.width) - width;
                }
            }

            if (width < 1) { width = 1; x = originalElement.x + originalElement.width - 1; }
            if (height < 1) { height = 1; y = originalElement.y + originalElement.height - 1; }

            setElements(prev => prev.map(el =>
                el.id === originalElement.id ? { ...el, x, y, width, height } : el
            ), false);
            return;
        }

        if (interactionMode.current.startsWith('crop-')) {
            if (!croppingState || !cropStartInfo.current) return;
            const handle = interactionMode.current.split('-')[1];
            const { originalCropBox, startCanvasPoint: cropStartPoint } = cropStartInfo.current;
            let { x, y, width, height } = { ...originalCropBox };
            const { originalElement } = croppingState;
            const dx = point.x - cropStartPoint.x;
            const dy = point.y - cropStartPoint.y;

            if (handle.includes('r')) { width = originalCropBox.width + dx; }
            if (handle.includes('l')) { width = originalCropBox.width - dx; x = originalCropBox.x + dx; }
            if (handle.includes('b')) { height = originalCropBox.height + dy; }
            if (handle.includes('t')) { height = originalCropBox.height - dy; y = originalCropBox.y + dy; }

            if (x < originalElement.x) {
                width += x - originalElement.x;
                x = originalElement.x;
            }
            if (y < originalElement.y) {
                height += y - originalElement.y;
                y = originalElement.y;
            }
            if (x + width > originalElement.x + originalElement.width) {
                width = originalElement.x + originalElement.width - x;
            }
            if (y + height > originalElement.y + originalElement.height) {
                height = originalElement.y + originalElement.height - y;
            }

            if (width < 1) {
                width = 1;
                if (handle.includes('l')) { x = originalCropBox.x + originalCropBox.width - 1; }
            }
            if (height < 1) {
                height = 1;
                if (handle.includes('t')) { y = originalCropBox.y + originalCropBox.height - 1; }
            }

            setCroppingState(prev => prev ? { ...prev, cropBox: { x, y, width, height } } : null);
            return;
        }

        switch (interactionMode.current) {
            case 'pan': {
                const dx = snapshot.clientX - startPoint.current.x;
                const dy = snapshot.clientY - startPoint.current.y;
                updateActiveBoard(b => ({ ...b, panOffset: { x: b.panOffset.x + dx, y: b.panOffset.y + dy } }));
                startPoint.current = { x: snapshot.clientX, y: snapshot.clientY };
                break;
            }
            case 'draw': {
                if (currentDrawingElementId.current) {
                    setElements(prev => prev.map(el => {
                        if (el.id === currentDrawingElementId.current && el.type === 'path') {
                            return { ...el, points: [...el.points, point] };
                        }
                        return el;
                    }), false);
                }
                break;
            }
            case 'lasso': {
                setLassoPath(prev => (prev ? [...prev, point] : [point]));
                break;
            }
            case 'drawShape': {
                if (currentDrawingElementId.current) {
                    setElements(prev => prev.map(el => {
                        if (el.id === currentDrawingElementId.current && el.type === 'shape') {
                            let newWidth = Math.abs(point.x - startCanvasPoint.x);
                            let newHeight = Math.abs(point.y - startCanvasPoint.y);
                            let newX = Math.min(point.x, startCanvasPoint.x);
                            let newY = Math.min(point.y, startCanvasPoint.y);

                            if (snapshot.shiftKey) {
                                if (el.shapeType === 'rectangle' || el.shapeType === 'circle') {
                                    const side = Math.max(newWidth, newHeight);
                                    newWidth = side;
                                    newHeight = side;
                                } else if (el.shapeType === 'triangle') {
                                    newHeight = newWidth * (Math.sqrt(3) / 2);
                                }

                                if (point.x < startCanvasPoint.x) newX = startCanvasPoint.x - newWidth;
                                if (point.y < startCanvasPoint.y) newY = startCanvasPoint.y - newHeight;
                            }

                            return { ...el, x: newX, y: newY, width: newWidth, height: newHeight };
                        }
                        return el;
                    }), false);
                }
                break;
            }
            case 'drawArrow': {
                if (currentDrawingElementId.current) {
                    setElements(prev => prev.map(el => {
                        if (el.id === currentDrawingElementId.current && el.type === 'arrow') {
                            return { ...el, points: [el.points[0], point] };
                        }
                        return el;
                    }), false);
                }
                break;
            }
            case 'drawLine': {
                if (currentDrawingElementId.current) {
                    setElements(prev => prev.map(el => {
                        if (el.id === currentDrawingElementId.current && el.type === 'line') {
                            return { ...el, points: [el.points[0], point] };
                        }
                        return el;
                    }), false);
                }
                break;
            }
            case 'dragElements': {
                const dx = point.x - startCanvasPoint.x;
                const dy = point.y - startCanvasPoint.y;
                const dragSession = dragSessionRef.current;
                const movingElementIds = dragSession?.movingElementIds ?? new Set(Array.from(dragStartElementPositions.current.keys()));
                const movingElements = elementsRef.current.filter(el => movingElementIds.has(el.id));
                const otherElements = elementsRef.current.filter(el => !movingElementIds.has(el.id));
                const snapThresholdCanvas = SNAP_THRESHOLD / zoom;

                let finalDx = dx;
                let finalDy = dy;
                let activeGuides: Guide[] = [];

                const getSnapPoints = (bounds: Rect) => ({
                    v: [bounds.x, bounds.x + bounds.width / 2, bounds.x + bounds.width],
                    h: [bounds.y, bounds.y + bounds.height / 2, bounds.y + bounds.height],
                });

                const staticSnapPoints = { v: new Set<number>(), h: new Set<number>() };
                otherElements.forEach(el => {
                    const bounds = getElementBounds(el, elementsRef.current);
                    getSnapPoints(bounds).v.forEach(p => staticSnapPoints.v.add(p));
                    getSnapPoints(bounds).h.forEach(p => staticSnapPoints.h.add(p));
                });

                let bestSnapX = { dist: Infinity, val: finalDx, guide: null as Guide | null };
                let bestSnapY = { dist: Infinity, val: finalDy, guide: null as Guide | null };

                movingElements.forEach(movingEl => {
                    const startPos = dragStartElementPositions.current.get(movingEl.id);
                    if (!startPos) return;

                    let movingBounds: Rect;
                    if (movingEl.type !== 'path' && movingEl.type !== 'arrow' && movingEl.type !== 'line') {
                        movingBounds = getElementBounds({ ...movingEl, x: (startPos as Point).x, y: (startPos as Point).y }, elementsRef.current);
                    } else if (movingEl.type === 'arrow' || movingEl.type === 'line') {
                        movingBounds = getElementBounds({ ...movingEl, points: startPos as [Point, Point] }, elementsRef.current);
                    } else {
                        movingBounds = getElementBounds({ ...movingEl, points: startPos as Point[] }, elementsRef.current);
                    }

                    const movingSnapPoints = getSnapPoints(movingBounds);
                    movingSnapPoints.v.forEach(p => {
                        staticSnapPoints.v.forEach(staticP => {
                            const dist = Math.abs((p + finalDx) - staticP);
                            if (dist < snapThresholdCanvas && dist < bestSnapX.dist) {
                                bestSnapX = { dist, val: staticP - p, guide: { type: 'v', position: staticP, start: movingBounds.y, end: movingBounds.y + movingBounds.height } };
                            }
                        });
                    });
                    movingSnapPoints.h.forEach(p => {
                        staticSnapPoints.h.forEach(staticP => {
                            const dist = Math.abs((p + finalDy) - staticP);
                            if (dist < snapThresholdCanvas && dist < bestSnapY.dist) {
                                bestSnapY = { dist, val: staticP - p, guide: { type: 'h', position: staticP, start: movingBounds.x, end: movingBounds.x + movingBounds.width } };
                            }
                        });
                    });
                });

                if (bestSnapX.guide) { finalDx = bestSnapX.val; activeGuides.push(bestSnapX.guide); }
                if (bestSnapY.guide) { finalDy = bestSnapY.val; activeGuides.push(bestSnapY.guide); }

                setAlignmentGuides(activeGuides);
                dragOffsetRef.current = { dx: finalDx, dy: finalDy };
                dragPreviewRef.current = { movingElementIds, dx: finalDx, dy: finalDy };
                setDragPreview({ movingElementIds, dx: finalDx, dy: finalDy });
                break;
            }
            case 'selectBox': {
                const newX = Math.min(point.x, startCanvasPoint.x);
                const newY = Math.min(point.y, startCanvasPoint.y);
                const newWidth = Math.abs(point.x - startCanvasPoint.x);
                const newHeight = Math.abs(point.y - startCanvasPoint.y);
                setSelectionBox({ x: newX, y: newY, width: newWidth, height: newHeight });
                break;
            }
        }
    };

    const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
        if (!interactionMode.current) return;
        e.preventDefault();
        pendingMouseMoveRef.current = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
        if (mouseMoveRafId.current !== null) return;
        mouseMoveRafId.current = requestAnimationFrame(() => {
            mouseMoveRafId.current = null;
            const snapshot = pendingMouseMoveRef.current;
            pendingMouseMoveRef.current = null;
            if (snapshot) {
                processMouseMove(snapshot);
            }
        });
    };
    
    const handleMouseUp = () => {
        if (interactionMode.current) {
            if (interactionMode.current === 'selectBox' && selectionBox) {
                const selectedIds: string[] = [];
                const { x: sx, y: sy, width: sw, height: sh } = selectionBox;
                
                elements.forEach(element => {
                    const bounds = getElementBounds(element, elements);
                    const { x: ex, y: ey, width: ew, height: eh } = bounds;
                    
                    if (sx < ex + ew && sx + sw > ex && sy < ey + eh && sy + sh > ey) {
                        const selectable = getSelectableElement(element.id, elements);
                        if(selectable) selectedIds.push(selectable.id);
                    }
                });
                setSelectedElementIds([...new Set(selectedIds)]);
            } else if (interactionMode.current === 'lasso' && lassoPath && lassoPath.length > 2) {
                const selectedIds = elements.filter(el => {
                    const bounds = getElementBounds(el, elements);
                    const center: Point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
                    return isPointInPolygon(center, lassoPath);
                }).map(el => getSelectableElement(el.id, elements)?.id).filter((id): id is string => !!id);
                setSelectedElementIds(prev => [...new Set([...prev, ...selectedIds])]);
                setLassoPath(null);
            } else if (interactionMode.current === 'dragElements') {
                const preview = dragPreviewRef.current;
                const dx = preview?.dx ?? dragOffsetRef.current.dx;
                const dy = preview?.dy ?? dragOffsetRef.current.dy;
                const movingElementIds =
                    preview?.movingElementIds ??
                    dragSessionRef.current?.movingElementIds ??
                    new Set(Array.from(dragStartElementPositions.current.keys()));
                if ((dx !== 0 || dy !== 0) && movingElementIds.size > 0) {
                    commitAction(prev => prev.map(el => {
                        if (!movingElementIds.has(el.id)) return el;
                        if (el.type !== 'path' && el.type !== 'arrow' && el.type !== 'line') {
                            return { ...el, x: el.x + dx, y: el.y + dy };
                        }

                        if (el.type === 'path') {
                            return { ...el, points: el.points.map(p => ({ x: p.x + dx, y: p.y + dy })) };
                        }

                        return {
                            ...el,
                            points: [
                                { x: el.points[0].x + dx, y: el.points[0].y + dy },
                                { x: el.points[1].x + dx, y: el.points[1].y + dy },
                            ] as [Point, Point],
                        };
                    }));
                }
            } else if (['draw', 'drawShape', 'drawArrow', 'drawLine', 'erase', 'dragElements'].some(prefix => interactionMode.current?.startsWith(prefix)) || interactionMode.current.startsWith('resize-')) {
                 commitAction(els => els); // This effectively commits the current state to history
            }
        }
        
        interactionMode.current = null;
        currentDrawingElementId.current = null;
        setSelectionBox(null);
        setLassoPath(null);
        resizeStartInfo.current = null;
        cropStartInfo.current = null;
        setAlignmentGuides([]);
        dragStartElementPositions.current.clear();
        dragSessionRef.current = null;
        dragOffsetRef.current = { dx: 0, dy: 0 };
        dragPreviewRef.current = null;
        setDragPreview(null);
        pendingMouseMoveRef.current = null;
        if (mouseMoveRafId.current !== null) {
            cancelAnimationFrame(mouseMoveRafId.current);
            mouseMoveRafId.current = null;
        }
    };

    useEffect(() => {
        processMouseMoveRef.current = processMouseMove;
    }, [processMouseMove]);

    useEffect(() => {
        handleMouseUpRef.current = handleMouseUp;
    }, [handleMouseUp]);

    useEffect(() => {
        const handleWindowMouseMove = (event: MouseEvent) => {
            if (!interactionMode.current) return;
            pendingMouseMoveRef.current = { clientX: event.clientX, clientY: event.clientY, shiftKey: event.shiftKey };
            if (mouseMoveRafId.current !== null) return;
            mouseMoveRafId.current = requestAnimationFrame(() => {
                mouseMoveRafId.current = null;
                const snapshot = pendingMouseMoveRef.current;
                pendingMouseMoveRef.current = null;
                if (snapshot) {
                    processMouseMoveRef.current(snapshot);
                }
            });
        };

        const handleWindowMouseUp = () => {
            if (!interactionMode.current) return;
            handleMouseUpRef.current();
        };

        window.addEventListener('mousemove', handleWindowMouseMove);
        window.addEventListener('mouseup', handleWindowMouseUp);
        return () => {
            window.removeEventListener('mousemove', handleWindowMouseMove);
            window.removeEventListener('mouseup', handleWindowMouseUp);
        };
    }, []);

    const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
        if (croppingState || editingElement) { e.preventDefault(); return; }
        e.preventDefault();
        const { clientX, clientY, deltaX, deltaY, ctrlKey } = e;

        if (ctrlKey || wheelAction === 'zoom') {
            const zoomFactor = 1.12;
            const oldZoom = zoom;
            const newZoom = deltaY < 0 ? oldZoom * zoomFactor : oldZoom / zoomFactor;
            const clampedZoom = clamp(newZoom, MIN_ZOOM, MAX_ZOOM);

            const mousePoint = { x: clientX, y: clientY };
            const newPanX = mousePoint.x - (mousePoint.x - panOffset.x) * (clampedZoom / oldZoom);
            const newPanY = mousePoint.y - (mousePoint.y - panOffset.y) * (clampedZoom / oldZoom);

            pendingWheelUpdate.current = { zoom: clampedZoom, panOffset: { x: newPanX, y: newPanY } };

        } else { // Panning (wheelAction === 'pan' and no ctrlKey)
            pendingWheelUpdate.current = { zoom, panOffset: { x: panOffset.x - deltaX, y: panOffset.y - deltaY } };
        }

        if (wheelRafId.current === null) {
            wheelRafId.current = requestAnimationFrame(() => {
                if (pendingWheelUpdate.current) {
                    const { zoom: nextZoom, panOffset: nextPan } = pendingWheelUpdate.current;
                    updateActiveBoard(b => ({ ...b, zoom: nextZoom, panOffset: nextPan }));
                    pendingWheelUpdate.current = null;
                }
                wheelRafId.current = null;
            });
        }
    };

    const handleDeleteElement = (id: string) => {
        const target = elementsRef.current.find(el => el.id === id);
        commitAction(prev => {
            const idsToDelete = new Set([id]);
            getDescendants(id, prev).forEach(desc => idsToDelete.add(desc.id));
            return prev.filter(el => !idsToDelete.has(el.id));
        });
        if (target?.type === 'generationNode') {
            clearGenerationRuntime([id]);
        }
        setSelectedElementIds(prev => prev.filter(selId => selId !== id));
    };

    const handleCopyElement = (elementToCopy: Element) => {
        commitAction(prev => {
            const elementsToCopy = [elementToCopy, ...getDescendants(elementToCopy.id, prev)];
            const idMap = new Map<string, string>();
            
// FIX: Refactored element creation to use explicit switch cases for each element type.
// This helps TypeScript correctly infer the return type of the map function as Element[],
// preventing type errors caused by spreading a discriminated union.
            const newElements: Element[] = elementsToCopy.map((el): Element => {
                const newId = generateId();
                idMap.set(el.id, newId);
                const dx = 20 / zoom;
                const dy = 20 / zoom;

                switch (el.type) {
                    case 'path':
                        return { ...el, id: newId, points: el.points.map(p => ({ x: p.x + dx, y: p.y + dy })) };
                    case 'arrow':
                        return { ...el, id: newId, points: [{ x: el.points[0].x + dx, y: el.points[0].y + dy }, { x: el.points[1].x + dx, y: el.points[1].y + dy }] as [Point, Point] };
                    case 'line':
                         return { ...el, id: newId, points: [{ x: el.points[0].x + dx, y: el.points[0].y + dy }, { x: el.points[1].x + dx, y: el.points[1].y + dy }] as [Point, Point] };
                    case 'image':
                        return { ...el, id: newId, x: el.x + dx, y: el.y + dy };
                    case 'shape':
                         return { ...el, id: newId, x: el.x + dx, y: el.y + dy };
                    case 'text':
                         return { ...el, id: newId, x: el.x + dx, y: el.y + dy };
                    case 'group':
                         return { ...el, id: newId, x: el.x + dx, y: el.y + dy };
                    case 'video':
                        return { ...el, id: newId, x: el.x + dx, y: el.y + dy };
                    case 'generationNode':
                        return { ...el, id: newId, x: el.x + dx, y: el.y + dy };
                }
            });
            
// FIX: Refactored parentId assignment to use an explicit switch statement.
// This ensures TypeScript can correctly track the types within the Element union
// and avoids errors when returning the new array of elements.
            const finalNewElements: Element[] = newElements.map((el): Element => {
                const parentId = el.parentId ? idMap.get(el.parentId) : undefined;
                switch (el.type) {
                    case 'image': return { ...el, parentId };
                    case 'path': return { ...el, parentId };
                    case 'shape': return { ...el, parentId };
                    case 'text': return { ...el, parentId };
                    case 'arrow': return { ...el, parentId };
                    case 'line': return { ...el, parentId };
                    case 'group': return { ...el, parentId };
                    case 'video': return { ...el, parentId };
                    case 'generationNode': return { ...el, parentId };
                }
            });
            
            setSelectedElementIds([idMap.get(elementToCopy.id)!]);
            return [...prev, ...finalNewElements];
        });
    };
    
     const handleDownloadImage = (element: ImageElement) => {
        const link = document.createElement('a');
        link.href = element.href;
        link.download = `canvas-image-${element.id}.${element.mimeType.split('/')[1] || 'png'}`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const handleStartCrop = (element: ImageElement) => {
        setActiveTool('select');
        setCroppingState({
            elementId: element.id,
            originalElement: { ...element },
            cropBox: { x: element.x, y: element.y, width: element.width, height: element.height },
        });
    };

    const handleCancelCrop = () => setCroppingState(null);

    const handleConfirmCrop = () => {
        if (!croppingState) return;
        const { elementId, cropBox } = croppingState;
        const elementToCrop = elementsRef.current.find(el => el.id === elementId) as ImageElement;

        if (!elementToCrop) { handleCancelCrop(); return; }
        
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = cropBox.width;
            canvas.height = cropBox.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) { setError("Failed to create canvas context for cropping."); handleCancelCrop(); return; }
            const sx = cropBox.x - elementToCrop.x;
            const sy = cropBox.y - elementToCrop.y;
            ctx.drawImage(img, sx, sy, cropBox.width, cropBox.height, 0, 0, cropBox.width, cropBox.height);
            const newHref = canvas.toDataURL(elementToCrop.mimeType);

            commitAction(prev => prev.map(el => {
                if (el.id === elementId && el.type === 'image') {
                    const updatedEl: ImageElement = {
                        ...el,
                        href: newHref,
                        x: cropBox.x,
                        y: cropBox.y,
                        width: cropBox.width,
                        height: cropBox.height
                    };
                    return updatedEl;
                }
                return el;
            }));
            handleCancelCrop();
        };
        img.onerror = () => { setError("Failed to load image for cropping."); handleCancelCrop(); }
        img.src = elementToCrop.href;
    };
    
    useEffect(() => {
        if (editingElement && editingTextareaRef.current) {
            setTimeout(() => {
                if (editingTextareaRef.current) {
                    editingTextareaRef.current.focus();
                    editingTextareaRef.current.select();
                }
            }, 0);
        }
    }, [editingElement]);
    
    useEffect(() => {
        if (editingElement && editingTextareaRef.current) {
            const textarea = editingTextareaRef.current;
            textarea.style.height = 'auto';
            const newHeight = textarea.scrollHeight;
            textarea.style.height = ''; 

            const currentElement = elementsRef.current.find(el => el.id === editingElement.id);
            if (currentElement && currentElement.type === 'text' && currentElement.height !== newHeight) {
                setElements(prev => prev.map(el => 
                    el.id === editingElement.id && el.type === 'text' 
                    ? { ...el, height: newHeight } 
                    : el
                ), false);
            }
        }
    }, [editingElement?.text, setElements]);


    const handleGenerate = async (promptOverride?: string, source: 'prompt' | 'right' = 'prompt') => {
        const rawPrompt = (promptOverride ?? prompt).trim();
        if (!rawPrompt) {
            setError('请输入提示词。');
            return;
        }

        const boardId = activeBoardId;
        const selectedIdsSnapshot = [...selectedElementIds];
        const mentionedIdsSnapshot = [...mentionedElementIds];
        const elementsSnapshot = [...elements];

        const imageProfile = providerStore.getActiveProfile('image');
        const imageModelId = providerStore.getActiveModelId('image');
        if (!imageProfile || !imageProfile.apiKey?.trim()) {
            setError('未找到可用于「图片生成」的 API 配置。请先到设置 → Provider 配置中添加。');
            setIsSettingsPanelOpen(true);
            return;
        }
        if (!imageModelId) {
            setError('未选择图片模型。请先到设置或底部栏选择一个模型。');
            setIsSettingsPanelOpen(true);
            return;
        }
        const imageProvider = imageProfile.provider;

        beginLoading();
        setError(null);
        setProgressMessage('正在创建生成节点...');

        const getMimeFromDataUrl = (href: string) => {
            const match = href.match(/^data:([^;]+);base64,/i);
            return match?.[1] || 'image/png';
        };

        const effectivePrompt = activeCharacterLock
            ? `${activeCharacterLock.descriptor}\n\n${rawPrompt}`
            : rawPrompt;
        const characterReferenceImages = activeCharacterLock
            ? [{ href: activeCharacterLock.referenceImage, mimeType: getMimeFromDataUrl(activeCharacterLock.referenceImage) }]
            : [];
        const activeAttachments = source === 'right' ? chatAttachments : promptAttachments;
        const attachmentReferenceImages = activeAttachments.map(item => ({ href: item.href, mimeType: item.mimeType }));
        const supportsReferenceEditing = imageProvider === 'google';
        const imageOutputName = 'Generated Image';

        const selectedElements = elementsSnapshot.filter(
            el => selectedIdsSnapshot.includes(el.id) && el.type !== 'generationNode'
        );
        const isEditing = selectedElements.length > 0;
        const mentionedImageElements = mentionedIdsSnapshot
            .map(id => elementsSnapshot.find(el => el.id === id))
            .filter((el): el is ImageElement => !!el && el.type === 'image' && !selectedIdsSnapshot.includes(el.id));

        let generationNode: GenerationNodeElement | null = null;

        const failNode = (message: string) => {
            if (generationNode) {
                markGenerationNodeFailed(boardId, generationNode.id, message);
            }
            setError(message);
        };

        const finalizeNodeImage = async (
            result: { newImageBase64: string | null; newImageMimeType: string | null; textResponse: string | null },
            fallbackMessage: string
        ) => {
            if (!generationNode) return;
            if (!result.newImageBase64 || !result.newImageMimeType) {
                failNode(result.textResponse || fallbackMessage);
                return;
            }

            const href = `data:${result.newImageMimeType};base64,${result.newImageBase64}`;
            await new Promise<void>((resolve, reject) => {
                const img = new Image();
                img.onload = () => {
                    resolveGenerationNode(boardId, generationNode!.id, {
                        href,
                        mimeType: result.newImageMimeType!,
                        width: img.width,
                        height: img.height,
                        name: imageOutputName,
                    });
                    saveGenerationToHistory({
                        name: imageOutputName,
                        dataUrl: href,
                        mimeType: result.newImageMimeType!,
                        width: img.width,
                        height: img.height,
                        prompt: effectivePrompt,
                    });
                    resolve();
                };
                img.onerror = () => reject(new Error('Failed to load the generated image.'));
                img.src = href;
            });
        };

        try {
            if (isEditing) {
                if (!supportsReferenceEditing) {
                    setError('The current image model does not support whiteboard-based editing or compositing. Please switch to a Gemini or Imagen image model.');
                    return;
                }

                const imageElements = selectedElements.filter(el => el.type === 'image') as ImageElement[];
                const maskPaths = selectedElements.filter(el => el.type === 'path' && el.strokeOpacity && el.strokeOpacity < 1) as PathElement[];

                // Keep inpainting as an in-place edit flow.
                if (imageElements.length === 1 && maskPaths.length > 0 && selectedElements.length === (1 + maskPaths.length)) {
                    setProgressMessage('正在编辑选中图片...');
                    const baseImage = imageElements[0];
                    const maskData = await rasterizeMask(maskPaths, baseImage);
                    const result = await editImage(
                        [{ href: baseImage.href, mimeType: baseImage.mimeType }],
                        effectivePrompt,
                        { href: maskData.href, mimeType: maskData.mimeType }
                    );

                    if (result.newImageBase64 && result.newImageMimeType) {
                        const nextDataUrl = `data:${result.newImageMimeType};base64,${result.newImageBase64}`;
                        await new Promise<void>((resolve, reject) => {
                            const img = new Image();
                            img.onload = () => {
                                const maskPathIds = new Set(maskPaths.map(p => p.id));
                                commitBoardAction(boardId, prev =>
                                    prev
                                        .map(el => {
                                            if (el.id === baseImage.id && el.type === 'image') {
                                                return {
                                                    ...el,
                                                    href: nextDataUrl,
                                                    width: img.width,
                                                    height: img.height,
                                                };
                                            }
                                            return el;
                                        })
                                        .filter(el => !maskPathIds.has(el.id))
                                );
                                setSelectedElementIds([baseImage.id]);
                                saveGenerationToHistory({
                                    name: baseImage.name || 'Edited image',
                                    dataUrl: nextDataUrl,
                                    mimeType: result.newImageMimeType!,
                                    width: img.width,
                                    height: img.height,
                                    prompt: effectivePrompt,
                                });
                                resolve();
                            };
                            img.onerror = () => reject(new Error('Failed to load the generated image.'));
                            img.src = nextDataUrl;
                        });
                        return;
                    }

                    setError(result.textResponse || 'Inpainting failed to produce an image.');
                    return;
                }

                generationNode = createGenerationNode(boardId, effectivePrompt);
                setProgressMessage('正在生成图片节点...');

                const imagePromises = selectedElements.map(el => {
                    if (el.type === 'image') return Promise.resolve({ href: el.href, mimeType: el.mimeType });
                    if (el.type === 'video') return Promise.reject(new Error('Cannot use video elements in image generation.'));
                    return rasterizeElement(el as Exclude<Element, ImageElement | VideoElement>);
                });
                const imagesToProcess = await Promise.all(imagePromises);
                const mentionRefs = mentionedImageElements.map(el => ({ href: el.href, mimeType: el.mimeType }));
                const result = await editImage(
                    [...imagesToProcess, ...mentionRefs, ...attachmentReferenceImages, ...characterReferenceImages],
                    effectivePrompt
                );
                await finalizeNodeImage(result, 'Generation failed to produce an image.');
                return;
            }

            if (mentionedImageElements.length > 0) {
                if (!supportsReferenceEditing) {
                    setError('The current image model does not support @ reference image generation. Please switch to a Gemini or Imagen image model.');
                    return;
                }

                generationNode = createGenerationNode(boardId, effectivePrompt);
                setProgressMessage('正在基于引用图生成...');
                const mentionRefs = mentionedImageElements.map(el => ({ href: el.href, mimeType: el.mimeType }));
                const result = await editImage([...mentionRefs, ...attachmentReferenceImages, ...characterReferenceImages], effectivePrompt);
                await finalizeNodeImage(result, 'Generation failed to produce an image.');
                return;
            }

            const baseRefs = [...attachmentReferenceImages, ...characterReferenceImages];
            if (baseRefs.length > 0 && !supportsReferenceEditing) {
                setError('The current image model does not support reference image generation. Please switch to a Gemini or Imagen image model.');
                return;
            }

            generationNode = createGenerationNode(boardId, effectivePrompt);
            setProgressMessage(baseRefs.length > 0 ? '正在基于参考图生成...' : '正在生成图片...');
            const result = baseRefs.length > 0
                ? await editImage(baseRefs, effectivePrompt)
                : await generateImageWithProvider(
                    effectivePrompt,
                    imageModelId,
                    {
                        apiKey: imageProfile.apiKey,
                        baseUrl: providerStore.getEffectiveBaseUrl(imageProfile, 'image') || undefined,
                    }
                );

            await finalizeNodeImage(result, 'Generation failed to produce an image.');
        } catch (err) {
            const error = err as Error;
            let friendlyMessage = `生成出错: ${error.message}`;

            if (error.message && (error.message.includes('API_KEY_INVALID') || error.message.includes('API key not valid'))) {
                friendlyMessage = 'API Key 无效。请打开设置，检查或重新添加你的 API Key。';
            } else if (error.message && (error.message.includes('429') || error.message.toUpperCase().includes('RESOURCE_EXHAUSTED'))) {
                friendlyMessage = 'API 调用配额已用完。请检查你的 Google AI Studio 计划，或稍后重试。';
            } else if (error.message && (error.message.includes('not configured') || error.message.includes('not set'))) {
                friendlyMessage = '未配置 API Key。请先打开设置 → API 配置，添加你的 API Key。';
            }

            if (generationNode) {
                markGenerationNodeFailed(boardId, generationNode.id, friendlyMessage);
            }
            setError(friendlyMessage);
            console.error('Generation failed:', error);
        } finally {
            endLoading();
        }
    };

    const handleCanvasImageDragStart = useCallback((image: ImageElement, e: React.DragEvent<SVGGElement>) => {
        const payload = {
            id: image.id,
            name: image.name,
            href: image.href,
            mimeType: image.mimeType,
        };
        e.dataTransfer.setData('application/x-canvas-image', JSON.stringify(payload));
        e.dataTransfer.setData('text/plain', image.name || image.id);
        e.dataTransfer.effectAllowed = 'copy';
    }, []);
    
    const handleDragOver = useCallback((e: React.DragEvent) => { e.preventDefault(); }, []);
    const handleDrop = useCallback((e: React.DragEvent) => { 
        e.preventDefault(); 
        const text = e.dataTransfer.getData('text/plain');
        if (text && handleAssetDropRef.current) { handleAssetDropRef.current(e); return; }
        if (e.dataTransfer.files && e.dataTransfer.files[0]) { handleAddImageElement(e.dataTransfer.files[0]); }
    }, [handleAddImageElement]);

    const handlePropertyChange = useCallback((elementId: string, updates: Partial<Element>) => {
        commitAction(prev => prev.map(el => {
            if (el.id === elementId) {
                 return { ...el, ...updates };
            }
            return el;
        }));
    }, [commitAction]);

     const handleLayerAction = useCallback((elementId: string, action: 'front' | 'back' | 'forward' | 'backward') => {
        commitAction(prev => {
            const elementsCopy = [...prev];
            const index = elementsCopy.findIndex(el => el.id === elementId);
            if (index === -1) return elementsCopy;

            const [element] = elementsCopy.splice(index, 1);

            if (action === 'front') {
                elementsCopy.push(element);
            } else if (action === 'back') {
                elementsCopy.unshift(element);
            } else if (action === 'forward') {
                const newIndex = Math.min(elementsCopy.length, index + 1);
                elementsCopy.splice(newIndex, 0, element);
            } else if (action === 'backward') {
                const newIndex = Math.max(0, index - 1);
                elementsCopy.splice(newIndex, 0, element);
            }
            return elementsCopy;
        });
        setContextMenu(null);
    }, [commitAction]);
    
    const handleRasterizeSelection = async () => {
        const elementsToRasterize = elements.filter(
            el => selectedElementIds.includes(el.id) && el.type !== 'image' && el.type !== 'video'
        ) as Exclude<Element, ImageElement | VideoElement>[];

        if (elementsToRasterize.length === 0) return;

        setContextMenu(null);
        beginLoading();
        setError(null);

        try {
            let minX = Infinity, minY = Infinity;
            elementsToRasterize.forEach(element => {
                const bounds = getElementBounds(element);
                minX = Math.min(minX, bounds.x);
                minY = Math.min(minY, bounds.y);
            });
            
            const { href, mimeType, width, height } = await rasterizeElements(elementsToRasterize);
            
            const newImage: ImageElement = {
                id: generateId(),
                type: 'image', name: 'Rasterized Image',
                x: minX - 10, // Account for padding used during rasterization
                y: minY - 10, // Account for padding
                width,
                height,
                href,
                mimeType
            };

            const idsToRemove = new Set(elementsToRasterize.map(el => el.id));

            commitAction(prev => {
                const remainingElements = prev.filter(el => !idsToRemove.has(el.id));
                return [...remainingElements, newImage];
            });

            setSelectedElementIds([newImage.id]);

        } catch (err) {
            const error = err as Error;
            setError(`Failed to rasterize selection: ${error.message}`);
            console.error(err);
        } finally {
            endLoading();
        }
    };

    const handleGroup = () => {
        const selectedElements = elements.filter(el => selectedElementIds.includes(el.id));
        if (selectedElements.length < 2) return;
        
        const bounds = getSelectionBounds(selectedElementIds);
        const newGroupId = generateId();

        const newGroup: GroupElement = {
            id: newGroupId,
            type: 'group',
            name: 'Group',
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
        };

        commitAction(prev => {
            const updatedElements = prev.map(el => 
                selectedElementIds.includes(el.id) ? { ...el, parentId: newGroupId } : el
            );
            return [...updatedElements, newGroup];
        });

        setSelectedElementIds([newGroupId]);
        setContextMenu(null);
    };

    const handleUngroup = () => {
        if (selectedElementIds.length !== 1) return;
        const groupId = selectedElementIds[0];
        const group = elements.find(el => el.id === groupId);
        if (!group || group.type !== 'group') return;

        const childrenIds: string[] = [];
        commitAction(prev => {
            return prev.map(el => {
                if (el.parentId === groupId) {
                    childrenIds.push(el.id);
                    return { ...el, parentId: undefined };
                }
                return el;
            }).filter(el => el.id !== groupId);
        });

        setSelectedElementIds(childrenIds);
        setContextMenu(null);
    };


    const handleContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
        e.preventDefault();
        setContextMenu(null);
        const target = e.target as SVGElement;
        const elementId = target.closest('[data-id]')?.getAttribute('data-id');
        setContextMenu({ x: e.clientX, y: e.clientY, elementId: elementId || null });
    };


    useEffect(() => {
        const handlePaste = (e: ClipboardEvent) => { if (e.clipboardData?.files[0]?.type.startsWith("image/")) { e.preventDefault(); handleAddImageElement(e.clipboardData.files[0]); } };
        window.addEventListener('paste', handlePaste);
        return () => window.removeEventListener('paste', handlePaste);
    }, [handleAddImageElement]);

    const getSelectionBounds = useCallback((selectionIds: string[]): Rect => {
        const selectionSet = new Set(selectionIds);
        const selectedElements = elementsRef.current.filter(el => selectionSet.has(el.id));
        if (selectedElements.length === 0) return { x: 0, y: 0, width: 0, height: 0 };

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        selectedElements.forEach(el => {
            const bounds = getElementBounds(el, elementsRef.current);
            minX = Math.min(minX, bounds.x);
            minY = Math.min(minY, bounds.y);
            maxX = Math.max(maxX, bounds.x + bounds.width);
            maxY = Math.max(maxY, bounds.y + bounds.height);
        });

        return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }, []);

    const isElementVisible = useCallback((element: Element, allElements: Element[]): boolean => {
        if (element.isVisible === false) return false;
        if (element.parentId) {
            const parent = allElements.find(el => el.id === element.parentId);
            if (parent) {
                return isElementVisible(parent, allElements);
            }
        }
        return true;
    }, []);


    const isSelectionActive = selectedElementIds.length > 0;
    const singleSelectedElement = selectedElementIds.length === 1 ? elements.find(el => el.id === selectedElementIds[0]) : null;

    let cursor = 'default';
    if (croppingState) cursor = 'default';
    else if (interactionMode.current === 'pan') cursor = 'grabbing';
    else if (activeTool === 'pan') cursor = 'grab';
    else if (['draw', 'erase', 'rectangle', 'circle', 'triangle', 'arrow', 'line', 'text', 'highlighter', 'lasso'].includes(activeTool)) cursor = 'crosshair';

    // Board Management
    const handleAddBoard = useCallback(() => {
        const newBoard = createNewBoard(`Board ${boards.length + 1}`);
        setBoards(prev => [...prev, newBoard]);
        setActiveBoardId(newBoard.id);
    }, [boards.length]);

    const handleDuplicateBoard = useCallback((boardId: string) => {
        const boardToDuplicate = boards.find(b => b.id === boardId);
        if (!boardToDuplicate) return;
        const newBoard = {
            ...boardToDuplicate,
            id: generateId(),
            name: `${boardToDuplicate.name} Copy`,
            history: [boardToDuplicate.elements],
            historyIndex: 0,
        };
        setBoards(prev => [...prev, newBoard]);
        setActiveBoardId(newBoard.id);
    }, [boards]);
    
    const handleDeleteBoard = useCallback((boardId: string) => {
        if (boards.length <= 1) return; // Can't delete the last board
        const boardToDelete = boards.find(board => board.id === boardId);
        const runtimeNodeIds = boardToDelete?.elements.filter(el => el.type === 'generationNode').map(el => el.id) ?? [];
        clearGenerationRuntime(runtimeNodeIds);
        delete generationAnchorByBoardRef.current[boardId];
        const nextBoards = boards.filter(board => board.id !== boardId);
        setBoards(nextBoards);
        if (activeBoardId === boardId && nextBoards.length > 0) {
            setActiveBoardId(nextBoards[0].id);
        }
    }, [activeBoardId, boards, clearGenerationRuntime]);
    
    const handleRenameBoard = useCallback((boardId: string, name: string) => {
        setBoards(prev => prev.map(b => b.id === boardId ? { ...b, name } : b));
    }, []);
    const handleReorderLayers = useCallback((draggedId: string, targetId: string, position: 'before' | 'after') => {
        commitAction(prev => {
            const newElements = [...prev];
            const draggedIndex = newElements.findIndex(el => el.id === draggedId);
            if (draggedIndex === -1) return prev;

            const [draggedItem] = newElements.splice(draggedIndex, 1);
            const targetIndex = newElements.findIndex(el => el.id === targetId);
            if (targetIndex === -1) {
                newElements.push(draggedItem);
                return newElements;
            }

            const finalIndex = position === 'before' ? targetIndex : targetIndex + 1;
            newElements.splice(finalIndex, 0, draggedItem);
            return newElements;
        });
    }, [commitAction]);
    const handleToggleElementVisibilityInSidebar = useCallback((id: string) => {
        const element = elementsRef.current.find(el => el.id === id);
        handlePropertyChange(id, { isVisible: !(element?.isVisible ?? true) });
    }, [handlePropertyChange]);
    const handleToggleElementLockInSidebar = useCallback((id: string) => {
        const element = elementsRef.current.find(el => el.id === id);
        handlePropertyChange(id, { isLocked: !(element?.isLocked ?? false) });
    }, [handlePropertyChange]);
    const handleRenameElementInSidebar = useCallback((id: string, name: string) => {
        handlePropertyChange(id, { name });
    }, [handlePropertyChange]);

    const generateBoardThumbnail = useCallback((elements: Element[], bgColor: string): string => {
         const THUMB_WIDTH = 120;
         const THUMB_HEIGHT = 80;

        if (elements.length === 0) {
            const emptySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${THUMB_WIDTH}" height="${THUMB_HEIGHT}"><rect width="100%" height="100%" fill="${bgColor}" /></svg>`;
            return `data:image/svg+xml;base64,${btoa(emptySvg)}`;
        }
        
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        elements.forEach(el => {
            const bounds = getElementBounds(el, elements);
            minX = Math.min(minX, bounds.x);
            minY = Math.min(minY, bounds.y);
            maxX = Math.max(maxX, bounds.x + bounds.width);
            maxY = Math.max(maxY, bounds.y + bounds.height);
        });

        const contentWidth = maxX - minX;
        const contentHeight = maxY - minY;

        if (contentWidth <= 0 || contentHeight <= 0) {
            const emptySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${THUMB_WIDTH}" height="${THUMB_HEIGHT}"><rect width="100%" height="100%" fill="${bgColor}" /></svg>`;
            return `data:image/svg+xml;base64,${btoa(emptySvg)}`;
        }

        const scale = Math.min(THUMB_WIDTH / contentWidth, THUMB_HEIGHT / contentHeight) * 0.9;
        const dx = (THUMB_WIDTH - contentWidth * scale) / 2 - minX * scale;
        const dy = (THUMB_HEIGHT - contentHeight * scale) / 2 - minY * scale;

        const svgContent = elements.map(el => {
             if (el.type === 'path') {
                const pathData = el.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
                return `<path d="${pathData}" stroke="${el.strokeColor}" stroke-width="${el.strokeWidth}" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${el.strokeOpacity || 1}" />`;
             }
             if (el.type === 'image') {
                 return `<image href="${el.href}" x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" />`;
             }
             // Add other element types for more accurate thumbnails if needed
             return '';
        }).join('');

        const fullSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${THUMB_WIDTH}" height="${THUMB_HEIGHT}"><rect width="100%" height="100%" fill="${bgColor}" /><g transform="translate(${dx} ${dy}) scale(${scale})">${svgContent}</g></svg>`;
        return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(fullSvg)))}`;
    }, []);
    const boardThumbnailGenerator = useCallback((elements: Board['elements']) => generateBoardThumbnail(elements, canvasBackgroundColor), [canvasBackgroundColor, generateBoardThumbnail]);
    const handleGenerateRef = useRef(handleGenerate);
    useEffect(() => {
        handleGenerateRef.current = handleGenerate;
    }, [handleGenerate]);
    const handlePromptBarGenerate = useCallback(() => {
        handleGenerateRef.current(undefined, 'prompt');
    }, []);
    const promptBarProps = useMemo(() => ({
        t,
        theme: resolvedTheme,
        compactMode: chromeMetrics.isTablet,
        embedded: true,
        prompt,
        setPrompt,
        onGenerate: handlePromptBarGenerate,
        isLoading,
        isSelectionActive,
        selectedElementCount: selectedElementIds.length,
        userEffects,
        onAddUserEffect: handleAddUserEffect,
        onDeleteUserEffect: handleDeleteUserEffect,
        imageAspectRatio,
        imageResolution,
        setImageAspectRatio,
        setImageResolution,
        selectedImageModel: selectedImageModel || undefined,
        imageModelOptions: providerStore.getAvailableModels('image').map(m => m.id),
        onImageModelChange: (model: string) => providerStore.setActiveModel('image', model),
        canvasElements: deferredElements,
        attachments: promptAttachments,
        onAddAttachments: handleAddPromptAttachmentFiles,
        onRemoveAttachment: handleRemovePromptAttachment,
        onMentionedElementIds: setMentionedElementIds,
        onLockCharacterFromSelection: handleLockCharacterFromSelection,
        canLockCharacter: !!selectedSingleImage,
        characterLocks,
        activeCharacterLockId,
        onSetActiveCharacterLock: handleSetActiveCharacterLock,
        imageProfiles: providerStore.profilesForCapability('image'),
        activeImageProfileId: providerStore.selections.activeProfileIdByCapability.image ?? null,
        onImageProfileChange: (id: string) => providerStore.setActiveProfile('image', id),
    }), [
        activeCharacterLockId,
        canvasBackgroundColor,
        characterLocks,
        chromeMetrics.isTablet,
        deferredElements,
        handleAddPromptAttachmentFiles,
        handleAddUserEffect,
        handleDeleteUserEffect,
        handleLockCharacterFromSelection,
        handleRemovePromptAttachment,
        handleSetActiveCharacterLock,
        imageAspectRatio,
        imageResolution,
        isLoading,
        isSelectionActive,
        providerStore,
        selectedImageModel,
        prompt,
        promptAttachments,
        resolvedTheme,
        selectedElementIds.length,
        selectedSingleImage,
        handlePromptBarGenerate,
        setImageAspectRatio,
        setImageResolution,
        setMentionedElementIds,
        setPrompt,
        t,
        userEffects,
    ]);

    return (
        <div className="theme-aware w-screen h-screen flex flex-col font-sans" style={{ backgroundColor: themePalette.appBackground }} onDragOver={handleDragOver} onDrop={handleDrop}>
            {isLoading && <Loader progressMessage={progressMessage} />}
            {error && (
                <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 p-3 bg-red-100 border border-red-400 text-red-700 rounded-md shadow-lg flex items-center max-w-lg">
                    <span className="flex-grow">{error}</span>
                    <button onClick={() => setError(null)} className="ml-4 p-1 rounded-full hover:bg-red-200" title={t('common.close')} aria-label={t('common.close')}>
                        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd"></path></svg>
                    </button>
                </div>
            )}
            <WorkspaceSidebar
                isOpen={!isLayerMinimized}
                onToggle={handleToggleLayerSidebar}
                outerGap={chromeMetrics.outerGap}
                panelWidth={chromeMetrics.sidebarWidth}
                boards={boards}
                activeBoardId={activeBoardId}
                onSwitchBoard={setActiveBoardId}
                onAddBoard={handleAddBoard}
                onRenameBoard={handleRenameBoard}
                onDuplicateBoard={handleDuplicateBoard}
                onDeleteBoard={handleDeleteBoard}
                generateBoardThumbnail={boardThumbnailGenerator}
                elements={deferredElements}
                selectedElementIds={selectedElementIds}
                onSelectElement={handleSelectElementInSidebar}
                onToggleVisibility={handleToggleElementVisibilityInSidebar}
                onToggleLock={handleToggleElementLockInSidebar}
                onRenameElement={handleRenameElementInSidebar}
                onReorder={handleReorderLayers}
            />
            {/* New Right Panel (multi-function: generate + inspiration) */}
            <RightPanel
                theme={resolvedTheme}
                isMinimized={isInspirationMinimized}
                onToggleMinimize={handleToggleInspirationSidebar}
                outerGap={chromeMetrics.outerGap}
                defaultWidth={chromeMetrics.rightPanelDefaultWidth}
                minWidth={chromeMetrics.rightPanelMinWidth}
                widthCap={chromeMetrics.rightPanelWidthCap}
                compactMode={chromeMetrics.isTablet}
                library={assetLibrary}
                generationHistory={generationHistory}
                onRemove={handleRemoveFromLibrary}
                onRename={handleRenameInLibrary}
                promptBarProps={promptBarProps}
                onWidthChange={setRightPanelWidth}
            />
            <CanvasSettings 
                isOpen={isSettingsPanelOpen} 
                onClose={handleCloseSettings} 
                language={language}
                setLanguage={setLanguage}
                themeMode={themeMode}
                resolvedTheme={resolvedTheme}
                setThemeMode={setThemeMode}
                wheelAction={wheelAction}
                setWheelAction={setWheelAction}
                imageAspectRatio={imageAspectRatio}
                imageResolution={imageResolution}
                setImageAspectRatio={setImageAspectRatio}
                setImageResolution={setImageResolution}
                t={t}
                providerStore={providerStore}
                clearKeysOnExit={clearKeysOnExit}
                setClearKeysOnExit={setClearKeysOnExit}
            />
            <Toolbar
                t={t}
                theme={resolvedTheme}
                compactScale={chromeMetrics.toolbarScale}
                topOffset={chromeMetrics.outerGap}
                leftClosed={chromeMetrics.toolbarLeftClosed}
                leftOpen={chromeMetrics.toolbarLeftOpen}
                activeTool={activeTool}
                setActiveTool={setActiveTool}
                drawingOptions={drawingOptions}
                setDrawingOptions={setDrawingOptions}
                onUpload={handleAddImageElement}
                isCropping={!!croppingState}
                onConfirmCrop={handleConfirmCrop}
                onCancelCrop={handleCancelCrop}
                onSettingsClick={handleOpenSettings}
                onLayersClick={handleToggleLayerSidebar}
                onBoardsClick={handleToggleLayerSidebar}
                onAssetsClick={handleToggleInspirationSidebar}
                onUndo={handleUndo}
                onRedo={handleRedo}
                isLayerPanelExpanded={!isLayerMinimized}
                onHeightChange={noop}
                onLeftChange={setToolbarLeft}
                canUndo={historyIndex > 0}
                canRedo={historyIndex < history.length - 1}
            />
            {addAssetModal?.open && (
                <AssetAddModal 
                    isOpen={addAssetModal.open}
                    onClose={handleCloseAssetModal}
                    previewDataUrl={addAssetModal.dataUrl}
                    onConfirm={(category, name) => {
                        const newItem: AssetItem = {
                            id: generateId(),
                            name,
                            category,
                            dataUrl: addAssetModal.dataUrl,
                            mimeType: addAssetModal.mimeType,
                            width: addAssetModal.width,
                            height: addAssetModal.height,
                            createdAt: Date.now(),
                        };
                        setAssetLibrary(prev => addAsset(prev, newItem));
                        setAddAssetModal(null);
                    }}
                />
            )}
            <div 
                className="compact-canvas-stage flex-grow relative overflow-hidden"
                style={{
                    paddingRight: chromeMetrics.isTablet ? `${chromeMetrics.outerGap}px` : `${rightPanelWidth + chromeMetrics.outerGap}px`,
                    paddingBottom: croppingState ? '0px' : `${chromeMetrics.outerGap}px`,
                    transition: 'padding-right 0.35s cubic-bezier(0.4, 0, 0.2, 1), padding-bottom 0.35s cubic-bezier(0.4, 0, 0.2, 1)'
                }}
            >
                <svg
                    ref={svgRef}
                    className="w-full h-full"
                    onMouseDown={handleMouseDown}
                    onMouseMove={handleMouseMove}
                    onMouseUp={handleMouseUp}
                    onMouseLeave={handleMouseUp}
                    onWheel={handleWheel}
                    onContextMenu={handleContextMenu}
                    style={{ cursor }}
                >
                    <defs>
                        <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
                            <circle cx="1" cy="1" r="1" className="fill-gray-400 opacity-50"/>
                        </pattern>
                         {elements.map(el => {
                            if (el.type === 'image' && el.borderRadius && el.borderRadius > 0) {
                                const clipPathId = `clip-${el.id}`;
                                return (
                                    <clipPath id={clipPathId} key={clipPathId}>
                                        <rect
                                            width={el.width}
                                            height={el.height}
                                            rx={el.borderRadius}
                                            ry={el.borderRadius}
                                        />
                                    </clipPath>
                                );
                            }
                            return null;
                        })}
                    </defs>
                    <g transform={`translate(${panOffset.x}, ${panOffset.y}) scale(${zoom})`}>
                        <rect x={-panOffset.x/zoom} y={-panOffset.y/zoom} width={`calc(100% / ${zoom})`} height={`calc(100% / ${zoom})`} fill="url(#grid)" />
                        {alignmentGuides.map((guide, idx) => (
                            guide.type === 'v' ? (
                                <line
                                    key={`guide-v-${idx}`}
                                    x1={guide.position}
                                    x2={guide.position}
                                    y1={guide.start}
                                    y2={guide.end}
                                    stroke="#3b82f6"
                                    strokeWidth={1 / zoom}
                                    pointerEvents="none"
                                />
                            ) : (
                                <line
                                    key={`guide-h-${idx}`}
                                    x1={guide.start}
                                    x2={guide.end}
                                    y1={guide.position}
                                    y2={guide.position}
                                    stroke="#3b82f6"
                                    strokeWidth={1 / zoom}
                                    pointerEvents="none"
                                />
                            )
                        ))}
                        
                        {elements.map(el => {
                            if (!isElementVisible(el, elements)) return null;

                            const isDraggingPreview = !!dragPreview?.movingElementIds.has(el.id);
                            const previewDx = isDraggingPreview ? dragPreview!.dx : 0;
                            const previewDy = isDraggingPreview ? dragPreview!.dy : 0;
                            const renderX = 'x' in el ? el.x + previewDx : 0;
                            const renderY = 'y' in el ? el.y + previewDy : 0;
                            const generationNodeScale = el.type === 'generationNode' ? clamp(1 / zoom, 1, 1.8) : 1;
                            const generationNodeRenderWidth = el.type === 'generationNode' ? el.width * generationNodeScale : null;
                            const generationNodeRenderHeight = el.type === 'generationNode' ? el.height * generationNodeScale : null;
                            const generationNodeRenderX = el.type === 'generationNode' && generationNodeRenderWidth != null
                                ? renderX - (generationNodeRenderWidth - el.width) / 2
                                : renderX;
                            const generationNodeRenderY = el.type === 'generationNode' && generationNodeRenderHeight != null
                                ? renderY - (generationNodeRenderHeight - el.height) / 2
                                : renderY;

                            const isSelected = selectedElementIds.includes(el.id);
                            let selectionComponent = null;

                            if (isSelected && !croppingState) {
                                if (selectedElementIds.length > 1 || el.type === 'path' || el.type === 'arrow' || el.type === 'line' || el.type === 'group' || el.type === 'generationNode') {
                                     const bounds = getElementBounds(el, elements);
                                     const displayBounds = el.type === 'generationNode'
                                        ? {
                                            x: generationNodeRenderX,
                                            y: generationNodeRenderY,
                                            width: generationNodeRenderWidth ?? bounds.width,
                                            height: generationNodeRenderHeight ?? bounds.height,
                                        }
                                        : isDraggingPreview
                                            ? { ...bounds, x: bounds.x + previewDx, y: bounds.y + previewDy }
                                            : bounds;
                                     selectionComponent = <rect x={displayBounds.x} y={displayBounds.y} width={displayBounds.width} height={displayBounds.height} fill="none" stroke="rgb(59 130 246)" strokeWidth={2/zoom} strokeDasharray={`${6/zoom} ${4/zoom}`} pointerEvents="none" />
                                } else if ((el.type === 'image' || el.type === 'shape' || el.type === 'text' || el.type === 'video')) {
                                    const handleSize = 8 / zoom;
                                    const handles = [
                                        { name: 'tl', x: renderX, y: renderY, cursor: 'nwse-resize' }, { name: 'tm', x: renderX + el.width / 2, y: renderY, cursor: 'ns-resize' }, { name: 'tr', x: renderX + el.width, y: renderY, cursor: 'nesw-resize' },
                                        { name: 'ml', x: renderX, y: renderY + el.height / 2, cursor: 'ew-resize' }, { name: 'mr', x: renderX + el.width, y: renderY + el.height / 2, cursor: 'ew-resize' },
                                        { name: 'bl', x: renderX, y: renderY + el.height, cursor: 'nesw-resize' }, { name: 'bm', x: renderX + el.width / 2, y: renderY + el.height, cursor: 'ns-resize' }, { name: 'br', x: renderX + el.width, y: renderY + el.height, cursor: 'nwse-resize' },
                                    ];
                                     selectionComponent = <g>
                                        <rect x={renderX} y={renderY} width={el.width} height={el.height} fill="none" stroke="rgb(59 130 246)" strokeWidth={2 / zoom} pointerEvents="none" />
                                        {handles.map(h => <rect key={h.name} data-handle={h.name} x={h.x - handleSize / 2} y={h.y - handleSize / 2} width={handleSize} height={handleSize} fill="white" stroke="#3b82f6" strokeWidth={1 / zoom} style={{ cursor: h.cursor }} />)}
                                    </g>;
                                }
                            }
                           
                            if (el.type === 'path') {
                                const pathData = el.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x + previewDx} ${p.y + previewDy}`).join(' ');
                                return <g key={el.id} data-id={el.id} className="cursor-pointer"><path d={pathData} stroke={el.strokeColor} strokeWidth={el.strokeWidth / zoom} fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="stroke" strokeOpacity={el.strokeOpacity} />{selectionComponent}</g>;
                            }
                            if (el.type === 'arrow') {
                                const [start, end] = el.points;
                                const movedStart = { x: start.x + previewDx, y: start.y + previewDy };
                                const movedEnd = { x: end.x + previewDx, y: end.y + previewDy };
                                const angle = Math.atan2(movedEnd.y - movedStart.y, movedEnd.x - movedStart.x);
                                const headLength = el.strokeWidth * 4;

                                const arrowHeadHeight = headLength * Math.cos(Math.PI / 6);
                                const lineEnd = {
                                    x: movedEnd.x - arrowHeadHeight * Math.cos(angle),
                                    y: movedEnd.y - arrowHeadHeight * Math.sin(angle),
                                };

                                const headPoint1 = { x: movedEnd.x - headLength * Math.cos(angle - Math.PI / 6), y: movedEnd.y - headLength * Math.sin(angle - Math.PI / 6) };
                                const headPoint2 = { x: movedEnd.x - headLength * Math.cos(angle + Math.PI / 6), y: movedEnd.y - headLength * Math.sin(angle + Math.PI / 6) };
                                return (
                                    <g key={el.id} data-id={el.id} className="cursor-pointer">
                                        <line x1={movedStart.x} y1={movedStart.y} x2={lineEnd.x} y2={lineEnd.y} stroke={el.strokeColor} strokeWidth={el.strokeWidth / zoom} strokeLinecap="round" />
                                        <polygon points={`${movedEnd.x},${movedEnd.y} ${headPoint1.x},${headPoint1.y} ${headPoint2.x},${headPoint2.y}`} fill={el.strokeColor} />
                                        {selectionComponent}
                                    </g>
                                );
                            }
                            if (el.type === 'line') {
                                const [start, end] = el.points;
                                const movedStart = { x: start.x + previewDx, y: start.y + previewDy };
                                const movedEnd = { x: end.x + previewDx, y: end.y + previewDy };
                                return (
                                    <g key={el.id} data-id={el.id} className="cursor-pointer">
                                        <line x1={movedStart.x} y1={movedStart.y} x2={movedEnd.x} y2={movedEnd.y} stroke={el.strokeColor} strokeWidth={el.strokeWidth / zoom} strokeLinecap="round" />
                                        {selectionComponent}
                                    </g>
                                );
                            }
                            if (el.type === 'text') {
                                const isEditing = editingElement?.id === el.id;
                                return (
                                    <g key={el.id} data-id={el.id} transform={`translate(${renderX}, ${renderY})`} className="cursor-pointer">
                                        {!isEditing && (
                                            <foreignObject width={el.width} height={el.height} style={{ overflow: 'visible' }}>
                                                <div style={{ fontSize: el.fontSize, color: el.fontColor, width: '100%', height: '100%', wordBreak: 'break-word' }}>
                                                    {el.text}
                                                </div>
                                            </foreignObject>
                                        )}
                                        {selectionComponent && React.cloneElement(selectionComponent, { transform: `translate(${-renderX}, ${-renderY})` })}
                                    </g>
                                )
                            }
                             if (el.type === 'shape') {
                                let shapeJsx;
                                if (el.shapeType === 'rectangle') shapeJsx = <rect width={el.width} height={el.height} rx={el.borderRadius || 0} ry={el.borderRadius || 0} />
                                else if (el.shapeType === 'circle') shapeJsx = <ellipse cx={el.width/2} cy={el.height/2} rx={el.width/2} ry={el.height/2} />
                                else if (el.shapeType === 'triangle') shapeJsx = <polygon points={`${el.width/2},0 0,${el.height} ${el.width},${el.height}`} />
                                return (
                                     <g key={el.id} data-id={el.id} transform={`translate(${renderX}, ${renderY})`} className="cursor-pointer">
                                        {shapeJsx && React.cloneElement(shapeJsx, { 
                                            fill: el.fillColor, 
                                            stroke: el.strokeColor, 
                                            strokeWidth: el.strokeWidth / zoom,
                                            strokeDasharray: el.strokeDashArray ? el.strokeDashArray.join(' ') : 'none'
                                        })}
                                        {selectionComponent && React.cloneElement(selectionComponent, { transform: `translate(${-renderX}, ${-renderY})` })}
                                    </g>
                                );
                            }
                            if (el.type === 'image') {
                                const hasBorderRadius = el.borderRadius && el.borderRadius > 0;
                                const clipPathId = `clip-${el.id}`;
                                return (
                                    <g
                                        key={el.id}
                                        data-id={el.id}
                                    >
                                        <image 
                                            transform={`translate(${renderX}, ${renderY})`} 
                                            href={el.href} 
                                            width={el.width} 
                                            height={el.height} 
                                            className={croppingState && croppingState.elementId !== el.id ? 'opacity-30' : ''} 
                                            clipPath={hasBorderRadius ? `url(#${clipPathId})` : undefined}
                                        />
                                        {selectionComponent}
                                    </g>
                                );
                            }
                             if (el.type === 'video') {
                                return (
                                    <g key={el.id} data-id={el.id}>
                                        <foreignObject x={renderX} y={renderY} width={el.width} height={el.height}>
                                            <video 
                                                src={el.href} 
                                                controls 
                                                style={{ width: '100%', height: '100%', borderRadius: '8px' }}
                                                className={croppingState ? 'opacity-30' : ''}
                                            ></video>
                                        </foreignObject>
                                        {selectionComponent}
                                    </g>
                                );
                            }
                            if (el.type === 'generationNode') {
                                const runtime = generationNodeRuntime[el.id];
                                const progress = runtime?.progress ?? el.progress;
                                const status = runtime?.status ?? el.status;
                                const message = runtime?.message ?? el.message ?? '正在生成...';
                                const promptPreview = el.prompt.trim().slice(0, 120);
                                return (
                                    <g key={el.id} data-id={el.id}>
                                        <foreignObject
                                            x={generationNodeRenderX}
                                            y={generationNodeRenderY}
                                            width={generationNodeRenderWidth ?? el.width}
                                            height={generationNodeRenderHeight ?? el.height}
                                        >
                                            <div
                                                style={{
                                                    width: '100%',
                                                    height: '100%',
                                                    borderRadius: '24px',
                                                    border: status === 'failed' ? '1px solid rgba(239,68,68,0.35)' : '1px solid rgba(148,163,184,0.25)',
                                                    background: status === 'failed'
                                                        ? 'linear-gradient(180deg, rgba(255,245,245,0.98) 0%, rgba(255,236,236,0.98) 100%)'
                                                        : 'linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(248,250,252,0.98) 100%)',
                                                    boxShadow: '0 20px 40px rgba(15, 23, 42, 0.12)',
                                                    padding: '18px 18px 16px',
                                                    boxSizing: 'border-box',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '10px',
                                                    color: '#0f172a',
                                                    overflow: 'hidden',
                                                }}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                                                        <div style={{
                                                            width: '34px',
                                                            height: '34px',
                                                            borderRadius: '12px',
                                                            background: status === 'failed' ? 'rgba(239,68,68,0.12)' : 'rgba(37,99,235,0.1)',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            color: status === 'failed' ? '#dc2626' : '#2563eb',
                                                            flexShrink: 0,
                                                        }}>
                                                            {status === 'failed' ? (
                                                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                                    <path d="M12 8v5" />
                                                                    <path d="M12 16h.01" />
                                                                    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
                                                                </svg>
                                                            ) : (
                                                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                                    <path d="M12 3v6" />
                                                                    <path d="m15.5 6.5-3.5 3.5-3.5-3.5" />
                                                                    <rect x="4" y="13" width="16" height="7" rx="2" />
                                                                </svg>
                                                            )}
                                                        </div>
                                                        <div style={{ minWidth: 0 }}>
                                                            <div style={{ fontSize: '14px', fontWeight: 700, lineHeight: 1.2 }}>
                                                                {status === 'failed' ? '生成失败' : '生成节点'}
                                                            </div>
                                                            <div style={{ marginTop: '4px', fontSize: '11px', color: status === 'failed' ? '#b91c1c' : '#64748b' }}>
                                                                {message}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <div style={{
                                                        padding: '6px 10px',
                                                        borderRadius: '999px',
                                                        background: status === 'failed' ? 'rgba(239,68,68,0.1)' : 'rgba(15,23,42,0.06)',
                                                        fontSize: '12px',
                                                        fontWeight: 700,
                                                        color: status === 'failed' ? '#b91c1c' : '#0f172a',
                                                        flexShrink: 0,
                                                    }}>
                                                        {status === 'failed' ? '失败' : `${Math.round(progress)}%`}
                                                    </div>
                                                </div>

                                                <div style={{
                                                    flex: 1,
                                                    borderRadius: '18px',
                                                    background: 'rgba(248,250,252,0.92)',
                                                    border: '1px solid rgba(226,232,240,0.9)',
                                                    padding: '12px 14px',
                                                    fontSize: '12px',
                                                    lineHeight: 1.5,
                                                    color: '#334155',
                                                    overflow: 'hidden',
                                                }}>
                                                    {promptPreview || '正在等待提示词...'}
                                                </div>

                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                                    <div style={{
                                                        height: '8px',
                                                        borderRadius: '999px',
                                                        background: status === 'failed' ? 'rgba(254,202,202,0.8)' : 'rgba(226,232,240,0.95)',
                                                        overflow: 'hidden',
                                                    }}>
                                                        <div style={{
                                                            width: `${status === 'failed' ? Math.max(progress, 12) : progress}%`,
                                                            height: '100%',
                                                            borderRadius: '999px',
                                                            background: status === 'failed'
                                                                ? 'linear-gradient(90deg, #f87171 0%, #ef4444 100%)'
                                                                : 'linear-gradient(90deg, #60a5fa 0%, #2563eb 100%)',
                                                            transition: 'width 180ms ease',
                                                        }} />
                                                    </div>
                                                    <div style={{ fontSize: '11px', color: '#64748b' }}>
                                                        {status === 'failed' ? '保留节点方便你查看失败状态或删除重试。' : '图片生成完成后会在这里原地替换为最终结果。'}
                                                    </div>
                                                </div>
                                            </div>
                                        </foreignObject>
                                        {selectionComponent}
                                    </g>
                                );
                            }
                             if (el.type === 'group') {
                                const bounds = getElementBounds(el, elements);
                                return (
                                    <g key={el.id} data-id={el.id} className="cursor-move">
                                        <rect
                                            x={bounds.x}
                                            y={bounds.y}
                                            width={bounds.width}
                                            height={bounds.height}
                                            fill="transparent"
                                            pointerEvents="all"
                                        />
                                        {selectionComponent}
                                    </g>
                                )
                             }
                            return null;
                        })}

                        {lassoPath && (
                            <path d={lassoPath.map((p, i) => i === 0 ? `M ${p.x} ${p.y}` : `L ${p.x} ${p.y}`).join(' ')} stroke="rgb(59 130 246)" strokeWidth={1 / zoom} strokeDasharray={`${4/zoom} ${4/zoom}`} fill="rgba(59, 130, 246, 0.1)" />
                        )}
                        
                        {selectedElementIds.length > 0 && !croppingState && !editingElement && (() => {
                            if (selectedElementIds.length > 1) {
                                return null;
                            } else if (singleSelectedElement) {
                                const element = singleSelectedElement;
                                const bounds = getElementBounds(element, elements);
                                const isImageToolbar = element.type === 'image';
                                let toolbarScreenWidth = 160;
                                if (element.type === 'shape') toolbarScreenWidth = 300;
                                if (element.type === 'text') toolbarScreenWidth = 220;
                                if (element.type === 'arrow' || element.type === 'line') toolbarScreenWidth = 220;
                                if (element.type === 'image') toolbarScreenWidth = 300;
                                if (element.type === 'video') toolbarScreenWidth = 160;
                                if (element.type === 'group') toolbarScreenWidth = 80;

                                const toolbarScreenHeight = isImageToolbar ? 60 : 56;
                                
                                const toolbarCanvasWidth = toolbarScreenWidth / zoom;
                                const toolbarCanvasHeight = toolbarScreenHeight / zoom;
                                const viewportPadding = 12 / zoom;
                                const viewportLeft = -panOffset.x / zoom + viewportPadding;
                                const viewportRight = window.innerWidth / zoom - panOffset.x / zoom - toolbarCanvasWidth - viewportPadding;
                                const viewportTop = -panOffset.y / zoom + viewportPadding;
                                const viewportBottom = window.innerHeight / zoom - panOffset.y / zoom - toolbarCanvasHeight - viewportPadding;
                                
                                const idealX = bounds.x + bounds.width / 2 - (toolbarCanvasWidth / 2);
                                const x = clamp(idealX, viewportLeft, Math.max(viewportLeft, viewportRight));
                                const aboveY = bounds.y - toolbarCanvasHeight - (10 / zoom);
                                const belowY = bounds.y + bounds.height + (10 / zoom);
                                const y = aboveY < viewportTop ? Math.min(belowY, Math.max(viewportTop, viewportBottom)) : aboveY;
                                
                                const toolbar = <div
                                    style={{ transform: `scale(${1 / zoom})`, transformOrigin: 'top left', width: `${toolbarScreenWidth}px`, height: `${toolbarScreenHeight}px` }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                >
                                    {isImageToolbar ? (
                                        <div className="flex h-full items-center gap-1.5 rounded-[22px] border border-white/80 bg-white/95 px-1.5 py-1.5 text-gray-800 shadow-[0_20px_50px_rgba(15,23,42,0.16)] backdrop-blur-xl">
                                            <div className="flex h-10 w-[66px] flex-col justify-center rounded-[18px] border border-neutral-200/80 bg-neutral-50 px-2">
                                                <div className="flex items-baseline justify-between leading-none">
                                                    <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
                                                        W
                                                    </span>
                                                    <span className="font-mono text-[11px] font-semibold text-neutral-700">
                                                        {Math.round((element as ImageElement).width)}
                                                    </span>
                                                </div>
                                                <div className="my-0.5 h-px bg-neutral-200/80" />
                                                <div className="flex items-baseline justify-between leading-none">
                                                    <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
                                                        H
                                                    </span>
                                                    <span className="font-mono text-[11px] font-semibold text-neutral-700">
                                                        {Math.round((element as ImageElement).height)}
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="h-10 w-px bg-neutral-200/80" />
                                            <div className="flex items-center gap-1">
                                                <button title={t('contextMenu.copy')} aria-label={t('contextMenu.copy')} onClick={() => handleCopyElement(element)} className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-neutral-200/80 bg-white text-neutral-700 transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-100 hover:text-neutral-950">
                                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                                                </button>
                                                <button title={t('contextMenu.download')} aria-label={t('contextMenu.download')} onClick={() => handleDownloadImage(element)} className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-neutral-200/80 bg-white text-neutral-700 transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-100 hover:text-neutral-950">
                                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                                                </button>
                                                <button
                                                    title="添加到素材库"
                                                    aria-label="添加到素材库"
                                                    onClick={async () => {
                                                        const { href, mimeType, width, height } = { href: (element as ImageElement).href, mimeType: (element as ImageElement).mimeType, width: (element as ImageElement).width, height: (element as ImageElement).height };
                                                        setAddAssetModal({ open: true, dataUrl: href, mimeType, width, height });
                                                    }}
                                                    className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-neutral-200/80 bg-white text-neutral-700 transition-all duration-150 hover:border-neutral-300 hover:bg-neutral-100 hover:text-neutral-950"
                                                >
                                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="M12 8v8"/></svg>
                                                </button>
                                                <button title={t('contextMenu.crop')} aria-label={t('contextMenu.crop')} onClick={() => handleStartCrop(element)} className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-blue-200 bg-blue-50 text-blue-700 transition-all duration-150 hover:border-blue-300 hover:bg-blue-100 hover:text-blue-800">
                                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6.13 1L6 16a2 2 0 0 0 2 2h15"></path><path d="M1 6.13L16 6a2 2 0 0 1 2 2v15"></path></svg>
                                                </button>
                                                <button title={t('contextMenu.delete')} aria-label={t('contextMenu.delete')} onClick={() => handleDeleteElement(element.id)} className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600 transition-all duration-150 hover:border-rose-300 hover:bg-rose-100 hover:text-rose-700">
                                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="p-1.5 bg-white rounded-lg shadow-lg flex items-center justify-start space-x-2 border border-gray-200 text-gray-800 overflow-x-auto">
                                            <button title={t('contextMenu.copy')} onClick={() => handleCopyElement(element)} className="p-2 rounded hover:bg-gray-100 flex items-center justify-center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg></button>
                                            {element.type === 'image' && <button title={t('contextMenu.download')} onClick={() => handleDownloadImage(element)} className="p-2 rounded hover:bg-gray-100 flex items-center justify-center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg></button>}
                                            {element.type === 'image' && <button title="Add to asset library" onClick={async () => {
                                                    const { href, mimeType, width, height } = { href: (element as ImageElement).href, mimeType: (element as ImageElement).mimeType, width: (element as ImageElement).width, height: (element as ImageElement).height };
                                                    setAddAssetModal({ open: true, dataUrl: href, mimeType, width, height });
                                                }} className="p-2 rounded hover:bg-gray-100 flex items-center justify-center">
                                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/><path d="M12 8v8"/></svg>
                                                </button>}
                                            {element.type === 'video' && <a title={t('contextMenu.download')} href={element.href} download={`video-${element.id}.mp4`} className="p-2 rounded hover:bg-gray-100 flex items-center justify-center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg></a>}
                                            {element.type === 'image' && <button title={t('contextMenu.crop')} onClick={() => handleStartCrop(element)} className="p-2 rounded hover:bg-gray-100 flex items-center justify-center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6.13 1L6 16a2 2 0 0 0 2 2h15"></path><path d="M1 6.13L16 6a2 2 0 0 1 2 2v15"></path></svg></button>}
                                            
                                            {element.type === 'shape' && (
                                                <>
                                                    <input type="color" title={t('contextMenu.fillColor')} value={element.fillColor} onChange={e => handlePropertyChange(element.id, { fillColor: e.target.value })} className="w-7 h-7 p-0 border-none rounded cursor-pointer" />
                                                    <div className="h-6 w-px bg-gray-200"></div>
                                                    <input type="color" title={t('contextMenu.strokeColor')} value={element.strokeColor} onChange={e => handlePropertyChange(element.id, { strokeColor: e.target.value })} className="w-7 h-7 p-0 border-none rounded cursor-pointer" />
                                                    <div className="h-6 w-px bg-gray-200"></div>
                                                    <div title={t('contextMenu.strokeStyle')} className="flex items-center space-x-1 p-1 bg-gray-100 rounded-md">
                                                        <button title={t('contextMenu.solid')} onClick={() => handlePropertyChange(element.id, { strokeDashArray: undefined })} className={`p-1 rounded ${!element.strokeDashArray ? 'bg-blue-200' : 'hover:bg-gray-200'}`}>
                                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                                                        </button>
                                                        <button title={t('contextMenu.dashed')} onClick={() => handlePropertyChange(element.id, { strokeDashArray: [10, 10] })} className={`p-1 rounded ${element.strokeDashArray?.toString() === '10,10' ? 'bg-blue-200' : 'hover:bg-gray-200'}`}>
                                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="9" y2="12"></line><line x1="15" y1="12" x2="19" y2="12"></line></svg>
                                                        </button>
                                                        <button title={t('contextMenu.dotted')} onClick={() => handlePropertyChange(element.id, { strokeDashArray: [2, 6] })} className={`p-1 rounded ${element.strokeDashArray?.toString() === '2,6' ? 'bg-blue-200' : 'hover:bg-gray-200'}`}>
                                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="5" y1="12" x2="5.01" y2="12"></line><line x1="12" y1="12" x2="12.01" y2="12"></line><line x1="19" y1="12" x2="19.01" y2="12"></line></svg>
                                                        </button>
                                                    </div>
                                                </>
                                            )}
                                             
                                            {element.type === 'text' && <input type="color" title={t('contextMenu.fontColor')} value={element.fontColor} onChange={e => handlePropertyChange(element.id, { fontColor: e.target.value })} className="w-7 h-7 p-0 border-none rounded cursor-pointer" />}
                                            {element.type === 'text' && <input type="number" title={t('contextMenu.fontSize')} value={element.fontSize} onChange={e => handlePropertyChange(element.id, { fontSize: parseInt(e.target.value, 10) || 16 })} className="w-16 p-1 border rounded bg-gray-100 text-gray-800" />}
                                            {(element.type === 'arrow' || element.type === 'line') && <input type="color" title={t('contextMenu.strokeColor')} value={element.strokeColor} onChange={e => handlePropertyChange(element.id, { strokeColor: e.target.value })} className="w-7 h-7 p-0 border-none rounded cursor-pointer" />}
                                            {(element.type === 'arrow' || element.type === 'line') && <input type="range" title={t('contextMenu.strokeWidth')} min="1" max="50" value={element.strokeWidth} onChange={e => handlePropertyChange(element.id, { strokeWidth: parseInt(e.target.value, 10) })} className="w-20" />}
                                            <div className="h-6 w-px bg-gray-200"></div>
                                            <button title={t('contextMenu.delete')} onClick={() => handleDeleteElement(element.id)} className="p-2 rounded hover:bg-red-100 hover:text-red-600 flex items-center justify-center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
                                        </div>
                                    )}
                                </div>;
                                
                                return (
                                    <foreignObject x={x} y={y} width={toolbarCanvasWidth} height={toolbarCanvasHeight} style={{ overflow: 'visible' }}>
                                        {toolbar}
                                    </foreignObject>
                                );
                            }
                            return null;
                        })()}
                        {editingElement && (() => {
                             const element = elements.find(el => el.id === editingElement.id) as TextElement;
                             if (!element) return null;
                             return <foreignObject 
                                x={element.x} y={element.y} width={element.width} height={element.height}
                                onMouseDown={(e) => e.stopPropagation()}
                             >
                                <textarea
                                    ref={editingTextareaRef}
                                    value={editingElement.text}
                                    onChange={(e) => setEditingElement({ ...editingElement, text: e.target.value })}
                                    onBlur={() => handleStopEditing()}
                                    placeholder={t('editor.editText')}
                                    title={t('editor.editText')}
                                    style={{
                                        width: '100%', height: '100%', border: 'none', padding: 0, margin: 0,
                                        outline: 'none', resize: 'none', background: 'transparent',
                                        fontSize: element.fontSize, color: element.fontColor,
                                        overflow: 'hidden'
                                    }}
                                 />
                             </foreignObject>
                        })()}
                        {croppingState && (
                             <g>
                                <path
                                    d={`M ${-panOffset.x/zoom},${-panOffset.y/zoom} H ${window.innerWidth/zoom - panOffset.x/zoom} V ${window.innerHeight/zoom - panOffset.y/zoom} H ${-panOffset.x/zoom} Z M ${croppingState.cropBox.x},${croppingState.cropBox.y} v ${croppingState.cropBox.height} h ${croppingState.cropBox.width} v ${-croppingState.cropBox.height} Z`}
                                    fill="rgba(0,0,0,0.5)"
                                    fillRule="evenodd"
                                    pointerEvents="none"
                                />
                                <rect x={croppingState.cropBox.x} y={croppingState.cropBox.y} width={croppingState.cropBox.width} height={croppingState.cropBox.height} fill="none" stroke="white" strokeWidth={2 / zoom} pointerEvents="all" />
                                {(() => {
                                    const { x, y, width, height } = croppingState.cropBox;
                                    const handleSize = 10 / zoom;
                                    const handles = [
                                        { name: 'tl', x, y, cursor: 'nwse-resize' }, { name: 'tr', x: x + width, y, cursor: 'nesw-resize' },
                                        { name: 'bl', x, y: y + height, cursor: 'nesw-resize' }, { name: 'br', x: x + width, y: y + height, cursor: 'nwse-resize' },
                                    ];
                                    return handles.map(h => <rect key={h.name} data-handle={h.name} x={h.x - handleSize/2} y={h.y - handleSize/2} width={handleSize} height={handleSize} fill="white" stroke="#3b82f6" strokeWidth={1/zoom} style={{ cursor: h.cursor }}/>)
                                })()}
                            </g>
                        )}
                        {selectionBox && (
                             <rect
                                x={selectionBox.x}
                                y={selectionBox.y}
                                width={selectionBox.width}
                                height={selectionBox.height}
                                fill="rgba(59, 130, 246, 0.1)"
                                stroke="rgb(59, 130, 246)"
                                strokeWidth={1 / zoom}
                            />
                        )}
                    </g>
                </svg>
                 {contextMenu && (() => {
                    const hasDrawableSelection = elements.some(el => selectedElementIds.includes(el.id) && el.type !== 'image' && el.type !== 'video');
                    const isGroupable = selectedElementIds.length > 1;
                    const isUngroupable = selectedElementIds.length === 1 && elements.find(el => el.id === selectedElementIds[0])?.type === 'group';

                    return (
                        <div style={{ top: contextMenu.y, left: contextMenu.x }} className="absolute z-30 bg-white rounded-md shadow-lg border border-gray-200 text-sm py-1 text-gray-800" onContextMenu={e => e.stopPropagation()}>
                           {isGroupable && <button onClick={handleGroup} className="block w-full text-left px-4 py-1.5 hover:bg-gray-100">{t('contextMenu.group')}</button>}
                           {isUngroupable && <button onClick={handleUngroup} className="block w-full text-left px-4 py-1.5 hover:bg-gray-100">{t('contextMenu.ungroup')}</button>}
                           {(isGroupable || isUngroupable) && <div className="border-t border-gray-100 my-1"></div>}
                            
                            {contextMenu.elementId && (<>
                                <button onClick={() => handleLayerAction(contextMenu.elementId!, 'forward')} className="block w-full text-left px-4 py-1.5 hover:bg-gray-100">{t('contextMenu.bringForward')}</button>
                                <button onClick={() => handleLayerAction(contextMenu.elementId!, 'backward')} className="block w-full text-left px-4 py-1.5 hover:bg-gray-100">{t('contextMenu.sendBackward')}</button>
                                <div className="border-t border-gray-100 my-1"></div>
                                <button onClick={() => handleLayerAction(contextMenu.elementId!, 'front')} className="block w-full text-left px-4 py-1.5 hover:bg-gray-100">{t('contextMenu.bringToFront')}</button>
                                <button onClick={() => handleLayerAction(contextMenu.elementId!, 'back')} className="block w-full text-left px-4 py-1.5 hover:bg-gray-100">{t('contextMenu.sendToBack')}</button>
                            </>)}
                            
                            {hasDrawableSelection && (
                                <>
                                    <div className="border-t border-gray-100 my-1"></div>
                                    <button onClick={handleRasterizeSelection} className="block w-full text-left px-4 py-1.5 hover:bg-gray-100">{t('contextMenu.rasterize')}</button>
                                </>
                            )}
                        </div>
                    );
                })()}
            </div>
        </div>
    );
};

const App: React.FC = () => (
    <PreferencesStoreProvider>
        <ProviderStoreProvider>
            <AppInner />
        </ProviderStoreProvider>
    </PreferencesStoreProvider>
);

export default App;
