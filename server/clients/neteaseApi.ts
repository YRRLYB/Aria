// This package scans and loads its module tree on import. Keep it out of
// cold starts, even when cached NetEase metadata is present in the profile.
let loading: Promise<typeof import("NeteaseCloudMusicApi")> | undefined;

export function loadNeteaseApi() {
  return loading ??= import("NeteaseCloudMusicApi")
    .then(module => module.default)
    .catch(error => {
      loading = undefined;
      throw error;
    });
}
