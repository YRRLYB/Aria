import { RemoteCoverCache } from "../remoteCoverCache";
import { HttpError } from "../utils/httpError";
import { assertPublicHttpUrl, fetchWithPolicy } from "../utils/publicHttp";
import { isHostAllowedByNetworkPermissions } from "./workerProtocol";

/** Use the same host rules when mapping a result, serving a cache hit and
 * following each redirect. A plain domain grant does not cover subdomains. */
export function communityArtworkUrl(value: string, hosts: readonly string[]) {
  const target = assertPublicHttpUrl(value);
  if (value.length > 2048 || target.port || !isHostAllowedByNetworkPermissions(target.href, hosts)) {
    throw new HttpError(403, "封面地址未获授权", "COMMUNITY_ARTWORK_DENIED");
  }
  target.hash = "";
  return target;
}

export function createCommunityCoverCache(directory: string, hosts: readonly string[]) {
  const validateUrl = (value: string) => communityArtworkUrl(value, hosts);
  return new RemoteCoverCache({
    directory, sizing: null, validateUrl, errorPrefix: "COMMUNITY_COVER",
    maxAssetBytes: 4 * 1024 * 1024, maxCacheBytes: 96 * 1024 * 1024,
    fetcher: (url, init) => fetchWithPolicy(String(url), init, { checkUrl: validateUrl }),
  });
}
