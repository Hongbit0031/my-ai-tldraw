import localforage from 'localforage';

// Unified localforage instance for the app (IndexedDB-backed in browsers)
export const appStore = localforage.createInstance({ name: 'making-lovart' });

