import type { AppStore } from "../server/types";

export function resetSecretBoxCache(): void;
export function encryptSecret(value: string, file: string): string;
export function decryptSecret(value: string, file: string): string;
export function readProfileAuth(record: Partial<AppStore> & { encryptedAuth?: string }, dir: string): Partial<AppStore>;
export function sealProfileAuth(record: AppStore, dir: string): Partial<AppStore> & { encryptedAuth?: string };
