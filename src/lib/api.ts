const RAW_API_BASE =
  window.location.hostname === 'lucky-online.pages.dev'
    ? 'https://lucky-online-server.onrender.com'
    : (import.meta.env.VITE_API_BASE_URL as string | undefined) || '';

const NORMALIZED_API_BASE = RAW_API_BASE.trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return NORMALIZED_API_BASE
    ? `${NORMALIZED_API_BASE}${normalizedPath}`
    : normalizedPath;
}
