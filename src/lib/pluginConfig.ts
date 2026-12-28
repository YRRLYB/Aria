export const savedSecret = "••••••••";

export function isSecretField(key: string): boolean {
  return /(?:secret|password|token|cookie|credential|authorization|api[_-]?key|session[_-]?key|private[_-]?key)/i.test(key);
}

export function publicPluginConfig(config: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(config).map(([key, value]) =>
    [key, isSecretField(key) && typeof value === "string" && value ? savedSecret : value]));
}
