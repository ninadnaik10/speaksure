// Base URL for the FastAPI backend. Set per mode in .env.development /
// .env.production; falls back to same-origin /api.
const API_BASE = (import.meta.env.VITE_API_BASE ?? "/api").replace(/\/+$/, "");

export function apiUrl(path: string): string {
  return `${API_BASE}/${path.replace(/^\/+/, "")}`;
}
