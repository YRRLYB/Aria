import { useEffect, useRef, useState } from "react";
import type { ViewId } from "@/data/music";
import { api, type SourceManifestInfo } from "@/lib/api";
import { syncPluginUiThemes } from "@/lib/pluginThemeBridge";
import { formatPluginSourceDisplayName, setDynamicSourceLabels } from "@/lib/trackLabels";

function sourceCatalog(sources: SourceManifestInfo[]) {
  const installed = new Set<string>();
  const enabled = new Set<string>();
  const labels: Record<string, string> = {};
  for (const source of sources) {
    installed.add(source.id);
    if (source.enabled === false) continue;
    enabled.add(source.id);
    const label = formatPluginSourceDisplayName(source.name);
    if (label) labels[source.id] = label;
  }
  return { installed, enabled, labels };
}

type SourceCatalog = ReturnType<typeof sourceCatalog>;

function sameCatalog(previous: SourceCatalog | null, next: SourceCatalog) {
  return previous !== null &&
    previous.installed.size === next.installed.size &&
    previous.enabled.size === next.enabled.size &&
    [...next.installed].every((id) => previous.installed.has(id)) &&
    [...next.enabled].every((id) => previous.enabled.has(id) && previous.labels[id] === next.labels[id]);
}

/** Navigation, search and account refreshes share the same source switches. */
export function useSourceCatalog(view: ViewId) {
  const [catalog, setCatalog] = useState<SourceCatalog | null>(null);
  const latest = useRef<SourceCatalog | null>(null);
  const revision = useRef(0);

  useEffect(() => {
    function refresh() {
      const request = ++revision.current;
      void api.listSources().then(({ sources }) => {
        if (request !== revision.current) return;
        // The source endpoint waits for plugin boot, including on cold start.
        void syncPluginUiThemes();
        const next = sourceCatalog(sources);
        if (sameCatalog(latest.current, next)) return;
        latest.current = next;
        setDynamicSourceLabels(next.labels);
        setCatalog(next);
      }).catch(() => {
        // Keep the last good catalog. A view change or source event can retry.
      });
    }

    // Revalidate on entry, never on the result of the request itself.
    if (!latest.current || view === "playlists" || view === "settings" || view === "plugins") refresh();
    window.addEventListener("aria-sources-changed", refresh);
    return () => {
      window.removeEventListener("aria-sources-changed", refresh);
    };
  }, [view]);

  useEffect(() => () => { revision.current += 1; }, []);
  return catalog;
}
