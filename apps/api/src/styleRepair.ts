import { buildPrototypeCssVars } from './styleProfiles.js'
import type { GeneratedFile, PrototypeValidation, StyleProfile } from './types.js'
import { validatePrototype } from './validator.js'

/**
 * RGB 颜色类型定义
 */
type Rgb = { r: number; g: number; b: number }

/**
 * 风格修复选项类型
 */
type RepairOptions = { mapColors?: boolean; mapRadius?: boolean }

/**
 * 根据风格配置修复生成的文件内容
 * @param files 生成的文件列表
 * @param profile 风格配置
 * @param options 修复选项
 * @returns 修复后的文件列表
 */
export function repairStyleProfile(files: GeneratedFile[], profile: StyleProfile, options: RepairOptions = {}) {
  const mapColors = options.mapColors ?? true
  const mapRadius = options.mapRadius ?? true
  return files.map((file) => {
    let content = file.content
    if (file.path === 'index.html') content = normalizeHtmlDocument(content)
    if (file.path === 'index.html') content = ensureStyleMarker(content, profile)
    if (isStyleLikeFile(file.path)) content = repairStyleContent(content, profile, file.path === 'index.html', mapColors, mapRadius)
    if (mapColors && file.path.endsWith('.js')) content = content.replace(hexColorPattern, (color) => mapColor(color, profile))
    return { ...file, content }
  })
}

/**
 * 生成完成后的风格守门：先做机械修复，再用统一规则输出最终校验结果
 * @param files 生成的文件列表
 * @param profile 风格配置
 * @param options 修复选项
 * @returns 包含修复后文件和校验结果的对象
 */
export function finalizeStyleProfile(files: GeneratedFile[], profile: StyleProfile, options: RepairOptions = {}) {
  const styledFiles = repairStyleProfile(files, profile, options)
  const repairedFiles = repairCssSelectorDrift(styledFiles)
  const changed = files.some((file, index) => file.content !== repairedFiles[index]?.content)
  const validation = validatePrototype(repairedFiles, profile) as PrototypeValidation
  if (changed) {
    validation.checks.push({
      name: '风格自动修复',
      status: 'passed',
      message: '已按当前 StyleProfile 规范化颜色、圆角或风格标记'
    })
  }
  return {
    files: repairedFiles,
    validation
  }
}

/**
 * 迭代修改后常出现 HTML 已删除模块、CSS 仍保留旧选择器；这里清理无法命中的规则
 * @param files 文件列表
 * @returns 清理后的文件列表
 */
function repairCssSelectorDrift(files: GeneratedFile[]) {
  const html = files.find((file) => file.path === 'index.html')?.content ?? ''
  const scriptText = files.filter((file) => file.path.endsWith('.js')).map((file) => file.content).join('\n')
  const refs = collectKnownRefs(html, scriptText)
  return files.map((file) => file.path.endsWith('.css') ? { ...file, content: cleanCssRules(file.content, refs, scriptText) } : file)
}

/**
 * 清理 CSS 中无法命中页面元素的选择器规则
 * @param css CSS 内容
 * @param refs 已知的 id 和 class 引用
 * @param scriptText JS 代码内容
 * @returns 清理后的 CSS
 */
function cleanCssRules(css: string, refs: ReturnType<typeof collectKnownRefs>, scriptText: string): string {
  let output = ''
  let cursor = 0
  while (cursor < css.length) {
    const open = css.indexOf('{', cursor)
    if (open < 0) return output + css.slice(cursor)
    const close = findMatchingBrace(css, open)
    if (close < 0) return output + css.slice(cursor)

    const selector = css.slice(cursor, open).trim()
    const body = css.slice(open + 1, close)
    const prefix = css.slice(cursor, open).replace(selector, '')
    const plainSelector = selector.replace(/\/\*[\s\S]*?\*\//g, '').trim()
    if (plainSelector.startsWith('@media') || plainSelector.startsWith('@supports')) {
      // 递归清理媒体查询和特性查询内的规则
      const cleanedBody = cleanCssRules(body, refs, scriptText)
      if (cleanedBody.trim()) output += `${prefix}${selector}{${cleanedBody}}`
    } else if (plainSelector.startsWith('@')) {
      // 保留其他 @ 规则（如 @keyframes）
      output += `${prefix}${selector}{${body}}`
    } else {
      // 验证选择器是否能命中页面元素
      const narrowed = narrowSelectorList(selector, refs, scriptText)
      if (narrowed) output += `${prefix}${narrowed}{${body}}`
    }
    cursor = close + 1
  }
  return output
}

/**
 * 验证选择器列表中的每个选择器是否能命中页面元素
 * @param selector 选择器列表字符串
 * @param refs 已知的 id 和 class 引用
 * @param scriptText JS 代码内容
 * @returns 有效的选择器列表或空字符串
 */
function narrowSelectorList(selector: string, refs: ReturnType<typeof collectKnownRefs>, scriptText: string) {
  const valid = selector.split(',').map((item) => item.trim()).filter((item) => selectorPartMatches(item, refs, scriptText))
  return valid.length ? valid.join(', ') : ''
}

/**
 * 验证单个选择器是否能命中页面元素
 * @param selector 选择器字符串
 * @param refs 已知的 id 和 class 引用
 * @param scriptText JS 代码内容
 * @returns 是否有效
 */
function selectorPartMatches(selector: string, refs: ReturnType<typeof collectKnownRefs>, scriptText: string) {
  const normalized = selector.replace(/::?[\w-]+(?:\([^)]*\))?/g, '')
  const classes = [...normalized.matchAll(/\.([_a-zA-Z-][\w-]*)/g)].map((match) => match[1])
  const ids = [...normalized.matchAll(/#([_a-zA-Z][\w-]*)/g)].map((match) => match[1])
  if (!classes.length && !ids.length) return true
  return ids.every((id) => refs.ids.has(id) || scriptText.includes(id)) &&
    classes.every((name) => refs.classes.has(name) || scriptText.includes(name) || /^el-/.test(name))
}

/**
 * 从 HTML 和 JS 代码中收集所有已知的 id 和 class 引用
 * @param html HTML 内容
 * @param scriptText JS 代码内容
 * @returns id 和 class 的集合
 */
function collectKnownRefs(html: string, scriptText: string) {
  const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/gi)].map((match) => match[1]))
  const classes = new Set<string>()
  // 收集 HTML 中的 class 属性
  for (const value of html.matchAll(/\bclass=["']([^"']+)["']/gi)) addClassTokens(classes, value[1])
  // 收集 JS 中的 class 赋值
  for (const value of scriptText.matchAll(/\bclass(?:Name)?\s*=\s*["']([^"']+)["']/gi)) addClassTokens(classes, value[1])
  // 收集 classList 操作
  for (const value of scriptText.matchAll(/classList\.(?:add|remove|toggle)\(([^)]+)\)/g)) {
    ;[...value[1].matchAll(/["']([^"']+)["']/g)].forEach((match) => addClassTokens(classes, match[1]))
  }
  // 收集 setAttribute 操作
  for (const value of scriptText.matchAll(/setAttribute\(\s*["']class["']\s*,\s*["']([^"']+)["']\s*\)/g)) addClassTokens(classes, value[1])
  return { ids, classes }
}

/**
 * 将 class 值拆分并添加到集合中
 * @param target 目标集合
 * @param value class 值
 */
function addClassTokens(target: Set<string>, value: string) {
  value.split(/\s+/).map((name) => name.trim()).filter(Boolean).forEach((name) => target.add(name))
}

/**
 * 查找匹配的闭合花括号（处理嵌套情况）
 * @param text 文本内容
 * @param openIndex 开始花括号的索引
 * @returns 闭合花括号的索引
 */
function findMatchingBrace(text: string, openIndex: number) {
  let depth = 0
  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    if (text[index] === '}') depth -= 1
    if (depth === 0) return index
  }
  return -1
}

/**
 * 规范化 HTML 文档，提取完整的 HTML 标签
 * @param html HTML 内容
 * @returns 规范化后的 HTML
 */
function normalizeHtmlDocument(html: string) {
  const startIndex = findHtmlStart(html)
  const endIndex = html.toLowerCase().lastIndexOf('</html>')
  const start = startIndex >= 0 ? startIndex : 0
  const end = endIndex >= 0 ? endIndex + '</html>'.length : html.length
  return html.slice(start, end).trim()
}

/**
 * 查找 HTML 文档的起始位置（doctype 或 html 标签）
 * @param html HTML 内容
 * @returns 起始索引
 */
function findHtmlStart(html: string) {
  const lower = html.toLowerCase()
  const doctypeIndex = lower.indexOf('<!doctype')
  const htmlIndex = lower.indexOf('<html')
  if (doctypeIndex >= 0) return doctypeIndex
  return htmlIndex
}

/**
 * 确保 HTML 文档包含风格标记 data-style-profile
 * @param html HTML 内容
 * @param profile 风格配置
 * @returns 添加风格标记后的 HTML
 */
function ensureStyleMarker(html: string, profile: StyleProfile) {
  if (new RegExp(`\\bdata-style-profile=["']${escapeRegExp(profile.id)}["']`, 'i').test(html)) return html
  if (/<html\b/i.test(html)) return html.replace(/<html\b([^>]*)>/i, `<html$1 data-style-profile="${profile.id}">`)
  if (/<body\b/i.test(html)) return html.replace(/<body\b([^>]*)>/i, `<body$1 data-style-profile="${profile.id}">`)
  return `<div data-style-profile="${profile.id}">${html}</div>`
}

/**
 * 修复样式内容：注入 token 变量、映射颜色、修复圆角
 * @param content 内容
 * @param profile 风格配置
 * @param htmlFile 是否为 HTML 文件
 * @param mapColors 是否映射颜色
 * @param mapRadius 是否映射圆角
 * @returns 修复后的内容
 */
function repairStyleContent(content: string, profile: StyleProfile, htmlFile = false, mapColors = true, mapRadius = true) {
  const withVars = ensureTokenVariableBlock(content, profile, htmlFile)
  const colorSafeContent = mapColors ? withVars.replace(hexColorPattern, (color) => mapColor(color, profile)) : withVars
  if (!mapRadius) return colorSafeContent
  return colorSafeContent
    .replace(/border-radius:\s*(\d+)px/gi, (match, radius) => repairRadiusDeclaration(match, Number(radius), profile))
    .replace(/\brounded-(?:2xl|3xl|full)\b/g, preferredRadiusClass(profile))
}

/**
 * 确保内容包含风格 token 变量块
 * @param content 内容
 * @param profile 风格配置
 * @param htmlFile 是否为 HTML 文件
 * @returns 添加变量块后的内容
 */
function ensureTokenVariableBlock(content: string, profile: StyleProfile, htmlFile: boolean) {
  if (content.includes('--proto-color-primary')) return content
  const vars = Object.entries(buildPrototypeCssVars(profile)).map(([key, value]) => `${key}:${value};`).join('')
  const block = `:root{${vars}}\n`
  if (!htmlFile) return `${block}${content}`
  if (content.includes('<style')) return content.replace(/<style([^>]*)>/i, `<style$1>\n${block}`)
  const styleTag = `<style>${block}</style>`
  return content.includes('</head>') ? content.replace('</head>', `${styleTag}\n</head>`) : `${styleTag}\n${content}`
}

/**
 * 将颜色值映射到风格配置中的对应变量或颜色
 * @param color 原始颜色值
 * @param profile 风格配置
 * @returns 映射后的颜色值或变量引用
 */
function mapColor(color: string, profile: StyleProfile) {
  const normalized = normalizeHex(color)
  if (!normalized) return color
  const allowed = new Set([...Object.values(profile.tokens.colors), ...neutralHexColors].map(normalizeHex))
  if (allowed.has(normalized)) return color

  const rgb = hexToRgb(normalized)
  if (!rgb) return color
  const { max, min, lightness } = colorStats(rgb)
  const saturation = max === 0 ? 0 : (max - min) / max
  if (saturation < 0.12) return mapNeutral(lightness, profile)
  return mapSemanticColor(rgb, profile)
}

/**
 * 将中性色映射到风格配置中的对应变量
 * @param lightness 亮度值
 * @param profile 风格配置
 * @returns CSS 变量引用
 */
function mapNeutral(lightness: number, profile: StyleProfile) {
  if (lightness > 248) return 'var(--proto-color-panel-bg)'
  if (lightness > 232) return 'var(--proto-color-page-bg)'
  if (lightness > 180) return 'var(--proto-color-border)'
  if (lightness > 90) return 'var(--proto-color-text-secondary)'
  return 'var(--proto-color-text-primary)'
}

/**
 * 将语义颜色映射到风格配置中的对应变量
 * @param rgb RGB 颜色对象
 * @param profile 风格配置
 * @returns CSS 变量引用
 */
function mapSemanticColor(rgb: Rgb, profile: StyleProfile) {
  const hue = rgbToHue(rgb)
  if (hue >= 20 && hue < 70) return 'var(--proto-color-warning)'
  if (hue >= 70 && hue < 165) return 'var(--proto-color-success)'
  if (hue >= 345 || hue < 20) return 'var(--proto-color-danger)'
  return 'var(--proto-color-primary)'
}

/**
 * 修复圆角声明，超过最大限制时替换为 CSS 变量
 * @param original 原始声明
 * @param radius 圆角值
 * @param profile 风格配置
 * @returns 修复后的声明
 */
function repairRadiusDeclaration(original: string, radius: number, profile: StyleProfile) {
  const maxRadius = Math.max(...Object.values(profile.tokens.radius).map((value) => Number.parseInt(value, 10)))
  return radius > maxRadius ? 'border-radius: var(--proto-radius-card)' : original
}

/**
 * 获取推荐的圆角 Tailwind 类
 * @param profile 风格配置
 * @returns Tailwind 圆角类名
 */
function preferredRadiusClass(profile: StyleProfile) {
  return Number.parseInt(profile.tokens.radius.card, 10) > 8 ? 'rounded-xl' : 'rounded-lg'
}

/**
 * 判断文件是否为样式相关文件
 * @param path 文件路径
 * @returns 是否为样式相关文件
 */
function isStyleLikeFile(path: string) {
  return path === 'index.html' || path.endsWith('.css')
}

/**
 * 中性色列表，这些颜色不需要映射
 */
const neutralHexColors = ['#fff', '#ffffff', '#000', '#000000']
/**
 * 十六进制颜色正则表达式
 */
const hexColorPattern = /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?(?![\w-])/g

/**
 * 规范化十六进制颜色值（统一为 6 位格式）
 * @param color 颜色值
 * @returns 规范化的颜色值
 */
function normalizeHex(color: string) {
  const lower = color.toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(lower)) return `#${lower[1]}${lower[1]}${lower[2]}${lower[2]}${lower[3]}${lower[3]}`
  return /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(lower) ? lower.slice(0, 7) : ''
}

/**
 * 将十六进制颜色转换为 RGB 对象
 * @param color 颜色值
 * @returns RGB 对象或 undefined
 */
function hexToRgb(color: string): Rgb | undefined {
  const match = color.match(/^#([0-9a-f]{6})$/i)
  if (!match) return undefined
  const value = Number.parseInt(match[1], 16)
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 }
}

/**
 * 计算颜色统计信息（最大值、最小值、亮度）
 * @param rgb RGB 颜色对象
 * @returns 统计信息
 */
function colorStats(rgb: Rgb) {
  const max = Math.max(rgb.r, rgb.g, rgb.b)
  const min = Math.min(rgb.r, rgb.g, rgb.b)
  return { max, min, lightness: (max + min) / 2 }
}

/**
 * 将 RGB 颜色转换为色相值
 * @param rgb RGB 颜色对象
 * @returns 色相值（0-360）
 */
function rgbToHue(rgb: Rgb) {
  const r = rgb.r / 255
  const g = rgb.g / 255
  const b = rgb.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  if (!delta) return 0
  const hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return (hue * 60 + 360) % 360
}

/**
 * 转义正则表达式特殊字符
 * @param value 原始字符串
 * @returns 转义后的字符串
 */
function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}