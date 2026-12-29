// Code Connect 引擎（前后端共用，无 DOM / Node 依赖）
// 1 份设计组件契约 → 多框架（React / Vue）代码生成，同时支持 L1 Props、Slot 覆写提取与 L2 styleOverrides
import type { N } from './components';
import type { CodeTargetConfig, LibraryCodeConfig } from './db';

export type PropSchemaField = {
  type: 'string' | 'boolean' | 'number' | 'enum';
  label?: string;
  options?: string[];
};

export type ComponentTargetOverride = {
  component?: string;
  importName?: string;
  propsMap?: Record<string, string>;
  extraProps?: Record<string, unknown>;
};

export type ComponentCodeSpec = {
  component: string;
  props?: Record<string, unknown>;
  propSchema?: Record<string, PropSchemaField>;
  /** 从视觉子树中提取文字/属性（例如 { children: { node: 'btn-primary-label', prop: 'content' } }） */
  slots?: Record<string, { node: string; prop?: string }>;
  targets?: Record<string, ComponentTargetOverride>;
};

export type GeneratedCode = {
  framework: 'react' | 'vue';
  targetKey: string;
  packageName: string;
  componentName: string;
  importSymbol: string;
  importLine: string;
  snippet: string;
  fullCode: string;
  docsUrl?: string;
  overridesCount: number;
};

/** 递归在展开后的子树中查找末尾匹配 slotNodeId 的节点（兼容实例前缀 instId/slotId） */
function findSlotNode(root: N, slotNodeId: string): N | null {
  if (root.id === slotNodeId || root.id.endsWith(`/${slotNodeId}`)) return root;
  for (const c of root.children ?? []) {
    const hit = findSlotNode(c, slotNodeId);
    if (hit) return hit;
  }
  return null;
}

const cssKeyToCamel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const camelToKebab = (k: string) => k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

const formatReactPropValue = (v: unknown): string => {
  if (typeof v === 'string') return JSON.stringify(v);
  return `{${JSON.stringify(v)}}`;
};

const formatVuePropAttr = (k: string, v: unknown): string => {
  if (v === true) return k;
  if (typeof v === 'string') return `${k}=${JSON.stringify(v)}`;
  return `:${k}="${JSON.stringify(v).replace(/"/g, "'")}"`;
};

function formatStyleOverridesReact(style: Record<string, unknown>): string {
  const entries = Object.entries(style).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!entries.length) return '';
  const body = entries.map(([k, v]) => `${cssKeyToCamel(k)}: ${JSON.stringify(v)}`).join(', ');
  return `style={{ ${body} }}`;
}

function formatStyleOverridesVue(style: Record<string, unknown>): string {
  const entries = Object.entries(style).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (!entries.length) return '';
  const body = entries.map(([k, v]) => `${camelToKebab(k)}: ${typeof v === 'number' && !['opacity', 'fontWeight', 'lineHeight', 'zIndex'].includes(k) ? `${v}px` : String(v)}`).join('; ');
  return `style="${body}"`;
}

/** 合并组件默认 Props、节点实例 Props 与视觉 Slot 提取值 */
export function resolveEffectiveProps(node: N, spec?: ComponentCodeSpec | null): { props: Record<string, unknown>; childrenText?: string } {
  const merged: Record<string, unknown> = { ...(spec?.props ?? {}) };
  let childrenText: string | undefined;

  if (spec?.slots) {
    for (const [propName, s] of Object.entries(spec.slots)) {
      const hit = findSlotNode(node, s.node);
      const val = hit ? hit[s.prop ?? 'content'] : undefined;
      if (val !== undefined) {
        if (propName === 'children') childrenText = String(val);
        else merged[propName] = val;
      }
    }
  }

  if (node.props && typeof node.props === 'object' && !Array.isArray(node.props)) {
    for (const [k, v] of Object.entries(node.props as Record<string, unknown>)) {
      if (v === null || v === undefined) delete merged[k];
      else merged[k] = v;
    }
  }

  if (typeof node.childrenText === 'string') childrenText = node.childrenText;
  return { props: merged, childrenText };
}

/** 根据组件契约 + 组件库多框架配置，为 React 或 Vue 生成真实业务调用代码 */
export function generateComponentCode(opts: {
  node: N;
  spec?: ComponentCodeSpec | null;
  codeConfig?: LibraryCodeConfig | null;
  target?: string;
}): GeneratedCode | null {
  const { node, spec, codeConfig } = opts;
  const componentBase = (typeof node.component === 'string' && node.component) || spec?.component;
  if (!componentBase) return null;

  const targetKeys = Object.keys(codeConfig?.targets ?? {});
  const targetKey = opts.target && codeConfig?.targets?.[opts.target] ? opts.target : (codeConfig?.defaultTarget ?? targetKeys[0] ?? 'react');
  const targetCfg: CodeTargetConfig = codeConfig?.targets?.[targetKey] ?? {
    package: targetKey === 'vue' ? 'ant-design-vue' : 'antd',
    framework: targetKey === 'vue' ? 'vue' : 'react',
  };
  const framework = targetCfg.framework;
  const targetOver = spec?.targets?.[targetKey] ?? spec?.targets?.[framework];

  const componentName = targetOver?.component ?? componentBase;
  const rootImportName = targetOver?.importName ?? componentName.split('.')[0];
  const importLine =
    targetCfg.importStyle === 'default'
      ? `import ${rootImportName} from '${targetCfg.package}';`
      : `import { ${rootImportName} } from '${targetCfg.package}';`;

  const { props: rawProps, childrenText } = resolveEffectiveProps(node, spec);
  const props: Record<string, unknown> = { ...rawProps, ...(targetOver?.extraProps ?? {}) };

  const styleOverrides =
    node.styleOverrides && typeof node.styleOverrides === 'object' && !Array.isArray(node.styleOverrides)
      ? (node.styleOverrides as Record<string, unknown>)
      : {};
  const overrideEntries = Object.entries(styleOverrides).filter(([, v]) => v !== undefined && v !== null && v !== '');

  const attrs: string[] = [];
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    const mappedKey = targetOver?.propsMap?.[k] ?? k;
    if (framework === 'react') {
      attrs.push(v === true ? mappedKey : `${mappedKey}=${formatReactPropValue(v)}`);
    } else {
      attrs.push(formatVuePropAttr(mappedKey, v));
    }
  }
  if (overrideEntries.length) {
    attrs.push(framework === 'react' ? formatStyleOverridesReact(styleOverrides) : formatStyleOverridesVue(styleOverrides));
  }

  const attrStr = attrs.length ? ` ${attrs.join(' ')}` : '';
  const snippet = childrenText !== undefined ? `<${componentName}${attrStr}>${childrenText}</${componentName}>` : `<${componentName}${attrStr} />`;
  const fullCode =
    framework === 'vue'
      ? `<script setup lang="ts">\n${importLine}\n</script>\n\n<template>\n  ${snippet}\n</template>`
      : `${importLine}\n\n${snippet}`;

  return {
    framework,
    targetKey,
    packageName: targetCfg.package,
    componentName,
    importSymbol: rootImportName,
    importLine,
    snippet,
    fullCode,
    docsUrl: targetCfg.docsUrl,
    overridesCount: overrideEntries.length,
  };
}

/** 遍历画板/子树，输出带真实组件库 Import 与调用清单的结构化代码（供 dboard code 和 AI Agent 使用） */
export function generateTreeCode(opts: {
  root: N;
  resolveSpec: (ref: string) => { spec?: ComponentCodeSpec | null; codeConfig?: LibraryCodeConfig | null } | null;
  target?: string;
}): { imports: string[]; lines: string[]; componentsUsed: number } {
  const importMap = new Map<string, Set<string>>();
  const lines: string[] = [];
  let componentsUsed = 0;

  const walk = (n: N, depth: number) => {
    const pad = '  '.repeat(depth);
    const ref = typeof n.ref === 'string' ? n.ref : '';
    const resolved = ref ? opts.resolveSpec(ref) : null;
    if (n.type === 'code' || resolved?.spec) {
      const gen = generateComponentCode({ node: n, spec: resolved?.spec, codeConfig: resolved?.codeConfig, target: opts.target });
      if (gen) {
        componentsUsed++;
        const rootSym = gen.importSymbol;
        const set = importMap.get(gen.packageName) ?? new Set<string>();
        set.add(rootSym);
        importMap.set(gen.packageName, set);
        const note = gen.overridesCount ? ` {/* ⚠️ L2 覆写 ${gen.overridesCount} 项样式 */}` : '';
        lines.push(`${pad}${gen.snippet}${note}`);
        return;
      }
    }
    const label = n.name ? ` data-name=${JSON.stringify(n.name)}` : '';
    if (n.type === 'text') {
      lines.push(`${pad}<span>${String(n.content ?? '')}</span>`);
      return;
    }
    if (!n.children?.length) {
      lines.push(`${pad}<div data-id="${n.id}"${label} />`);
      return;
    }
    lines.push(`${pad}<div data-id="${n.id}"${label}>`);
    for (const c of n.children) walk(c, depth + 1);
    lines.push(`${pad}</div>`);
  };

  walk(opts.root, 0);
  const imports = [...importMap.entries()].map(([pkg, syms]) => `import { ${[...syms].sort().join(', ')} } from '${pkg}';`);
  return { imports, lines, componentsUsed };
}
