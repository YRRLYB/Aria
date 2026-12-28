/** NetEase snapshots may predate the stream route, or belong to a previous
 * embedded server. Resolve the stable song id locally, without caching the
 * upstream signed URL or carrying over a previous connection's credentials. */
export function neteasePlayback(id: string, providerId?: string, streamUrl?: string | null) {
  const raw = providerId?.trim() || id;
  const key = raw.replace(/^netease:/, "");
  const url = streamUrl?.trim() || undefined;
  if (!/^\d{1,20}$/.test(key) || id.startsWith("aria-room:")) {
    return { providerId, streamUrl: url };
  }
  const route = `/api/providers/netease/tracks/${key}/stream`;
  // Room relays, cross-source bindings and explicitly supplied custom
  // streams must keep their own routing. Only rebind Aria's NetEase URLs.
  const proxy = /^(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?)?\/api\/(?:providers|sources)\/netease\/(?:tracks\/\d+\/stream|stream\/\d+)(?:[?#].*)?$/i;
  return { providerId: key, streamUrl: !url || proxy.test(url) ? route : url };
}
