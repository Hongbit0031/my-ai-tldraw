import type { GenerationHistoryItem } from '../types';
import { appStore } from './localforageStore';

const STORAGE_KEY = 'making.generationHistory.v1';
const MAX_HISTORY_ITEMS = 18;

export async function migrateHistoryFromLocalStorage() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        await appStore.setItem(STORAGE_KEY, raw);
        localStorage.removeItem(STORAGE_KEY);
    } catch (err) {
        console.warn('History migration skipped:', err);
    }
}

export const loadGenerationHistory = async (): Promise<GenerationHistoryItem[]> => {
    try {
        const raw = await appStore.getItem<string>(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
        console.error('Load generation history failed:', err);
        return [];
    }
};

export const saveGenerationHistory = async (items: GenerationHistoryItem[]) => {
    await appStore.setItem(STORAGE_KEY, JSON.stringify(items));
};

export const addGenerationHistoryItem = (
    items: GenerationHistoryItem[],
    item: GenerationHistoryItem
): GenerationHistoryItem[] => {
    const next = [item, ...items.filter(existing => existing.dataUrl !== item.dataUrl)].slice(0, MAX_HISTORY_ITEMS);
    saveGenerationHistory(next).catch(err => console.error('Persist generation history failed:', err));
    return next;
};
