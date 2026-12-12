export function resolveMediaUrl(serverUrl: string, pathOrUrl?: string | null): string | undefined {
  if (!pathOrUrl) return undefined;
  if (pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')) return pathOrUrl;
  return `${serverUrl}${pathOrUrl}`;
}
