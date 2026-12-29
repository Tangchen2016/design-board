// 内置官方组件库预设（零外部依赖，输出标准 Pen 节点树 + 明暗双主题 Design Tokens）
// 每个预设都经过 doc.ts validate() 严格校验，安装后即为普通可编辑组件库，可被多个 Team 绑定复用
import type { ComponentCodeSpec } from './code-connect';
import type { LibraryCodeConfig } from './db';
import type { Design, Node } from './doc';

export type LibraryPresetMeta = {
  id: string;
  name: string;
  tagline: string;
  category: string;
  swatches: string[];
  themes: string[];
  boardCount: number;
  componentCount: number;
};

export type LibraryPresetData = LibraryPresetMeta & {
  design: Design;
  boards: Record<string, Node>;
  codeConfig?: LibraryCodeConfig;
};

const tv = (light: string, dark: string) => ({
  type: 'color',
  value: [
    { value: light, theme: { mode: 'light' } },
    { value: dark, theme: { mode: 'dark' } },
  ],
});

/** 给预设里的组件节点自动补齐全局唯一 id（防止同一画板内子节点 id 冲突） */
function scopeIds(prefix: string, n: Node, isRoot = true): Node {
  const id = isRoot ? n.id : `${prefix}-${n.id}`;
  return {
    ...n,
    id,
    ...(n.children ? { children: n.children.map((c) => scopeIds(prefix, c, false)) } : {}),
  };
}

const comp = (id: string, name: string, body: { type: string; children?: Node[]; code?: ComponentCodeSpec; [k: string]: unknown }): Node =>
  scopeIds(id, { ...body, id, name: `◆ ${name}`, reusable: true }, true);

const ANTD_BTN_SCHEMA: ComponentCodeSpec['propSchema'] = {
  type: { type: 'enum', label: '类型', options: ['primary', 'default', 'dashed', 'text', 'link'] },
  size: { type: 'enum', label: '尺寸', options: ['small', 'middle', 'large'] },
  danger: { type: 'boolean', label: '危险态' },
  disabled: { type: 'boolean', label: '禁用' },
  loading: { type: 'boolean', label: '加载中' },
};

const section = (id: string, title: string, items: Node[], gap = 16): Node => ({
  id: `sec-${id}`,
  type: 'frame',
  name: title,
  layout: 'vertical',
  gap: 12,
  width: 'fill_container',
  children: [
    { id: `sec-${id}-t`, type: 'text', name: '分组标题', content: title, fontSize: 13, fontWeight: '600', fill: '$text-2' },
    { id: `sec-${id}-row`, type: 'frame', name: '组件行', layout: 'horizontal', gap, alignItems: 'center', width: 'fill_container', children: items },
  ],
});

const boardHeader = (id: string, tag: string, title: string, desc: string): Node => ({
  id: `${id}-head`,
  type: 'frame',
  name: '画板页头',
  layout: 'vertical',
  gap: 6,
  padding: [0, 0, 20, 0],
  stroke: '$split',
  strokeWidth: { bottom: 1 },
  width: 'fill_container',
  children: [
    { id: `${id}-tag`, type: 'text', content: tag, fontSize: 12, fontWeight: '600', fill: '$brand' },
    { id: `${id}-title`, type: 'text', content: title, fontSize: 24, fontWeight: '600', fill: '$text' },
    { id: `${id}-desc`, type: 'text', content: desc, fontSize: 13, fill: '$text-2' },
  ],
});

const SVG_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
const SVG_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>';
const SVG_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const SVG_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const SVG_INFO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
const SVG_RIGHT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>';

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Ant Design 5（企业级中后台标准组件库）
// ═══════════════════════════════════════════════════════════════════════════════
function buildAntd(): Omit<LibraryPresetData, 'boardCount' | 'componentCount'> {
  const vars: Design['vars'] = {
    brand: tv('#1677ff', '#1668dc'),
    'brand-bg': tv('#e6f4ff', '#111a2c'),
    'brand-border': tv('#91caff', '#15325b'),
    success: tv('#52c41a', '#49aa19'),
    'success-bg': tv('#f6ffed', '#162312'),
    'success-border': tv('#b7eb8f', '#274916'),
    warning: tv('#faad14', '#d89614'),
    'warning-bg': tv('#fffbe6', '#2b2111'),
    'warning-border': tv('#ffe58f', '#594214'),
    error: tv('#ff4d4f', '#dc4446'),
    'error-bg': tv('#fff2f0', '#2a1215'),
    'error-border': tv('#ffccc7', '#58181c'),
    canvas: tv('#f5f5f5', '#0a0a0a'),
    surface: tv('#ffffff', '#141414'),
    fill: tv('#f0f0f0', '#262626'),
    text: tv('#141414', '#f0f0f0'),
    'text-2': tv('#595959', '#a6a6a6'),
    'text-3': tv('#8c8c8c', '#737373'),
    border: tv('#d9d9d9', '#424242'),
    split: tv('#f0f0f0', '#303030'),
  };

  const inputsBoard: Node = {
    id: 'antd-inputs',
    type: 'frame',
    name: '01 按钮与表单控件',
    width: 1440,
    height: 980,
    layout: 'vertical',
    gap: 28,
    padding: 48,
    fill: '$surface',
    children: [
      boardHeader('ai', 'ANT DESIGN 5 · 通用与数据录入', '按钮、输入框与选择控件', '所有组件均已标记 reusable: true 并绑定明暗双主题 Token，可直接以 antd:<组件id> 跨项目复用。'),
      section('btns', 'Button 按钮', [
        comp('btn-primary', '主按钮 Primary', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 6, fill: '$brand',
          effect: { type: 'shadow', offset: { x: 0, y: 2 }, blur: 0, color: '#0591ff1a' },
          code: { component: 'Button', props: { type: 'primary' }, propSchema: ANTD_BTN_SCHEMA, slots: { children: { node: 'btn-primary-label' } }, targets: { vue: { component: 'a-button', importName: 'Button' } } },
          children: [{ id: 'label', type: 'text', content: '主要按钮', fontSize: 14, fontWeight: '500', fill: '#ffffff' }],
        }),
        comp('btn-default', '默认按钮 Default', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'Button', props: { type: 'default' }, propSchema: ANTD_BTN_SCHEMA, slots: { children: { node: 'btn-default-label' } }, targets: { vue: { component: 'a-button', importName: 'Button' } } },
          children: [{ id: 'label', type: 'text', content: '默认按钮', fontSize: 14, fill: '$text' }],
        }),
        comp('btn-dashed', '虚线按钮 Dashed', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1, strokeStyle: 'dashed',
          code: { component: 'Button', props: { type: 'dashed' }, propSchema: ANTD_BTN_SCHEMA, slots: { children: { node: 'btn-dashed-label' } }, targets: { vue: { component: 'a-button', importName: 'Button' } } },
          children: [{ id: 'label', type: 'text', content: '虚线按钮', fontSize: 14, fill: '$text' }],
        }),
        comp('btn-danger', '危险按钮 Danger', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 6, fill: '$error',
          code: { component: 'Button', props: { type: 'primary', danger: true }, propSchema: ANTD_BTN_SCHEMA, slots: { children: { node: 'btn-danger-label' } }, targets: { vue: { component: 'a-button', importName: 'Button' } } },
          children: [{ id: 'label', type: 'text', content: '删除操作', fontSize: 14, fontWeight: '500', fill: '#ffffff' }],
        }),
        comp('btn-text', '文字按钮 Text', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 12], cornerRadius: 6,
          code: { component: 'Button', props: { type: 'link' }, propSchema: ANTD_BTN_SCHEMA, slots: { children: { node: 'btn-text-label' } }, targets: { vue: { component: 'a-button', importName: 'Button' } } },
          children: [{ id: 'label', type: 'text', content: '链接操作', fontSize: 14, fill: '$brand' }],
        }),
      ]),
      section('inputs', 'Input / Select 输入与选择', [
        comp('input', '输入框 Input', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', width: 240, height: 32, padding: [0, 11], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'Input', props: { placeholder: '请输入内容' }, propSchema: { placeholder: { type: 'string', label: '占位提示' }, size: { type: 'enum', label: '尺寸', options: ['small', 'middle', 'large'] }, allowClear: { type: 'boolean', label: '允许清空' }, disabled: { type: 'boolean', label: '禁用' } }, slots: { placeholder: { node: 'input-placeholder' } }, targets: { vue: { component: 'a-input', importName: 'Input', propsMap: { value: 'v-model:value' } } } },
          children: [{ id: 'placeholder', type: 'text', content: '请输入内容', fontSize: 14, fill: '$text-3' }],
        }),
        comp('input-search', '搜索框 Search', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 8, width: 260, height: 32, padding: [0, 11], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'Input.Search', props: { placeholder: '搜索关键字或编号', allowClear: true }, propSchema: { placeholder: { type: 'string', label: '占位提示' }, allowClear: { type: 'boolean', label: '允许清空' }, enterButton: { type: 'boolean', label: '搜索按钮' } }, slots: { placeholder: { node: 'input-search-placeholder' } }, targets: { vue: { component: 'a-input-search', importName: 'InputSearch' } } },
          children: [
            { id: 'ic', type: 'svg', width: 14, height: 14, fill: '$text-3', content: SVG_SEARCH },
            { id: 'placeholder', type: 'text', content: '搜索关键字或编号', fontSize: 14, fill: '$text-3' },
          ],
        }),
        comp('select', '下拉框 Select', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 220, height: 32, padding: [0, 11], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'Select', props: { defaultValue: 'all', placeholder: '全部状态' }, propSchema: { placeholder: { type: 'string', label: '占位提示' }, size: { type: 'enum', label: '尺寸', options: ['small', 'middle', 'large'] }, disabled: { type: 'boolean', label: '禁用' } }, slots: { placeholder: { node: 'select-value' } }, targets: { vue: { component: 'a-select', importName: 'Select', propsMap: { value: 'v-model:value' } } } },
          children: [
            { id: 'value', type: 'text', content: '全部状态', fontSize: 14, fill: '$text' },
            { id: 'arrow', type: 'svg', width: 14, height: 14, fill: '$text-3', content: SVG_DOWN },
          ],
        }),
        comp('textarea', '多行文本 TextArea', {
          type: 'frame', layout: 'vertical', width: 280, height: 76, padding: [6, 11], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'Input.TextArea', props: { rows: 3, placeholder: '请输入详细说明…' }, propSchema: { rows: { type: 'number', label: '行数' }, placeholder: { type: 'string', label: '占位提示' } }, slots: { placeholder: { node: 'textarea-placeholder' } }, targets: { vue: { component: 'a-textarea', importName: 'Textarea' } } },
          children: [{ id: 'placeholder', type: 'text', content: '请输入详细说明…', fontSize: 14, fill: '$text-3' }],
        }),
      ]),
      section('toggles', 'Switch / Checkbox / Radio / Segmented', [
        comp('switch-on', '开关开启 Switch On', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'end', width: 44, height: 22, padding: 2, cornerRadius: 11, fill: '$brand',
          code: { component: 'Switch', props: { defaultChecked: true }, propSchema: { defaultChecked: { type: 'boolean', label: '默认开启' }, size: { type: 'enum', label: '尺寸', options: ['default', 'small'] }, disabled: { type: 'boolean', label: '禁用' } }, targets: { vue: { component: 'a-switch', importName: 'Switch', propsMap: { defaultChecked: 'v-model:checked' } } } },
          children: [{ id: 'knob', type: 'ellipse', width: 18, height: 18, fill: '#ffffff' }],
        }),
        comp('switch-off', '开关关闭 Switch Off', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'start', width: 44, height: 22, padding: 2, cornerRadius: 11, fill: '$text-3',
          code: { component: 'Switch', props: { defaultChecked: false }, propSchema: { defaultChecked: { type: 'boolean', label: '默认开启' }, disabled: { type: 'boolean', label: '禁用' } }, targets: { vue: { component: 'a-switch', importName: 'Switch', propsMap: { defaultChecked: 'v-model:checked' } } } },
          children: [{ id: 'knob', type: 'ellipse', width: 18, height: 18, fill: '#ffffff' }],
        }),
        comp('checkbox-on', '复选框选中 Checkbox', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 8,
          code: { component: 'Checkbox', props: { defaultChecked: true }, propSchema: { defaultChecked: { type: 'boolean', label: '选中' }, disabled: { type: 'boolean', label: '禁用' } }, slots: { children: { node: 'checkbox-on-label' } }, targets: { vue: { component: 'a-checkbox', importName: 'Checkbox' } } },
          children: [
            { id: 'box', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, cornerRadius: 4, fill: '$brand', children: [{ id: 'ck', type: 'svg', width: 12, height: 12, fill: '#ffffff', content: SVG_CHECK }] },
            { id: 'label', type: 'text', content: '已选中选项', fontSize: 14, fill: '$text' },
          ],
        }),
        comp('checkbox-off', '复选框未选 Checkbox', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 8,
          code: { component: 'Checkbox', props: { defaultChecked: false }, propSchema: { defaultChecked: { type: 'boolean', label: '选中' }, disabled: { type: 'boolean', label: '禁用' } }, slots: { children: { node: 'checkbox-off-label' } }, targets: { vue: { component: 'a-checkbox', importName: 'Checkbox' } } },
          children: [
            { id: 'box', type: 'frame', width: 16, height: 16, cornerRadius: 4, fill: '$surface', stroke: '$border', strokeWidth: 1 },
            { id: 'label', type: 'text', content: '未选中选项', fontSize: 14, fill: '$text' },
          ],
        }),
        comp('radio-on', '单选框 Radio', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 8,
          code: { component: 'Radio', props: { defaultChecked: true }, slots: { children: { node: 'radio-on-label' } }, targets: { vue: { component: 'a-radio', importName: 'Radio' } } },
          children: [
            { id: 'ring', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, cornerRadius: 8, fill: '$surface', stroke: '$brand', strokeWidth: 1.5, children: [{ id: 'dot', type: 'ellipse', width: 8, height: 8, fill: '$brand' }] },
            { id: 'label', type: 'text', content: '单选已选中', fontSize: 14, fill: '$text' },
          ],
        }),
        comp('segmented', '分段控制器 Segmented', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 2, padding: 2, cornerRadius: 6, fill: '$fill',
          code: { component: 'Segmented', props: { options: ['列表视图', '看板视图', '时间轴'] }, targets: { vue: { component: 'a-segmented', importName: 'Segmented' } } },
          children: [
            { id: 'item1', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 28, padding: [0, 12], cornerRadius: 4, fill: '$surface', effect: { type: 'shadow', offset: { x: 0, y: 1 }, blur: 2, color: '#00000014' }, children: [{ id: 't1', type: 'text', content: '列表视图', fontSize: 13, fontWeight: '500', fill: '$text' }] },
            { id: 'item2', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 28, padding: [0, 12], cornerRadius: 4, children: [{ id: 't2', type: 'text', content: '看板视图', fontSize: 13, fill: '$text-2' }] },
            { id: 'item3', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 28, padding: [0, 12], cornerRadius: 4, children: [{ id: 't3', type: 'text', content: '时间轴', fontSize: 13, fill: '$text-2' }] },
          ],
        }),
      ], 24),
      section('form-item', 'Form Field 标准表单项', [
        comp('form-field', '表单项 FormItem', {
          type: 'frame', layout: 'vertical', gap: 6, width: 320,
          children: [
            { id: 'head', type: 'frame', layout: 'horizontal', gap: 4, alignItems: 'center', children: [{ id: 'req', type: 'text', content: '*', fontSize: 14, fill: '$error' }, { id: 'label', type: 'text', content: '应用名称', fontSize: 14, fill: '$text' }] },
            { id: 'ctrl', type: 'frame', layout: 'horizontal', alignItems: 'center', width: 'fill_container', height: 32, padding: [0, 11], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1, children: [{ id: 'val', type: 'text', content: '请输入应用名称', fontSize: 14, fill: '$text-3' }] },
            { id: 'help', type: 'text', content: '支持中文、字母和数字，不超过 32 字', fontSize: 12, fill: '$text-3' },
          ],
        }),
      ]),
    ],
  };

  const displayBoard: Node = {
    id: 'antd-display',
    type: 'frame',
    name: '02 数据展示与导航',
    width: 1440,
    height: 1060,
    layout: 'vertical',
    gap: 28,
    padding: 48,
    fill: '$surface',
    children: [
      boardHeader('ad', 'ANT DESIGN 5 · 数据展示与导航', '标签、导航、卡片与表格行', '高频中后台展示组件：Tag、Badge、Tabs、Breadcrumb、Pagination、Card 与 Table。'),
      section('tags', 'Tag / Badge 状态标签与头像', [
        comp('tag-blue', '蓝色标签 Tag Blue', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 8], cornerRadius: 4, fill: '$brand-bg', stroke: '$brand-border', strokeWidth: 1,
          code: { component: 'Tag', props: { color: 'blue' }, propSchema: { color: { type: 'enum', label: '颜色', options: ['blue', 'green', 'orange', 'red', 'default'] }, bordered: { type: 'boolean', label: '边框' } }, slots: { children: { node: 'tag-blue-label' } }, targets: { vue: { component: 'a-tag', importName: 'Tag' } } },
          children: [{ id: 'label', type: 'text', content: '进行中', fontSize: 12, fill: '$brand' }],
        }),
        comp('tag-green', '成功标签 Tag Green', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 8], cornerRadius: 4, fill: '$success-bg', stroke: '$success-border', strokeWidth: 1,
          code: { component: 'Tag', props: { color: 'green' }, slots: { children: { node: 'tag-green-label' } }, targets: { vue: { component: 'a-tag', importName: 'Tag' } } },
          children: [{ id: 'label', type: 'text', content: '已通过', fontSize: 12, fill: '$success' }],
        }),
        comp('tag-orange', '警告标签 Tag Orange', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 8], cornerRadius: 4, fill: '$warning-bg', stroke: '$warning-border', strokeWidth: 1,
          code: { component: 'Tag', props: { color: 'orange' }, slots: { children: { node: 'tag-orange-label' } }, targets: { vue: { component: 'a-tag', importName: 'Tag' } } },
          children: [{ id: 'label', type: 'text', content: '待审批', fontSize: 12, fill: '$warning' }],
        }),
        comp('tag-red', '错误标签 Tag Red', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 8], cornerRadius: 4, fill: '$error-bg', stroke: '$error-border', strokeWidth: 1,
          code: { component: 'Tag', props: { color: 'red' }, slots: { children: { node: 'tag-red-label' } }, targets: { vue: { component: 'a-tag', importName: 'Tag' } } },
          children: [{ id: 'label', type: 'text', content: '已驳回', fontSize: 12, fill: '$error' }],
        }),
        comp('tag-default', '中性标签 Tag Default', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 8], cornerRadius: 4, fill: '$fill', stroke: '$border', strokeWidth: 1,
          code: { component: 'Tag', props: {}, slots: { children: { node: 'tag-default-label' } }, targets: { vue: { component: 'a-tag', importName: 'Tag' } } },
          children: [{ id: 'label', type: 'text', content: '草稿', fontSize: 12, fill: '$text-2' }],
        }),
        comp('badge-status', '状态点 Badge', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 6,
          code: { component: 'Badge', props: { status: 'success', text: '运行中' }, propSchema: { status: { type: 'enum', label: '状态', options: ['success', 'processing', 'warning', 'error', 'default'] }, text: { type: 'string', label: '文案' } }, slots: { text: { node: 'badge-status-label' } }, targets: { vue: { component: 'a-badge', importName: 'Badge' } } },
          children: [
            { id: 'dot', type: 'ellipse', width: 6, height: 6, fill: '$success' },
            { id: 'label', type: 'text', content: '运行中', fontSize: 13, fill: '$text' },
          ],
        }),
        comp('avatar', '头像 Avatar', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, cornerRadius: 16, fill: '$brand-bg',
          code: { component: 'Avatar', props: { size: 32 }, slots: { children: { node: 'avatar-initial' } }, targets: { vue: { component: 'a-avatar', importName: 'Avatar' } } },
          children: [{ id: 'initial', type: 'text', content: 'A', fontSize: 14, fontWeight: '600', fill: '$brand' }],
        }),
      ], 14),
      section('nav', 'Breadcrumb / Tabs / Pagination', [
        comp('breadcrumb', '面包屑 Breadcrumb', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 8,
          children: [
            { id: 'l1', type: 'text', content: '首页', fontSize: 14, fill: '$text-2' },
            { id: 's1', type: 'text', content: '/', fontSize: 14, fill: '$text-3' },
            { id: 'l2', type: 'text', content: '采购管理', fontSize: 14, fill: '$text-2' },
            { id: 's2', type: 'text', content: '/', fontSize: 14, fill: '$text-3' },
            { id: 'l3', type: 'text', content: '订单详情', fontSize: 14, fill: '$text' },
          ],
        }),
        comp('tabs', '页签 Tabs', {
          type: 'frame', layout: 'horizontal', gap: 28, stroke: '$split', strokeWidth: { bottom: 1 },
          children: [
            { id: 't1', type: 'frame', padding: [10, 0], stroke: '$brand', strokeWidth: { bottom: 2 }, children: [{ id: 'l1', type: 'text', content: '基本信息', fontSize: 14, fontWeight: '500', fill: '$brand' }] },
            { id: 't2', type: 'frame', padding: [10, 0], children: [{ id: 'l2', type: 'text', content: '审批流', fontSize: 14, fill: '$text-2' }] },
            { id: 't3', type: 'frame', padding: [10, 0], children: [{ id: 'l3', type: 'text', content: '操作日志', fontSize: 14, fill: '$text-2' }] },
          ],
        }),
        comp('pagination', '分页 Pagination', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 8,
          children: [
            { id: 'total', type: 'text', content: '共 85 条', fontSize: 13, fill: '$text-2' },
            { id: 'p1', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, cornerRadius: 6, fill: '$surface', stroke: '$brand', strokeWidth: 1, children: [{ id: 'n1', type: 'text', content: '1', fontSize: 13, fontWeight: '600', fill: '$brand' }] },
            { id: 'p2', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1, children: [{ id: 'n2', type: 'text', content: '2', fontSize: 13, fill: '$text' }] },
            { id: 'p3', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1, children: [{ id: 'n3', type: 'text', content: '3', fontSize: 13, fill: '$text' }] },
          ],
        }),
      ], 32),
      section('cards', 'Card / Statistic 卡片', [
        comp('card', '标准卡片 Card', {
          type: 'frame', layout: 'vertical', width: 360, cornerRadius: 8, fill: '$surface', stroke: '$split', strokeWidth: 1,
          code: { component: 'Card', props: { title: '卡片标题' }, propSchema: { title: { type: 'string', label: '标题' }, size: { type: 'enum', label: '尺寸', options: ['default', 'small'] }, bordered: { type: 'boolean', label: '边框' } }, slots: { title: { node: 'card-title' }, children: { node: 'card-content' } }, targets: { vue: { component: 'a-card', importName: 'Card' } } },
          children: [
            {
              id: 'head', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 'fill_container', padding: [14, 20], stroke: '$split', strokeWidth: { bottom: 1 },
              children: [
                { id: 'title', type: 'text', content: '卡片标题', fontSize: 16, fontWeight: '600', fill: '$text' },
                { id: 'extra', type: 'text', content: '更多', fontSize: 13, fill: '$brand' },
              ],
            },
            {
              id: 'body', type: 'frame', layout: 'vertical', gap: 8, width: 'fill_container', padding: [18, 20],
              children: [
                { id: 'content', type: 'text', content: '卡片正文内容区域，可放置关键指标、说明文案或列表。', fontSize: 14, lineHeight: 1.6, fill: '$text-2', textGrowth: 'fixed-width', width: 'fill_container' },
              ],
            },
          ],
        }),
        comp('stat-card', '指标卡 Statistic', {
          type: 'frame', layout: 'vertical', gap: 8, width: 220, padding: [18, 20], cornerRadius: 8, fill: '$surface', stroke: '$split', strokeWidth: 1,
          code: { component: 'Statistic', props: { title: '本月已验收金额', value: '¥ 1,284,500' }, propSchema: { title: { type: 'string', label: '标题' }, value: { type: 'string', label: '数值' } }, slots: { title: { node: 'stat-card-label' }, value: { node: 'stat-card-value' } }, targets: { vue: { component: 'a-statistic', importName: 'Statistic' } } },
          children: [
            { id: 'label', type: 'text', content: '本月已验收金额', fontSize: 13, fill: '$text-2' },
            { id: 'value', type: 'text', content: '¥ 1,284,500', fontSize: 26, fontWeight: '600', fill: '$text' },
            { id: 'delta', type: 'text', content: '较上月 +12.4%', fontSize: 12, fill: '$success' },
          ],
        }),
      ], 24),
      section('table', 'Table 表头与行模板', [
        comp('table-block', '数据表格模板 Table', {
          type: 'frame', layout: 'vertical', width: 820, cornerRadius: 8, clip: true, stroke: '$split', strokeWidth: 1, fill: '$surface',
          children: [
            {
              id: 'thead', type: 'frame', layout: 'horizontal', alignItems: 'center', width: 'fill_container', height: 44, padding: [0, 16], fill: '$canvas', stroke: '$split', strokeWidth: { bottom: 1 },
              children: [
                { id: 'h1', type: 'text', content: '单据编号', width: 180, fontSize: 13, fontWeight: '600', fill: '$text' },
                { id: 'h2', type: 'text', content: '项目名称', width: 240, fontSize: 13, fontWeight: '600', fill: '$text' },
                { id: 'h3', type: 'text', content: '状态', width: 140, fontSize: 13, fontWeight: '600', fill: '$text' },
                { id: 'h4', type: 'text', content: '金额', width: 120, fontSize: 13, fontWeight: '600', fill: '$text' },
                { id: 'h5', type: 'text', content: '操作', width: 'fill_container', fontSize: 13, fontWeight: '600', fill: '$text' },
              ],
            },
            {
              id: 'row1', type: 'frame', layout: 'horizontal', alignItems: 'center', width: 'fill_container', height: 50, padding: [0, 16], stroke: '$split', strokeWidth: { bottom: 1 },
              children: [
                { id: 'c1', type: 'text', content: 'PO-20261201', width: 180, fontSize: 13, fill: '$brand' },
                { id: 'c2', type: 'text', content: '年度云服务器续费采购', width: 240, fontSize: 13, fill: '$text' },
                { id: 'c3', type: 'frame', layout: 'horizontal', width: 140, children: [{ id: 'tag', type: 'frame', padding: [2, 8], cornerRadius: 4, fill: '$success-bg', stroke: '$success-border', strokeWidth: 1, children: [{ id: 't', type: 'text', content: '已生效', fontSize: 12, fill: '$success' }] }] },
                { id: 'c4', type: 'text', content: '¥ 128,000', width: 120, fontSize: 13, fill: '$text' },
                { id: 'c5', type: 'text', content: '查看详情', width: 'fill_container', fontSize: 13, fill: '$brand' },
              ],
            },
          ],
        }),
      ]),
    ],
  };

  const feedbackBoard: Node = {
    id: 'antd-feedback',
    type: 'frame',
    name: '03 反馈与浮层',
    width: 1440,
    height: 920,
    layout: 'vertical',
    gap: 28,
    padding: 48,
    fill: '$surface',
    children: [
      boardHeader('af', 'ANT DESIGN 5 · 反馈', 'Alert 提示、Modal 弹窗与 Empty 空状态', '标准反馈与弹窗容器，支持覆盖标题、提示内容与按钮文案。'),
      section('alerts', 'Alert 警告提示', [
        comp('alert-info', '信息提示 Alert Info', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 10, width: 310, padding: [10, 14], cornerRadius: 8, fill: '$brand-bg', stroke: '$brand-border', strokeWidth: 1,
          code: { component: 'Alert', props: { type: 'info', showIcon: true }, propSchema: { type: { type: 'enum', label: '类型', options: ['info', 'success', 'warning', 'error'] }, showIcon: { type: 'boolean', label: '显示图标' }, message: { type: 'string', label: '提示文案' } }, slots: { message: { node: 'alert-info-msg' } }, targets: { vue: { component: 'a-alert', importName: 'Alert' } } },
          children: [
            { id: 'ic', type: 'svg', width: 16, height: 16, fill: '$brand', content: SVG_INFO },
            { id: 'msg', type: 'text', content: '提示：修改将在保存后立即生效。', fontSize: 13, fill: '$text' },
          ],
        }),
        comp('alert-success', '成功提示 Alert Success', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 10, width: 310, padding: [10, 14], cornerRadius: 8, fill: '$success-bg', stroke: '$success-border', strokeWidth: 1,
          code: { component: 'Alert', props: { type: 'success', showIcon: true }, slots: { message: { node: 'alert-success-msg' } }, targets: { vue: { component: 'a-alert', importName: 'Alert' } } },
          children: [
            { id: 'ic', type: 'svg', width: 16, height: 16, fill: '$success', content: SVG_CHECK },
            { id: 'msg', type: 'text', content: '提交成功，已进入审批流程。', fontSize: 13, fill: '$text' },
          ],
        }),
        comp('alert-warning', '警告提示 Alert Warning', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 10, width: 310, padding: [10, 14], cornerRadius: 8, fill: '$warning-bg', stroke: '$warning-border', strokeWidth: 1,
          code: { component: 'Alert', props: { type: 'warning', showIcon: true }, slots: { message: { node: 'alert-warning-msg' } }, targets: { vue: { component: 'a-alert', importName: 'Alert' } } },
          children: [
            { id: 'ic', type: 'svg', width: 16, height: 16, fill: '$warning', content: SVG_INFO },
            { id: 'msg', type: 'text', content: '注意：当前存在未保存的草稿变更。', fontSize: 13, fill: '$text' },
          ],
        }),
        comp('alert-error', '错误提示 Alert Error', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 10, width: 310, padding: [10, 14], cornerRadius: 8, fill: '$error-bg', stroke: '$error-border', strokeWidth: 1,
          code: { component: 'Alert', props: { type: 'error', showIcon: true }, slots: { message: { node: 'alert-error-msg' } }, targets: { vue: { component: 'a-alert', importName: 'Alert' } } },
          children: [
            { id: 'ic', type: 'svg', width: 16, height: 16, fill: '$error', content: SVG_CLOSE },
            { id: 'msg', type: 'text', content: '校验失败：请检查必填字段。', fontSize: 13, fill: '$text' },
          ],
        }),
      ], 16),
      section('overlays', 'Modal 对话框与 Empty 空状态', [
        comp('modal', '对话框 Modal', {
          type: 'frame', layout: 'vertical', width: 480, cornerRadius: 10, fill: '$surface', stroke: '$split', strokeWidth: 1,
          effect: { type: 'shadow', offset: { x: 0, y: 12 }, blur: 32, color: '#0000001f' },
          code: { component: 'Modal', props: { open: true, title: '确认提交审批' }, slots: { title: { node: 'modal-title' }, children: { node: 'modal-desc' } }, targets: { vue: { component: 'a-modal', importName: 'Modal' } } },
          children: [
            {
              id: 'head', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 'fill_container', padding: [16, 24],
              children: [
                { id: 'title', type: 'text', content: '确认提交审批', fontSize: 16, fontWeight: '600', fill: '$text' },
                { id: 'close', type: 'svg', width: 16, height: 16, fill: '$text-3', content: SVG_CLOSE },
              ],
            },
            {
              id: 'body', type: 'frame', layout: 'vertical', width: 'fill_container', padding: [4, 24, 20, 24],
              children: [{ id: 'desc', type: 'text', content: '提交后将通知相关负责人审批，审批期间单据内容将锁定不可修改。', fontSize: 14, lineHeight: 1.6, fill: '$text-2', textGrowth: 'fixed-width', width: 'fill_container' }],
            },
            {
              id: 'foot', type: 'frame', layout: 'horizontal', justifyContent: 'end', gap: 8, width: 'fill_container', padding: [12, 24, 18, 24],
              children: [
                { id: 'cancel', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 32, padding: [0, 15], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1, children: [{ id: 't', type: 'text', content: '取消', fontSize: 14, fill: '$text' }] },
                { id: 'ok', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 32, padding: [0, 15], cornerRadius: 6, fill: '$brand', children: [{ id: 't', type: 'text', content: '确认提交', fontSize: 14, fontWeight: '500', fill: '#ffffff' }] },
              ],
            },
          ],
        }),
        comp('empty', '空状态 Empty', {
          type: 'frame', layout: 'vertical', alignItems: 'center', justifyContent: 'center', gap: 10, width: 320, height: 196, cornerRadius: 8, fill: '$canvas', stroke: '$split', strokeWidth: 1,
          code: { component: 'Empty', props: { description: '暂无数据' }, slots: { description: { node: 'empty-title' } }, targets: { vue: { component: 'a-empty', importName: 'Empty' } } },
          children: [
            { id: 'circle', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', width: 44, height: 44, cornerRadius: 22, fill: '$fill', children: [{ id: 'ic', type: 'svg', width: 20, height: 20, fill: '$text-3', content: SVG_INFO }] },
            { id: 'title', type: 'text', content: '暂无数据', fontSize: 14, fontWeight: '500', fill: '$text-2' },
            { id: 'sub', type: 'text', content: '点击右上角按钮创建第一条记录', fontSize: 12, fill: '$text-3' },
          ],
        }),
      ], 28),
    ],
  };

  return {
    id: 'antd',
    name: 'Ant Design 5',
    tagline: '企业级中后台经典设计体系：按钮、表单、标签、表格、卡片、弹窗与明暗双主题 Token',
    category: '企业中后台',
    swatches: ['#1677ff', '#52c41a', '#faad14', '#ff4d4f', '#141414'],
    themes: ['light', 'dark'],
    codeConfig: {
      defaultTarget: 'react',
      targets: {
        react: { package: 'antd', framework: 'react', docsUrl: 'https://ant.design/components' },
        vue: { package: 'ant-design-vue', framework: 'vue', docsUrl: 'https://antdv.com/components' },
      },
    },
    design: {
      themes: { mode: ['light', 'dark'] },
      vars,
      pages: [{ name: '00 Ant Design 5', boards: ['antd-inputs', 'antd-display', 'antd-feedback'] }],
    },
    boards: { 'antd-inputs': inputsBoard, 'antd-display': displayBoard, 'antd-feedback': feedbackBoard },
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// 2. shadcn/ui（现代 SaaS / AI 产品极简中性风）
// ═══════════════════════════════════════════════════════════════════════════════
function buildShadcn(): Omit<LibraryPresetData, 'boardCount' | 'componentCount'> {
  const vars: Design['vars'] = {
    brand: tv('#18181b', '#fafafa'),
    'brand-fg': tv('#fafafa', '#18181b'),
    secondary: tv('#f4f4f5', '#27272a'),
    destructive: tv('#ef4444', '#dc2626'),
    canvas: tv('#fafafa', '#09090b'),
    surface: tv('#ffffff', '#09090b'),
    text: tv('#09090b', '#fafafa'),
    'text-2': tv('#71717a', '#a1a1aa'),
    border: tv('#e4e4e7', '#27272a'),
    split: tv('#e4e4e7', '#27272a'),
  };

  const controlsBoard: Node = {
    id: 'shadcn-controls',
    type: 'frame',
    name: '01 交互控件',
    width: 1440,
    height: 920,
    layout: 'vertical',
    gap: 28,
    padding: 48,
    fill: '$surface',
    children: [
      boardHeader('sc', 'SHADCN / UI · ZINC NEUTRAL', 'Button、Input、Tabs 与开关控件', '高克制中性灰设计体系，支持 Light / Dark 双主题切换，适合现代 SaaS 与 AI 应用。'),
      section('s-btns', 'Button 变体', [
        comp('btn-primary', 'Primary Button', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 36, padding: [0, 16], cornerRadius: 6, fill: '$brand',
          code: { component: 'Button', props: { variant: 'default' }, propSchema: { variant: { type: 'enum', label: '变体', options: ['default', 'secondary', 'outline', 'ghost', 'destructive'] }, size: { type: 'enum', label: '尺寸', options: ['sm', 'default', 'lg'] }, disabled: { type: 'boolean', label: '禁用' } }, slots: { children: { node: 'btn-primary-label' } } },
          children: [{ id: 'label', type: 'text', content: 'Continue', fontSize: 14, fontWeight: '500', fill: '$brand-fg' }],
        }),
        comp('btn-secondary', 'Secondary Button', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 36, padding: [0, 16], cornerRadius: 6, fill: '$secondary',
          code: { component: 'Button', props: { variant: 'secondary' }, slots: { children: { node: 'btn-secondary-label' } } },
          children: [{ id: 'label', type: 'text', content: 'Secondary', fontSize: 14, fontWeight: '500', fill: '$text' }],
        }),
        comp('btn-outline', 'Outline Button', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 36, padding: [0, 16], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'Button', props: { variant: 'outline' }, slots: { children: { node: 'btn-outline-label' } } },
          children: [{ id: 'label', type: 'text', content: 'Outline', fontSize: 14, fontWeight: '500', fill: '$text' }],
        }),
        comp('btn-ghost', 'Ghost Button', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 36, padding: [0, 14], cornerRadius: 6,
          code: { component: 'Button', props: { variant: 'ghost' }, slots: { children: { node: 'btn-ghost-label' } } },
          children: [{ id: 'label', type: 'text', content: 'Ghost', fontSize: 14, fontWeight: '500', fill: '$text' }],
        }),
        comp('btn-destructive', 'Destructive Button', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 36, padding: [0, 16], cornerRadius: 6, fill: '$destructive',
          code: { component: 'Button', props: { variant: 'destructive' }, slots: { children: { node: 'btn-destructive-label' } } },
          children: [{ id: 'label', type: 'text', content: 'Delete', fontSize: 14, fontWeight: '500', fill: '#ffffff' }],
        }),
      ]),
      section('s-inputs', 'Input / Command / Select / Switch', [
        comp('input', 'Input', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', width: 260, height: 36, padding: [0, 12], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1,
          children: [{ id: 'placeholder', type: 'text', content: 'Email address', fontSize: 14, fill: '$text-2' }],
        }),
        comp('command-input', 'Command Bar ⌘K', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 280, height: 36, padding: [0, 12], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1,
          children: [
            { id: 'left', type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 8, children: [{ id: 'ic', type: 'svg', width: 14, height: 14, fill: '$text-2', content: SVG_SEARCH }, { id: 'ph', type: 'text', content: 'Search commands…', fontSize: 13, fill: '$text-2' }] },
            { id: 'kbd', type: 'frame', padding: [2, 6], cornerRadius: 4, fill: '$secondary', children: [{ id: 'k', type: 'text', content: '⌘K', fontSize: 11, fontFamily: 'JetBrains Mono', fill: '$text-2' }] },
          ],
        }),
        comp('switch-on', 'Switch', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'end', width: 40, height: 22, padding: 2, cornerRadius: 11, fill: '$brand',
          children: [{ id: 'knob', type: 'ellipse', width: 18, height: 18, fill: '$brand-fg' }],
        }),
        comp('tabs', 'Tabs', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 2, padding: 3, cornerRadius: 8, fill: '$secondary',
          children: [
            { id: 't1', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 28, padding: [0, 12], cornerRadius: 6, fill: '$surface', effect: { type: 'shadow', offset: { x: 0, y: 1 }, blur: 2, color: '#00000014' }, children: [{ id: 'l1', type: 'text', content: 'Overview', fontSize: 13, fontWeight: '500', fill: '$text' }] },
            { id: 't2', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 28, padding: [0, 12], cornerRadius: 6, children: [{ id: 'l2', type: 'text', content: 'Analytics', fontSize: 13, fontWeight: '500', fill: '$text-2' }] },
            { id: 't3', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 28, padding: [0, 12], cornerRadius: 6, children: [{ id: 'l3', type: 'text', content: 'Settings', fontSize: 13, fontWeight: '500', fill: '$text-2' }] },
          ],
        }),
      ]),
      section('s-badges', 'Badge / Avatar', [
        comp('badge', 'Badge Default', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 10], cornerRadius: 11, fill: '$brand',
          children: [{ id: 'label', type: 'text', content: 'New', fontSize: 12, fontWeight: '600', fill: '$brand-fg' }],
        }),
        comp('badge-secondary', 'Badge Secondary', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 10], cornerRadius: 11, fill: '$secondary',
          children: [{ id: 'label', type: 'text', content: 'Beta', fontSize: 12, fontWeight: '500', fill: '$text' }],
        }),
        comp('badge-outline', 'Badge Outline', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 10], cornerRadius: 11, fill: '$surface', stroke: '$border', strokeWidth: 1,
          children: [{ id: 'label', type: 'text', content: 'v2.4', fontSize: 12, fontWeight: '500', fill: '$text' }],
        }),
        comp('badge-destructive', 'Badge Destructive', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 22, padding: [0, 10], cornerRadius: 11, fill: '$destructive',
          children: [{ id: 'label', type: 'text', content: 'Deprecated', fontSize: 12, fontWeight: '600', fill: '#ffffff' }],
        }),
        comp('avatar', 'Avatar', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, cornerRadius: 18, fill: '$secondary', stroke: '$border', strokeWidth: 1,
          children: [{ id: 'label', type: 'text', content: 'CN', fontSize: 13, fontWeight: '600', fill: '$text' }],
        }),
      ], 14),
    ],
  };

  const surfacesBoard: Node = {
    id: 'shadcn-surfaces',
    type: 'frame',
    name: '02 卡片与对话框',
    width: 1440,
    height: 900,
    layout: 'vertical',
    gap: 28,
    padding: 48,
    fill: '$surface',
    children: [
      boardHeader('ss', 'SHADCN / UI · SURFACES', 'Card、Alert 与 Dialog', '现代极简容器与交互浮层，默认 1px 细腻边框与柔和阴影。'),
      section('s-surfaces', 'Card / Dialog / Alert', [
        comp('card', 'Card 卡片', {
          type: 'frame', layout: 'vertical', gap: 16, width: 360, padding: 24, cornerRadius: 12, fill: '$surface', stroke: '$border', strokeWidth: 1,
          effect: { type: 'shadow', offset: { x: 0, y: 1 }, blur: 3, color: '#00000010' },
          children: [
            {
              id: 'head', type: 'frame', layout: 'vertical', gap: 4, width: 'fill_container',
              children: [
                { id: 'title', type: 'text', content: 'Create project', fontSize: 18, fontWeight: '600', fill: '$text' },
                { id: 'desc', type: 'text', content: 'Deploy your new project in one-click.', fontSize: 13, fill: '$text-2' },
              ],
            },
            { id: 'field', type: 'frame', layout: 'horizontal', alignItems: 'center', width: 'fill_container', height: 36, padding: [0, 12], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1, children: [{ id: 'ph', type: 'text', content: 'Name of your project', fontSize: 13, fill: '$text-2' }] },
            {
              id: 'foot', type: 'frame', layout: 'horizontal', justifyContent: 'space_between', width: 'fill_container',
              children: [
                { id: 'c', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 34, padding: [0, 14], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1, children: [{ id: 't', type: 'text', content: 'Cancel', fontSize: 13, fontWeight: '500', fill: '$text' }] },
                { id: 'ok', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 34, padding: [0, 14], cornerRadius: 6, fill: '$brand', children: [{ id: 't', type: 'text', content: 'Deploy', fontSize: 13, fontWeight: '500', fill: '$brand-fg' }] },
              ],
            },
          ],
        }),
        comp('dialog', 'Dialog 模态框', {
          type: 'frame', layout: 'vertical', gap: 16, width: 420, padding: 24, cornerRadius: 12, fill: '$surface', stroke: '$border', strokeWidth: 1,
          effect: { type: 'shadow', offset: { x: 0, y: 16 }, blur: 36, color: '#00000024' },
          children: [
            {
              id: 'head', type: 'frame', layout: 'vertical', gap: 6, width: 'fill_container',
              children: [
                { id: 'title', type: 'text', content: 'Are you absolutely sure?', fontSize: 17, fontWeight: '600', fill: '$text' },
                { id: 'desc', type: 'text', content: 'This action cannot be undone. This will permanently delete your account data.', fontSize: 13, lineHeight: 1.55, fill: '$text-2', textGrowth: 'fixed-width', width: 'fill_container' },
              ],
            },
            {
              id: 'foot', type: 'frame', layout: 'horizontal', justifyContent: 'end', gap: 8, width: 'fill_container',
              children: [
                { id: 'cancel', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 34, padding: [0, 14], cornerRadius: 6, fill: '$surface', stroke: '$border', strokeWidth: 1, children: [{ id: 't', type: 'text', content: 'Cancel', fontSize: 13, fontWeight: '500', fill: '$text' }] },
                { id: 'ok', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 34, padding: [0, 14], cornerRadius: 6, fill: '$destructive', children: [{ id: 't', type: 'text', content: 'Delete', fontSize: 13, fontWeight: '500', fill: '#ffffff' }] },
              ],
            },
          ],
        }),
        comp('alert', 'Alert 提示框', {
          type: 'frame', layout: 'horizontal', alignItems: 'start', gap: 12, width: 360, padding: 16, cornerRadius: 8, fill: '$surface', stroke: '$border', strokeWidth: 1,
          children: [
            { id: 'ic', type: 'svg', width: 16, height: 16, fill: '$text', content: SVG_INFO },
            {
              id: 'body', type: 'frame', layout: 'vertical', gap: 4, width: 'fill_container',
              children: [
                { id: 'title', type: 'text', content: 'Heads up!', fontSize: 14, fontWeight: '600', fill: '$text' },
                { id: 'desc', type: 'text', content: 'You can add components to your app using the CLI.', fontSize: 13, fill: '$text-2', textGrowth: 'fixed-width', width: 'fill_container' },
              ],
            },
          ],
        }),
      ], 24),
    ],
  };

  return {
    id: 'shadcn',
    name: 'shadcn/ui',
    tagline: '极简现代 Zinc 中性风：Button、Command ⌘K、Card、Dialog、Badge 与明暗双主题',
    category: '现代 SaaS / AI',
    swatches: ['#18181b', '#71717a', '#f4f4f5', '#ef4444', '#ffffff'],
    themes: ['light', 'dark'],
    codeConfig: {
      defaultTarget: 'react',
      targets: {
        react: { package: '@/components/ui', framework: 'react', docsUrl: 'https://ui.shadcn.com/docs/components' },
        vue: { package: '@/components/ui', framework: 'vue', docsUrl: 'https://www.shadcn-vue.com/docs/components' },
      },
    },
    design: {
      themes: { mode: ['light', 'dark'] },
      vars,
      pages: [{ name: '00 shadcn/ui', boards: ['shadcn-controls', 'shadcn-surfaces'] }],
    },
    boards: { 'shadcn-controls': controlsBoard, 'shadcn-surfaces': surfacesBoard },
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Element Plus（Vue 3 主流企业级组件库）
// ═══════════════════════════════════════════════════════════════════════════════
function buildElementPlus(): Omit<LibraryPresetData, 'boardCount' | 'componentCount'> {
  const vars: Design['vars'] = {
    brand: tv('#409eff', '#409eff'),
    'brand-bg': tv('#ecf5ff', '#18222c'),
    'brand-border': tv('#a0cfff', '#2a598a'),
    success: tv('#67c23a', '#67c23a'),
    'success-bg': tv('#f0f9eb', '#1c2518'),
    'success-border': tv('#b3e19d', '#3e6b27'),
    warning: tv('#e6a23c', '#e6a23c'),
    'warning-bg': tv('#fdf6ec', '#292218'),
    'warning-border': tv('#f3d19e', '#7d5b28'),
    danger: tv('#f56c6c', '#f56c6c'),
    'danger-bg': tv('#fef0f0', '#2b1d1d'),
    'danger-border': tv('#fab6b6', '#854040'),
    canvas: tv('#f5f7fa', '#0a0a0a'),
    surface: tv('#ffffff', '#141414'),
    fill: tv('#f0f2f5', '#262727'),
    text: tv('#303133', '#e5eaf3'),
    'text-2': tv('#606266', '#cfd3dc'),
    'text-3': tv('#909399', '#a3a6ad'),
    border: tv('#dcdfe6', '#4c4d4f'),
    split: tv('#ebeef5', '#363637'),
  };

  const EL_BTN_SCHEMA: ComponentCodeSpec['propSchema'] = {
    type: { type: 'enum', label: '类型', options: ['primary', 'success', 'warning', 'danger', 'default'] },
    plain: { type: 'boolean', label: '朴素按钮' },
    round: { type: 'boolean', label: '圆角' },
    size: { type: 'enum', label: '尺寸', options: ['small', 'default', 'large'] },
    disabled: { type: 'boolean', label: '禁用' },
  };

  const controlsBoard: Node = {
    id: 'ep-controls',
    type: 'frame',
    name: '01 基础与表单组件',
    width: 1440,
    height: 980,
    layout: 'vertical',
    gap: 28,
    padding: 48,
    fill: '$surface',
    children: [
      boardHeader('ep', 'ELEMENT PLUS · VUE 3', 'Button、Input、Tag、Alert 与 Card', 'Vue 3 生态主流企业级设计体系，自带 element-plus 代码契约与明暗双主题变量。'),
      section('ep-btns', 'ElButton 按钮', [
        comp('btn-primary', 'Primary 按钮', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 4, fill: '$brand',
          code: { component: 'ElButton', props: { type: 'primary' }, propSchema: EL_BTN_SCHEMA, slots: { children: { node: 'btn-primary-label' } }, targets: { vue: { component: 'el-button', importName: 'ElButton' } } },
          children: [{ id: 'label', type: 'text', content: '主要按钮', fontSize: 14, fontWeight: '500', fill: '#ffffff' }],
        }),
        comp('btn-default', 'Default 按钮', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 4, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'ElButton', props: {}, propSchema: EL_BTN_SCHEMA, slots: { children: { node: 'btn-default-label' } }, targets: { vue: { component: 'el-button', importName: 'ElButton' } } },
          children: [{ id: 'label', type: 'text', content: '默认按钮', fontSize: 14, fill: '$text-2' }],
        }),
        comp('btn-success', 'Success 按钮', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 4, fill: '$success',
          code: { component: 'ElButton', props: { type: 'success' }, propSchema: EL_BTN_SCHEMA, slots: { children: { node: 'btn-success-label' } }, targets: { vue: { component: 'el-button', importName: 'ElButton' } } },
          children: [{ id: 'label', type: 'text', content: '成功按钮', fontSize: 14, fontWeight: '500', fill: '#ffffff' }],
        }),
        comp('btn-plain', 'Plain 朴素按钮', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 4, fill: '$brand-bg', stroke: '$brand-border', strokeWidth: 1,
          code: { component: 'ElButton', props: { type: 'primary', plain: true }, propSchema: EL_BTN_SCHEMA, slots: { children: { node: 'btn-plain-label' } }, targets: { vue: { component: 'el-button', importName: 'ElButton' } } },
          children: [{ id: 'label', type: 'text', content: '朴素按钮', fontSize: 14, fontWeight: '500', fill: '$brand' }],
        }),
        comp('btn-danger', 'Danger 按钮', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 32, padding: [0, 15], cornerRadius: 4, fill: '$danger',
          code: { component: 'ElButton', props: { type: 'danger' }, propSchema: EL_BTN_SCHEMA, slots: { children: { node: 'btn-danger-label' } }, targets: { vue: { component: 'el-button', importName: 'ElButton' } } },
          children: [{ id: 'label', type: 'text', content: '危险按钮', fontSize: 14, fontWeight: '500', fill: '#ffffff' }],
        }),
      ]),
      section('ep-inputs', 'ElInput / ElSelect / ElSwitch', [
        comp('input', 'ElInput 输入框', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', width: 240, height: 32, padding: [0, 11], cornerRadius: 4, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'ElInput', props: { placeholder: '请输入内容' }, propSchema: { placeholder: { type: 'string', label: '占位提示' }, clearable: { type: 'boolean', label: '可清空' }, disabled: { type: 'boolean', label: '禁用' } }, slots: { placeholder: { node: 'input-placeholder' } }, targets: { vue: { component: 'el-input', importName: 'ElInput' } } },
          children: [{ id: 'placeholder', type: 'text', content: '请输入内容', fontSize: 14, fill: '$text-3' }],
        }),
        comp('select', 'ElSelect 下拉框', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 220, height: 32, padding: [0, 11], cornerRadius: 4, fill: '$surface', stroke: '$border', strokeWidth: 1,
          code: { component: 'ElSelect', props: { placeholder: '请选择状态' }, slots: { placeholder: { node: 'select-value' } }, targets: { vue: { component: 'el-select', importName: 'ElSelect' } } },
          children: [
            { id: 'value', type: 'text', content: '请选择状态', fontSize: 14, fill: '$text-3' },
            { id: 'arrow', type: 'svg', width: 14, height: 14, fill: '$text-3', content: SVG_DOWN },
          ],
        }),
        comp('switch-on', 'ElSwitch 开关', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'end', width: 40, height: 20, padding: 2, cornerRadius: 10, fill: '$brand',
          code: { component: 'ElSwitch', props: { modelValue: true }, targets: { vue: { component: 'el-switch', importName: 'ElSwitch' } } },
          children: [{ id: 'knob', type: 'ellipse', width: 16, height: 16, fill: '#ffffff' }],
        }),
      ], 20),
      section('ep-tags', 'ElTag 标签', [
        comp('tag-primary', 'Tag Primary', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 24, padding: [0, 9], cornerRadius: 4, fill: '$brand-bg', stroke: '$brand-border', strokeWidth: 1,
          code: { component: 'ElTag', props: { type: 'primary' }, slots: { children: { node: 'tag-primary-label' } }, targets: { vue: { component: 'el-tag', importName: 'ElTag' } } },
          children: [{ id: 'label', type: 'text', content: '标签一', fontSize: 12, fill: '$brand' }],
        }),
        comp('tag-success', 'Tag Success', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 24, padding: [0, 9], cornerRadius: 4, fill: '$success-bg', stroke: '$success-border', strokeWidth: 1,
          code: { component: 'ElTag', props: { type: 'success' }, slots: { children: { node: 'tag-success-label' } }, targets: { vue: { component: 'el-tag', importName: 'ElTag' } } },
          children: [{ id: 'label', type: 'text', content: '已通过', fontSize: 12, fill: '$success' }],
        }),
        comp('tag-warning', 'Tag Warning', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 24, padding: [0, 9], cornerRadius: 4, fill: '$warning-bg', stroke: '$warning-border', strokeWidth: 1,
          code: { component: 'ElTag', props: { type: 'warning' }, slots: { children: { node: 'tag-warning-label' } }, targets: { vue: { component: 'el-tag', importName: 'ElTag' } } },
          children: [{ id: 'label', type: 'text', content: '待确认', fontSize: 12, fill: '$warning' }],
        }),
        comp('tag-danger', 'Tag Danger', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', height: 24, padding: [0, 9], cornerRadius: 4, fill: '$danger-bg', stroke: '$danger-border', strokeWidth: 1,
          code: { component: 'ElTag', props: { type: 'danger' }, slots: { children: { node: 'tag-danger-label' } }, targets: { vue: { component: 'el-tag', importName: 'ElTag' } } },
          children: [{ id: 'label', type: 'text', content: '异常', fontSize: 12, fill: '$danger' }],
        }),
      ], 14),
      section('ep-cards', 'ElCard / ElAlert 展示与反馈', [
        comp('card', 'ElCard 卡片', {
          type: 'frame', layout: 'vertical', width: 380, cornerRadius: 4, fill: '$surface', stroke: '$split', strokeWidth: 1,
          effect: { type: 'shadow', offset: { x: 0, y: 2 }, blur: 12, color: '#00000014' },
          code: { component: 'ElCard', props: { shadow: 'hover' }, slots: { header: { node: 'card-title' }, children: { node: 'card-body' } }, targets: { vue: { component: 'el-card', importName: 'ElCard' } } },
          children: [
            { id: 'head', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 'fill_container', padding: [14, 20], stroke: '$split', strokeWidth: { bottom: 1 }, children: [{ id: 'title', type: 'text', content: '卡片名称', fontSize: 15, fontWeight: '600', fill: '$text' }, { id: 'act', type: 'text', content: '操作按钮', fontSize: 13, fill: '$brand' }] },
            { id: 'wrap', type: 'frame', layout: 'vertical', width: 'fill_container', padding: [18, 20], children: [{ id: 'body', type: 'text', content: 'Element Plus 标准卡片内容区域，支持头部操作与柔和投影。', fontSize: 14, lineHeight: 1.6, fill: '$text-2', textGrowth: 'fixed-width', width: 'fill_container' }] },
          ],
        }),
        comp('alert-info', 'ElAlert 提示条', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 10, width: 360, padding: [10, 16], cornerRadius: 4, fill: '$brand-bg',
          code: { component: 'ElAlert', props: { type: 'info', showIcon: true }, slots: { title: { node: 'alert-info-msg' } }, targets: { vue: { component: 'el-alert', importName: 'ElAlert' } } },
          children: [
            { id: 'ic', type: 'svg', width: 16, height: 16, fill: '$brand', content: SVG_INFO },
            { id: 'msg', type: 'text', content: '消息提示的文案内容', fontSize: 13, fill: '$brand' },
          ],
        }),
      ], 24),
    ],
  };

  return {
    id: 'element-plus',
    name: 'Element Plus',
    tagline: 'Vue 3 生态主流企业级组件库：ElButton、ElInput、ElTag、ElCard、ElAlert 与双主题',
    category: 'Vue 3 中后台',
    swatches: ['#409eff', '#67c23a', '#e6a23c', '#f56c6c', '#303133'],
    themes: ['light', 'dark'],
    codeConfig: {
      defaultTarget: 'vue',
      targets: {
        vue: { package: 'element-plus', framework: 'vue', docsUrl: 'https://element-plus.org/zh-CN/component/overview.html' },
      },
    },
    design: {
      themes: { mode: ['light', 'dark'] },
      vars,
      pages: [{ name: '00 Element Plus', boards: ['ep-controls'] }],
    },
    boards: { 'ep-controls': controlsBoard },
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Apple HIG（macOS / iOS 原生设计规范）
// ═══════════════════════════════════════════════════════════════════════════════
function buildApple(): Omit<LibraryPresetData, 'boardCount' | 'componentCount'> {
  const vars: Design['vars'] = {
    brand: tv('#007aff', '#0a84ff'),
    'brand-tint': tv('#007aff1f', '#0a84ff29'),
    green: tv('#34c759', '#30d158'),
    red: tv('#ff3b30', '#ff453a'),
    canvas: tv('#f2f2f7', '#000000'),
    surface: tv('#ffffff', '#1c1c1e'),
    fill: tv('#e5e5ea', '#2c2c2e'),
    text: tv('#000000', '#ffffff'),
    'text-2': tv('#6c6c70', '#98989d'),
    split: tv('#d1d1d6', '#38383a'),
  };

  const kitBoard: Node = {
    id: 'apple-kit',
    type: 'frame',
    name: '01 原生核心组件',
    width: 1440,
    height: 940,
    layout: 'vertical',
    gap: 28,
    padding: 48,
    fill: '$canvas',
    children: [
      boardHeader('ap', 'APPLE HIG · MACOS / IOS', '原生按钮、分段栏、设置列表与卡片', '贴近 Apple Human Interface Guidelines 的原生系统质感与明暗双主题变量。'),
      section('a-btns', '按钮与切换控件', [
        comp('btn-filled', 'Filled Button', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 34, padding: [0, 16], cornerRadius: 8, fill: '$brand',
          children: [{ id: 'label', type: 'text', content: '继续', fontSize: 14, fontWeight: '600', fill: '#ffffff' }],
        }),
        comp('btn-tinted', 'Tinted Button', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 34, padding: [0, 16], cornerRadius: 8, fill: '$brand-tint',
          children: [{ id: 'label', type: 'text', content: '编辑', fontSize: 14, fontWeight: '600', fill: '$brand' }],
        }),
        comp('btn-gray', 'Gray Button', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'center', height: 34, padding: [0, 16], cornerRadius: 8, fill: '$fill',
          children: [{ id: 'label', type: 'text', content: '取消', fontSize: 14, fontWeight: '500', fill: '$text' }],
        }),
        comp('toggle-on', 'Toggle Switch', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'end', width: 46, height: 28, padding: 2, cornerRadius: 14, fill: '$green',
          children: [{ id: 'knob', type: 'ellipse', width: 24, height: 24, fill: '#ffffff' }],
        }),
        comp('segmented', 'Segmented Control', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 2, padding: 2, cornerRadius: 8, fill: '$fill',
          children: [
            { id: 's1', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 26, padding: [0, 14], cornerRadius: 6, fill: '$surface', effect: { type: 'shadow', offset: { x: 0, y: 1 }, blur: 2, color: '#0000001a' }, children: [{ id: 't1', type: 'text', content: '全部', fontSize: 13, fontWeight: '600', fill: '$text' }] },
            { id: 's2', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 26, padding: [0, 14], cornerRadius: 6, children: [{ id: 't2', type: 'text', content: '未读', fontSize: 13, fontWeight: '500', fill: '$text-2' }] },
            { id: 's3', type: 'frame', layout: 'horizontal', alignItems: 'center', height: 26, padding: [0, 14], cornerRadius: 6, children: [{ id: 't3', type: 'text', content: '星标', fontSize: 13, fontWeight: '500', fill: '$text-2' }] },
          ],
        }),
        comp('search-field', 'Search Field', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', gap: 8, width: 240, height: 34, padding: [0, 10], cornerRadius: 10, fill: '$fill',
          children: [
            { id: 'ic', type: 'svg', width: 14, height: 14, fill: '$text-2', content: SVG_SEARCH },
            { id: 'placeholder', type: 'text', content: '搜索', fontSize: 14, fill: '$text-2' },
          ],
        }),
      ], 18),
      section('a-lists', '分组列表、侧栏项与导航栏', [
        comp('list-group', '分组设置卡片 Grouped List', {
          type: 'frame', layout: 'vertical', width: 380, cornerRadius: 12, fill: '$surface', clip: true,
          children: [
            {
              id: 'r1', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 'fill_container', height: 44, padding: [0, 16], stroke: '$split', strokeWidth: { bottom: 1 },
              children: [
                { id: 'l1', type: 'text', content: '通用设置', fontSize: 15, fill: '$text' },
                { id: 'a1', type: 'svg', width: 14, height: 14, fill: '$text-2', content: SVG_RIGHT },
              ],
            },
            {
              id: 'r2', type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 'fill_container', height: 44, padding: [0, 16],
              children: [
                { id: 'l2', type: 'text', content: '外观与深色模式', fontSize: 15, fill: '$text' },
                { id: 'v2', type: 'text', content: '自动', fontSize: 14, fill: '$text-2' },
              ],
            },
          ],
        }),
        comp('sidebar-item', '侧栏选中项 Sidebar Row', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 220, height: 34, padding: [0, 12], cornerRadius: 8, fill: '$brand-tint',
          children: [
            { id: 'label', type: 'text', content: '收件箱', fontSize: 14, fontWeight: '600', fill: '$brand' },
            { id: 'count', type: 'text', content: '12', fontSize: 12, fontWeight: '600', fill: '$brand' },
          ],
        }),
        comp('nav-bar', '顶部导航栏 Nav Bar', {
          type: 'frame', layout: 'horizontal', alignItems: 'center', justifyContent: 'space_between', width: 420, height: 52, padding: [0, 16], cornerRadius: 12, fill: '$surface', stroke: '$split', strokeWidth: 1,
          children: [
            { id: 'back', type: 'text', content: '‹ 返回', fontSize: 15, fill: '$brand' },
            { id: 'title', type: 'text', content: '详细信息', fontSize: 16, fontWeight: '600', fill: '$text' },
            { id: 'action', type: 'text', content: '完成', fontSize: 15, fontWeight: '600', fill: '$brand' },
          ],
        }),
      ], 24),
    ],
  };

  return {
    id: 'apple',
    name: 'Apple HIG',
    tagline: 'macOS / iOS 原生设计规范：Filled/Tinted 按钮、分组列表、导航栏与系统双主题',
    category: '桌面 / 移动端',
    swatches: ['#007aff', '#34c759', '#ff3b30', '#f2f2f7', '#1c1c1e'],
    themes: ['light', 'dark'],
    codeConfig: {
      defaultTarget: 'react',
      targets: {
        react: { package: '@/components/apple-ui', framework: 'react' },
        vue: { package: '@/components/apple-ui-vue', framework: 'vue' },
      },
    },
    design: {
      themes: { mode: ['light', 'dark'] },
      vars,
      pages: [{ name: '00 Apple HIG', boards: ['apple-kit'] }],
    },
    boards: { 'apple-kit': kitBoard },
  };
}

const countReusable = (n: Node): number => (n.reusable ? 1 : 0) + (n.children ?? []).reduce((s, c) => s + countReusable(c), 0);

const BUILDERS: Record<string, () => Omit<LibraryPresetData, 'boardCount' | 'componentCount'>> = {
  antd: buildAntd,
  shadcn: buildShadcn,
  'element-plus': buildElementPlus,
  apple: buildApple,
};

function materialize(id: string): LibraryPresetData | null {
  const fn = BUILDERS[id];
  if (!fn) return null;
  const raw = fn();
  const boardList = Object.values(raw.boards);
  return {
    ...raw,
    boardCount: boardList.length,
    componentCount: boardList.reduce((s, b) => s + countReusable(b), 0),
  };
}

export function listLibraryPresets(): LibraryPresetMeta[] {
  return Object.keys(BUILDERS).map((id) => {
    const p = materialize(id)!;
    const { design: _d, boards: _b, ...meta } = p;
    return meta;
  });
}

export function getLibraryPreset(id: string): LibraryPresetData | null {
  return materialize(id);
}
