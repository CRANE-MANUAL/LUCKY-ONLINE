const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';
const NORMALIZED_API_BASE = RAW_API_BASE.trim().replace(/\/+$/, '');

/**
 * Resolves a backend API path against optional VITE_API_BASE_URL.
 * - Empty (default): same-origin relative path (/api/...)
 * - Set (e.g. Cloudflare Pages frontend -> Cloud Run backend): https://backend.example.com/api/...
 */
export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return NORMALIZED_API_BASE ? `${NORMALIZED_API_BASE}${normalizedPath}` : normalizedPath;
}
