export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

type Listener = () => void;
const unauthListeners = new Set<Listener>();
export const onUnauthorised = (l: Listener) => {
  unauthListeners.add(l);
  return () => {
    unauthListeners.delete(l);
  };
};

export const IS_DEMO = import.meta.env.VITE_DEMO_MODE === "true";

const GET_FRESH_MS = 6_000;
const GET_MAX_STALE_MS = 25_000;
const getCache = new Map<string, { data: unknown; at: number }>();
const inflightGets = new Map<string, Promise<unknown>>();

function isCacheableGet(url: string): boolean {
  if (url.startsWith("/auth")) return false;
  if (url.startsWith("/backups/download") || url.includes("/download") || url.endsWith("/export")) return false;
  return true;
}

/** Clears all in-memory GET caches (called automatically on any mutation, logout, or 401). */
export function clearApiCache() {
  getCache.clear();
  inflightGets.clear();
}

async function fetchNetwork<T>(method: string, url: string, body?: unknown): Promise<T> {
  if (IS_DEMO) {
    const { demoApi, DemoApiError } = await import("./demo-backend");
    try {
      return await demoApi<T>(method, url, body);
    } catch (e) {
      if (e instanceof DemoApiError) {
        if (e.status === 401 && !url.startsWith("/auth")) {
          clearApiCache();
          unauthListeners.forEach((l) => l());
        }
        throw new ApiError(e.status, e.message);
      }
      throw e;
    }
  }
  const res = await fetch("/api" + url, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith("/auth")) {
      clearApiCache();
      unauthListeners.forEach((l) => l());
    }
    throw new ApiError(res.status, json.error ?? `Request failed (${res.status})`, json.code);
  }
  return json as T;
}

function revalidateGet<T>(url: string): Promise<T> {
  const existing = inflightGets.get(url) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fetchNetwork<T>("GET", url)
    .then((data) => {
      getCache.set(url, { data, at: Date.now() });
      return data;
    })
    .finally(() => {
      inflightGets.delete(url);
    });
  inflightGets.set(url, p);
  return p;
}

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const upper = method.toUpperCase();
  if (upper !== "GET") {
    // Any state-changing call invalidates cached GET views immediately so numbers are never stale
    clearApiCache();
    return fetchNetwork<T>(upper, url, body);
  }

  if (!isCacheableGet(url)) {
    return fetchNetwork<T>("GET", url);
  }

  const cached = getCache.get(url);
  if (cached) {
    const age = Date.now() - cached.at;
    if (age <= GET_FRESH_MS) {
      return cached.data as T;
    }
    if (age <= GET_MAX_STALE_MS) {
      // Return warm cached response immediately and refresh silently in background
      void revalidateGet<T>(url).catch(() => {});
      return cached.data as T;
    }
  }

  return revalidateGet<T>(url);
}

/** Low-priority background warm-up for common routes right after login. */
export function prefetchGet(url: string) {
  if (!isCacheableGet(url) || getCache.has(url) || inflightGets.has(url)) return;
  void revalidateGet(url).catch(() => {});
}

export const get = <T,>(url: string) => api<T>("GET", url);
export const post = <T,>(url: string, body?: unknown) => api<T>("POST", url, body ?? {});
export const put = <T,>(url: string, body?: unknown) => api<T>("PUT", url, body ?? {});
export const del = <T,>(url: string, body?: unknown) => api<T>("DELETE", url, body ?? {});

declare global {
  interface Window {
    desktop?: {
      isDesktop: true;
      savePdf(opts: { fileName: string; landscape?: boolean }): Promise<{ ok: boolean; filePath?: string }>;
      chooseFolder(): Promise<string | null>;
      chooseBackupFile(): Promise<string | null>;
      openDataFolder(): Promise<void>;
    };
  }
}

/** Saves the current view as PDF (desktop) or opens the print dialog (browser). */
export async function saveAsPdf(fileName: string) {
  if (window.desktop) return window.desktop.savePdf({ fileName });
  window.print();
  return { ok: true };
}

export function downloadCsv(fileName: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    let s = v == null ? "" : String(v);
    if (typeof v === "string" && /^[=+\-@]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
