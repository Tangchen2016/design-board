// 真实组件库 ESM Runtime 加载器（浏览器端运行）
// 1. 暴露宿主 React 18 到 window.__DBOARD_REACT__，避免外部组件库 bundle 产生双 React 实例冲突
// 2. 动态加载组件库的 ESM bundle（存在 SQLite assets 或本地 dev server）与可选 CSS 样式表
// 3. 在画布中通过 React createRoot + ErrorBoundary 挂载真实组件，并叠加 L2 styleOverrides
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import type { LibraryRuntimeConfig } from './db';

declare global {
  interface Window {
    __DBOARD_REACT__?: {
      React: typeof React;
      jsxRuntime: typeof ReactJsxRuntime;
    };
  }
}

if (typeof window !== 'undefined' && !window.__DBOARD_REACT__) {
  window.__DBOARD_REACT__ = { React, jsxRuntime: ReactJsxRuntime };
}

type Mod = Record<string, unknown>;
const cache = new Map<string, Promise<Mod>>();
const loadedMods = new Map<string, Mod>();
const roots = new WeakMap<HTMLElement, Root>();
const trackedHosts = new WeakMap<HTMLElement, Set<HTMLElement>>();

const resolveRuntimeUrl = (libId: string, entry: string) => {
  const clean = entry.replace(/^\.\//, '');
  if (/^(https?:|\/)/.test(clean)) return clean;
  return `/projects/${libId}/${clean}`;
};

function ensureCss(libId: string, cssPath?: string) {
  if (!cssPath || typeof document === 'undefined') return;
  const href = resolveRuntimeUrl(libId, cssPath);
  const existing = document.querySelector<HTMLLinkElement>(`link[data-db-lib-css="${CSS.escape(libId)}"]`);
  if (existing) {
    if (existing.getAttribute('href') !== href) existing.setAttribute('href', href);
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.dataset.dbLibCss = libId;
  document.head.appendChild(link);
}

export function invalidateLibraryRuntime(libId: string) {
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`${libId}::`)) {
      cache.delete(key);
      loadedMods.delete(key);
    }
  }
}

export function loadLibraryRuntime(libId: string, cfg: LibraryRuntimeConfig): Promise<Mod> {
  ensureCss(libId, cfg.css);
  const key = `${libId}::${cfg.entry}::${cfg.exportName ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const url = resolveRuntimeUrl(libId, cfg.entry);
  const p = import(/* @vite-ignore */ url)
    .then((m: Mod) => {
      const mod = cfg.exportName && m[cfg.exportName] && typeof m[cfg.exportName] === 'object' ? (m[cfg.exportName] as Mod) : ((m.default && typeof m.default === 'object' && Object.keys(m).length === 1 ? m.default : m) as Mod);
      loadedMods.set(key, mod);
      return mod;
    })
    .catch((e) => {
      cache.delete(key);
      throw e;
    });
  cache.set(key, p);
  return p;
}

export function peekLibraryRuntime(libId: string, cfg: LibraryRuntimeConfig): Mod | null {
  ensureCss(libId, cfg.css);
  const key = `${libId}::${cfg.entry}::${cfg.exportName ?? ''}`;
  return loadedMods.get(key) ?? null;
}

function resolveComponentFromMod(mod: Mod, name: string): React.ElementType | null {
  let cur: unknown = mod;
  for (const seg of name.split('.')) {
    if (!cur || (typeof cur !== 'object' && typeof cur !== 'function')) return null;
    cur = (cur as Record<string, unknown>)[seg];
  }
  if (typeof cur === 'function' || (typeof cur === 'object' && cur !== null && '$$typeof' in cur)) {
    return cur as React.ElementType;
  }
  return null;
}

class CodeBoundary extends React.Component<{ label: string; children?: React.ReactNode }, { err: string }> {
  state = { err: '' };
  static getDerivedStateFromError(e: Error) {
    return { err: e.message || String(e) };
  }
  render() {
    if (this.state.err) {
      return React.createElement(
        'div',
        {
          style: {
            padding: '6px 10px',
            borderRadius: 6,
            border: '1px solid #ff4d4f',
            background: '#fff2f0',
            color: '#cf1322',
            fontSize: 12,
            fontFamily: 'ui-monospace, Menlo, monospace',
          },
        },
        `${this.props.label}: ${this.state.err}`,
      );
    }
    return this.props.children;
  }
}

export function normalizeStyleOverrides(raw?: Record<string, unknown>): React.CSSProperties {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined || v === null || v === '') continue;
    const camel = k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[camel] = v;
  }
  return out as React.CSSProperties;
}

export function unmountCodeRoots(boardHost: HTMLElement) {
  const set = trackedHosts.get(boardHost);
  if (!set) return;
  for (const el of set) {
    const r = roots.get(el);
    if (r) {
      roots.delete(el);
      queueMicrotask(() => r.unmount());
    }
  }
  set.clear();
}

export function renderLiveCodeElement(opts: {
  boardHost?: HTMLElement;
  container: HTMLElement;
  libId: string;
  runtime: LibraryRuntimeConfig;
  componentName: string;
  props: Record<string, unknown>;
  childrenText?: string;
  styleOverrides?: Record<string, unknown>;
  themeMode?: string;
  onLoaded?: () => void;
}) {
  const { boardHost, container, libId, runtime, componentName, props, childrenText, styleOverrides, themeMode, onLoaded } = opts;
  const mountMod = (mod: Mod) => {
    const Comp = resolveComponentFromMod(mod, componentName);
    if (!Comp) {
      container.innerHTML = `<div style="padding:6px 10px;border:1px dashed #ff4d4f;border-radius:6px;background:#fff2f0;color:#cf1322;font-size:12px">组件库 ${libId} 未导出 ${componentName}</div>`;
      return;
    }
    const mergedStyle: React.CSSProperties = {
      ...((props.style as React.CSSProperties | undefined) ?? {}),
      ...normalizeStyleOverrides(styleOverrides),
    };
    const finalProps: Record<string, unknown> = { ...props };
    if (Object.keys(mergedStyle).length) finalProps.style = mergedStyle;

    const el = childrenText !== undefined ? React.createElement(Comp, finalProps, childrenText) : React.createElement(Comp, finalProps);
    const ThemeWrapper = resolveComponentFromMod(mod, '__ThemeWrapper');
    const wrapped = ThemeWrapper ? React.createElement(ThemeWrapper, { mode: themeMode ?? 'light' }, el) : el;
    const tree = React.createElement(CodeBoundary, { label: `${libId}:${componentName}` }, wrapped);

    let root = roots.get(container);
    if (!root) {
      container.innerHTML = '';
      root = createRoot(container);
      roots.set(container, root);
    }
    if (boardHost) {
      const set = trackedHosts.get(boardHost) ?? new Set<HTMLElement>();
      set.add(container);
      trackedHosts.set(boardHost, set);
    }
    root.render(tree);
  };

  const cached = peekLibraryRuntime(libId, runtime);
  if (cached) {
    mountMod(cached);
    return true;
  }
  loadLibraryRuntime(libId, runtime)
    .then((mod) => {
      if (!container.isConnected) return;
      mountMod(mod);
      onLoaded?.();
    })
    .catch((e) => {
      if (!container.isConnected) return;
      container.innerHTML = `<div style="padding:6px 10px;border:1px dashed #ff4d4f;border-radius:6px;background:#fff2f0;color:#cf1322;font-size:12px">加载组件库 ${libId} 失败：${String((e as Error)?.message ?? e)}</div>`;
    });
  return false;
}
