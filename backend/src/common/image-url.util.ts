const SPORTMONKS_CDN_BASE = 'https://cdn.sportmonks.com';

/**
 * Normalize provider image paths into safe, token-free HTTPS URLs.
 * Returns null if the input is empty or invalid.
 */
export function normalizeProviderImageUrl(
  rawPath?: string | null,
  provider: 'sportmonks' | 'cricsheet' | string = 'sportmonks',
): string | null {
  if (!rawPath) return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      parsed.searchParams.delete('api_token');
      return parsed.toString();
    } catch {
      return null;
    }
  }

  if (provider === 'sportmonks') {
    const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    return `${SPORTMONKS_CDN_BASE}${cleanPath}`;
  }

  return null;
}
