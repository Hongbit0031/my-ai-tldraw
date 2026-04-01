/**
 * API Key 加密存储工具
 * 使用 AES-GCM 加密 API Key，避免明文存储在 localStorage 中。
 * 密钥派生自一个随机生成的设备指纹，存储在 sessionStorage 或 localStorage。
 */

import { appStore } from './localforageStore';

const LEGACY_LOCAL_VAULT_KEY = 'userApiKeys.v1.vault';
const LEGACY_PLAIN_KEY = 'userApiKeys.v1';

// New default vault location (IndexedDB via localforage)
export const DEFAULT_IDB_VAULT_KEY = 'making.providerKeys.v1.vault';
const VAULT_SALT_KEY = 'vault.salt';
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

async function getOrCreateSalt(): Promise<Uint8Array> {
    const existing = localStorage.getItem(VAULT_SALT_KEY);
    if (existing) {
        return Uint8Array.from(atob(existing), c => c.charCodeAt(0));
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    localStorage.setItem(VAULT_SALT_KEY, btoa(String.fromCharCode(...salt)));
    return salt;
}

/**
 * 派生加密密钥。
 * 使用固定的设备标识 + 随机 salt 通过 PBKDF2 派生。
 * 这不是密码级安全（因为 passphrase 可被读取），但确保 localStorage
 * 中的 key 不再是可直接复制使用的明文。
 */
async function deriveKey(salt: Uint8Array): Promise<CryptoKey> {
    // 使用 origin + userAgent 作为伪设备指纹
    const passphrase = `${location.origin}::${navigator.userAgent}`;
    const keyMaterial = await crypto.subtle.importKey(
        'raw',
        ENCODER.encode(passphrase),
        'PBKDF2',
        false,
        ['deriveKey'],
    );
    return crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
    );
}

export async function encryptKeys(data: unknown): Promise<string> {
    const salt = await getOrCreateSalt();
    const key = await deriveKey(salt);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = ENCODER.encode(JSON.stringify(data));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
    // Pack as: iv (12 bytes) + ciphertext
    const packed = new Uint8Array(iv.length + new Uint8Array(ciphertext).length);
    packed.set(iv, 0);
    packed.set(new Uint8Array(ciphertext), iv.length);
    return btoa(String.fromCharCode(...packed));
}

export async function decryptKeys<T = unknown>(encoded: string): Promise<T | null> {
    try {
        const salt = await getOrCreateSalt();
        const key = await deriveKey(salt);
        const packed = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
        const iv = packed.slice(0, 12);
        const ciphertext = packed.slice(12);
        const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
        return JSON.parse(DECODER.decode(plaintext)) as T;
    } catch {
        return null;
    }
}

/**
 * 保存加密 vault 到 IndexedDB（localforage）。
 */
export async function saveVaultEncrypted(storageKey: string, data: unknown): Promise<void> {
    const encrypted = await encryptKeys(data);
    await appStore.setItem(storageKey, encrypted);
}

/**
 * 从 IndexedDB 读取并解密 vault；可选从 localStorage 兼容迁移。
 */
export async function loadVaultDecrypted<T = unknown>(
    storageKey: string,
    legacyLocalStorageKey?: string,
): Promise<{ data: T | null; migratedFromLegacy: boolean }> {
    const vault = await appStore.getItem<string>(storageKey);
    if (vault) {
        const result = await decryptKeys<T>(vault);
        if (result !== null) return { data: result, migratedFromLegacy: false };
    }

    if (legacyLocalStorageKey) {
        const legacy = localStorage.getItem(legacyLocalStorageKey);
        if (legacy) {
            const decrypted = await decryptKeys<T>(legacy);
            if (decrypted !== null) {
                await saveVaultEncrypted(storageKey, decrypted);
                localStorage.removeItem(legacyLocalStorageKey);
                return { data: decrypted, migratedFromLegacy: true };
            }
        }
    }

    return { data: null, migratedFromLegacy: false };
}

/**
 * 清除 vault（IndexedDB）与 legacy localStorage 项。
 */
export async function clearVaultData(storageKey: string, legacyLocalStorageKey?: string): Promise<void> {
    await appStore.removeItem(storageKey);
    if (legacyLocalStorageKey) localStorage.removeItem(legacyLocalStorageKey);
}

/**
 * 迁移 legacy localStorage vault 到 IndexedDB vault。
 */
export async function migrateLegacyLocalStorageVaultToIDB(
    storageKey: string,
    legacyLocalStorageKey: string,
): Promise<void> {
    const legacy = localStorage.getItem(legacyLocalStorageKey);
    if (!legacy) return;
    const decrypted = await decryptKeys(legacy);
    if (decrypted !== null) {
        await saveVaultEncrypted(storageKey, decrypted);
    }
    localStorage.removeItem(legacyLocalStorageKey);
}

// ────────────────────────────────────────────────────────────────
// Back-compat exports (used by legacy code paths; will be removed)
// ────────────────────────────────────────────────────────────────
export async function saveKeysEncrypted(keys: unknown): Promise<void> {
    await saveVaultEncrypted(DEFAULT_IDB_VAULT_KEY, keys);
}

export async function loadKeysDecrypted<T = unknown>(): Promise<T | null> {
    const { data } = await loadVaultDecrypted<T>(DEFAULT_IDB_VAULT_KEY, LEGACY_LOCAL_VAULT_KEY);
    if (data !== null) return data;
    const legacyPlain = localStorage.getItem(LEGACY_PLAIN_KEY);
    if (!legacyPlain) return null;
    try {
        return JSON.parse(legacyPlain) as T;
    } catch {
        return null;
    }
}

export function clearAllKeyData(): void {
    void clearVaultData(DEFAULT_IDB_VAULT_KEY, LEGACY_LOCAL_VAULT_KEY);
    localStorage.removeItem(LEGACY_PLAIN_KEY);
    localStorage.removeItem(VAULT_SALT_KEY);
}

export async function migrateLegacyKeys(): Promise<void> {
    await migrateLegacyLocalStorageVaultToIDB(DEFAULT_IDB_VAULT_KEY, LEGACY_LOCAL_VAULT_KEY);
    const legacyPlain = localStorage.getItem(LEGACY_PLAIN_KEY);
    if (!legacyPlain) return;
    try {
        const parsed = JSON.parse(legacyPlain);
        await saveVaultEncrypted(DEFAULT_IDB_VAULT_KEY, parsed);
        localStorage.removeItem(LEGACY_PLAIN_KEY);
    } catch {
        localStorage.removeItem(LEGACY_PLAIN_KEY);
    }
}
