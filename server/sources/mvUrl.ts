/** Music services can return an absolute URL, a scheme-relative CDN URL,
 *  or a list of candidates. Only an HTTP media URL belongs in the proxy. */
export function firstMvUrl(...values: unknown[]): string | undefined {
  for (const value of values) {
    for (const candidate of Array.isArray(value) ? value : [value]) {
      if (typeof candidate !== "string") continue;
      const raw = candidate.trim();
      if (!/^(?:https?:)?\/\//i.test(raw)) continue;
      try {
        const parsed = new URL(raw.startsWith("//") ? "https:" + raw : raw);
        if (!parsed.username && !parsed.password) return parsed.href;
      } catch {
        // A malformed alternative should not hide a usable CDN entry.
      }
    }
  }
}
