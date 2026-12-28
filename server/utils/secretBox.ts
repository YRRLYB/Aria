import path from "node:path";
import { dataDir } from "./paths";
import * as profileSecrets from "../../electron/profileSecrets.cjs";

export const resetSecretBoxCache = profileSecrets.resetSecretBoxCache;

export function encryptSecret(plaintext: string, keyFile = path.join(dataDir, ".secret-key")): string {
  return profileSecrets.encryptSecret(plaintext, keyFile);
}

export function decryptSecret(stored: string, keyFile = path.join(dataDir, ".secret-key")): string {
  return profileSecrets.decryptSecret(stored, keyFile);
}
