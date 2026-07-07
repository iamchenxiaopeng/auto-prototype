import type { StyleProfile } from './types.js'

/**
 * 默认风格配置 ID
 */
export const defaultStyleProfileId = 'element-enterprise-clean'

/**
 * 风格配置列表，包含所有可用的 UI 风格方案
 */
export const styleProfiles: StyleProfile[] = [
  {
    id: 'element-enterprise-clean',
    name: 'Element Enterprise Clean',
    description: '适合后台系统、CRM、审批流、表格和表单密集的企业应用原型。',
    tokens: {
      colors: {
        primary: '#409EFF',
        primaryHover: '#337ECC',
        success: '#67C23A',
        warning: '#E6A23C',
        danger: '#F56C6C',
        pageBg: '#F5F7FA',
        panelBg: '#FFFFFF',
        textPrimary: '#303133',
        textSecondary: '#606266',
        border: '#DCDFE6'
      },
      radius: { control: '4px', card: '8px', modal: '8px' },
      spacing: { pagePadding: '24px', sectionGap: '16px', controlHeight: '32px' },
      shadow: { panel: '0 1px 3px rgba(0,0,0,0.08)', dropdown: '0 8px 24px rgba(0,0,0,0.12)' }
    },
    elementPlus: {
      cssVars: {
        '--el-color-primary': '#409EFF',
        '--el-color-success': '#67C23A',
        '--el-color-warning': '#E6A23C',
        '--el-color-danger': '#F56C6C',
        '--el-border-radius-base': '4px',
        '--el-bg-color-page': '#F5F7FA',
        '--el-text-color-primary': '#303133',
        '--el-border-color': '#DCDFE6'
      },
      componentRules: [
        '按钮使用 Element Plus 语义色，主操作使用 primary。',
        '表单、表格、弹窗和筛选区保持清晰边框与中等信息密度。',
        '卡片圆角统一 8px，控件圆角统一 4px。',
        '禁止营销页式 hero、大面积渐变和装饰性背景图。'
      ]
    },
    tailwind: {
      preferredClasses: ['bg-[#F5F7FA]', 'bg-white', 'text-[#303133]', 'text-[#606266]', 'border-[#DCDFE6]', 'rounded-lg', 'shadow-sm'],
      forbiddenClasses: ['rounded-3xl', 'shadow-2xl', 'backdrop-blur', 'from-purple-', 'to-pink-']
    },
    generationRules: [
      '整体必须是企业后台风格，优先使用表格、筛选栏、表单、弹窗、抽屉等布局。',
      '颜色、圆角、阴影和间距必须来自 StyleProfile token。',
      '组件视觉要接近 Element Plus，不要混入营销站、游戏或作品集风格。'
    ],
    validationRules: ['检查禁用 Tailwind 类', '检查未知颜色 token', '检查圆角是否超过规范']
  },
  {
    id: 'modern-saas-console',
    name: 'Modern SaaS Console',
    description: '适合 AI 工具、项目管理、数据工作台和轻量 SaaS 控制台。',
    tokens: {
      colors: {
        primary: '#0F766E',
        primaryHover: '#115E59',
        success: '#16A34A',
        warning: '#D97706',
        danger: '#DC2626',
        pageBg: '#F8FAFC',
        panelBg: '#FFFFFF',
        textPrimary: '#0F172A',
        textSecondary: '#64748B',
        border: '#E2E8F0'
      },
      radius: { control: '8px', card: '12px', modal: '12px' },
      spacing: { pagePadding: '24px', sectionGap: '20px', controlHeight: '40px' },
      shadow: { panel: '0 10px 30px rgba(15,23,42,0.08)', dropdown: '0 18px 45px rgba(15,23,42,0.16)' }
    },
    elementPlus: {
      cssVars: {
        '--el-color-primary': '#0F766E',
        '--el-color-success': '#16A34A',
        '--el-color-warning': '#D97706',
        '--el-color-danger': '#DC2626',
        '--el-border-radius-base': '8px',
        '--el-bg-color-page': '#F8FAFC',
        '--el-text-color-primary': '#0F172A',
        '--el-border-color': '#E2E8F0'
      },
      componentRules: [
        'Element Plus 组件外层可用 Tailwind 做控制台式面板布局。',
        '按钮圆角 8px，卡片圆角 12px，阴影轻而清晰。',
        '状态标签、工具栏和侧栏要保持克制、现代、可扫描。',
        '避免一整页单色主题，允许 teal 与 indigo 少量组合。'
      ]
    },
    tailwind: {
      preferredClasses: ['bg-[#F8FAFC]', 'bg-white', 'text-[#0F172A]', 'text-[#64748B]', 'border-[#E2E8F0]', 'rounded-xl', 'shadow-sm'],
      forbiddenClasses: ['rounded-full', 'shadow-2xl', 'from-purple-', 'to-pink-', 'blur-3xl']
    },
    generationRules: [
      '整体必须是现代 SaaS 控制台风格，优先面板、工具栏、侧栏和状态视图。',
      '可以使用 Tailwind 组织布局，但主色、文本色、边框和背景必须来自 token。',
      '不要生成营销落地页式大 hero，不要使用装饰性渐变光斑。'
    ],
    validationRules: ['检查禁用 Tailwind 类', '检查未知颜色 token', '检查控件和卡片圆角']
  }
]

/**
 * 获取指定的风格配置，如果未指定则返回默认配置
 * @param id 风格配置 ID
 * @returns 风格配置对象
 */
export function getStyleProfile(id?: string) {
  return styleProfiles.find((profile) => profile.id === id) ?? styleProfiles.find((profile) => profile.id === defaultStyleProfileId)!
}

/**
 * 构建风格提示词，用于指导大模型生成符合风格的代码
 * @param profile 风格配置
 * @returns 风格提示词字符串
 */
export function buildStylePrompt(profile: StyleProfile) {
  return [
    `UI 风格规范：${profile.name}`,
    `风格标记：index.html 的 html 或 body 必须包含 data-style-profile="${profile.id}"。`,
    `适用场景：${profile.description}`,
    `颜色 token：${JSON.stringify(profile.tokens.colors)}`,
    `圆角 token：${JSON.stringify(profile.tokens.radius)}`,
    `间距 token：${JSON.stringify(profile.tokens.spacing)}`,
    `阴影 token：${JSON.stringify(profile.tokens.shadow)}`,
    `CSS 变量：${JSON.stringify(buildPrototypeCssVars(profile))}`,
    `Element Plus 规则：${profile.elementPlus.componentRules.join('；')}`,
    `推荐 Tailwind 类：${profile.tailwind.preferredClasses.join(', ')}`,
    `禁止 Tailwind 类或视觉倾向：${profile.tailwind.forbiddenClasses.join(', ')}`,
    `生成规则：${profile.generationRules.join('；')}`,
    '技术栈约束：原型允许使用 Vue 3 模板、Element Plus 组件和 Tailwind 工具类；框架资源必须使用 /vendor 本地路径。',
    'Element Plus 组件可以通过 CSS 变量覆盖主题，不要复制另一套组件库风格。',
    'CSS 优先使用 var(--proto-*) 或 var(--el-*) 变量；确需写死颜色时只能使用颜色 token 中的值。',
    '新增按钮、标签、卡片、弹窗、表格等组件时，必须复用当前 StyleProfile 的颜色、圆角、阴影和密度。',
    '除非用户明确要求切换风格，否则不得改变主色、圆角、卡片样式、按钮样式和布局密度。'
  ].join('\n')
}

/**
 * 渲染风格变量为 CSS 样式标签
 * @param profile 风格配置（可选）
 * @returns CSS 样式标签字符串
 */
export function renderStyleVariables(profile?: StyleProfile) {
  if (!profile) return ''
  const vars = Object.entries({ ...buildPrototypeCssVars(profile), ...profile.elementPlus.cssVars })
    .map(([key, value]) => `  ${key}: ${value};`)
    .join('\n')
  return `\n<style data-style-profile="${profile.id}">\n:root {\n${vars}\n}\n</style>`
}

/**
 * 将结构化 token 映射成稳定 CSS 变量，供生成文件和预览注入共用
 * @param profile 风格配置
 * @returns CSS 变量对象
 */
export function buildPrototypeCssVars(profile: StyleProfile) {
  return {
    '--proto-color-primary': profile.tokens.colors.primary,
    '--proto-color-primary-hover': profile.tokens.colors.primaryHover,
    '--proto-color-success': profile.tokens.colors.success,
    '--proto-color-warning': profile.tokens.colors.warning,
    '--proto-color-danger': profile.tokens.colors.danger,
    '--proto-color-page-bg': profile.tokens.colors.pageBg,
    '--proto-color-panel-bg': profile.tokens.colors.panelBg,
    '--proto-color-text-primary': profile.tokens.colors.textPrimary,
    '--proto-color-text-secondary': profile.tokens.colors.textSecondary,
    '--proto-color-border': profile.tokens.colors.border,
    '--proto-radius-control': profile.tokens.radius.control,
    '--proto-radius-card': profile.tokens.radius.card,
    '--proto-radius-modal': profile.tokens.radius.modal,
    '--proto-spacing-page': profile.tokens.spacing.pagePadding,
    '--proto-spacing-section': profile.tokens.spacing.sectionGap,
    '--proto-control-height': profile.tokens.spacing.controlHeight,
    '--proto-shadow-panel': profile.tokens.shadow.panel,
    '--proto-shadow-dropdown': profile.tokens.shadow.dropdown
  }
}