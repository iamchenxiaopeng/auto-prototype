import vm from 'node:vm'
import { isRuntimeResourceRef } from './runtimeAssets.js'
import { buildPrototypeCssVars } from './styleProfiles.js'
import type { GeneratedFile, PrototypeValidation, StyleProfile, ValidationCheck } from './types.js'

/**
 * 对生成的原型文件进行全面验证
 * @param files 生成的文件列表
 * @param styleProfile 风格配置（可选）
 * @returns 验证结果
 */
export function validatePrototype(files: GeneratedFile[], styleProfile?: StyleProfile): PrototypeValidation {
  const checks = [
    checkIndex(files),           // 检查是否存在入口文件
    checkBlank(files),           // 检查页面是否为空
    checkLocalResources(files),  // 检查本地资源引用是否完整
    checkVueRuntime(files),      // 检查 Vue 运行时是否正确配置
    checkElementPlusRuntime(files), // 检查 Element Plus 运行时是否正确配置
    checkEchartsRuntime(files), // 检查 ECharts 运行时是否正确配置
    checkCssSelectors(files),    // 检查 CSS 选择器是否匹配页面结构
    checkScriptSelectors(files), // 检查 JS 选择器是否匹配页面结构
    checkButtonStyleCoverage(files), // 检查按钮样式覆盖情况
    ...checkStyleProfile(files, styleProfile), // 风格配置相关检查
    ...checkJavaScriptSyntax(files) // JavaScript 语法检查
  ]
  return { status: reduceStatus(checks), checks }
}

/**
 * 检查是否存在 index.html 入口文件
 * @param files 文件列表
 * @returns 验证结果
 */
function checkIndex(files: GeneratedFile[]): ValidationCheck {
  return files.some((file) => file.path === 'index.html')
    ? { name: '入口文件', status: 'passed', message: '已找到 index.html' }
    : { name: '入口文件', status: 'failed', message: '缺少 index.html' }
}

/**
 * 检查页面是否为空白（包含可见内容或可视节点）
 * @param files 文件列表
 * @returns 验证结果
 */
function checkBlank(files: GeneratedFile[]): ValidationCheck {
  const html = files.find((file) => file.path === 'index.html')?.content ?? ''
  // 移除 script 和 style 标签后检查是否有文本内容
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '').trim()
  // 检查是否存在可视节点标签
  const hasVisualNode = /<(img|svg|canvas|video|button|input|section|main|div)\b/i.test(html)
  return text || hasVisualNode
    ? { name: '白屏检查', status: 'passed', message: '页面包含可见内容或可视节点' }
    : { name: '白屏检查', status: 'failed', message: '页面可能为空白' }
}

/**
 * 检查本地资源引用是否完整（所有引用的资源文件都存在）
 * @param files 文件列表
 * @returns 验证结果
 */
function checkLocalResources(files: GeneratedFile[]): ValidationCheck {
  const fileSet = new Set(files.map((file) => file.path))
  const html = files.find((file) => file.path === 'index.html')?.content ?? ''
  // 提取所有 src 和 href 属性值
  const refs = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/gi)].map((match) => match[1])
  // 筛选出本地引用且不存在的文件
  const missing = refs.filter((ref) => isLocalRef(ref) && !isRuntimeResourceRef(ref) && !fileSet.has(ref.replace(/^\.\//, '')))
  return missing.length
    ? { name: '资源引用', status: 'failed', message: `缺少资源：${missing.join(', ')}` }
    : { name: '资源引用', status: 'passed', message: '本地资源引用完整' }
}

/**
 * 检查所有 JS 文件的语法是否正确
 * @param files 文件列表
 * @returns 每个 JS 文件的验证结果数组
 */
function checkJavaScriptSyntax(files: GeneratedFile[]): ValidationCheck[] {
  return files
    .filter((file) => file.path.endsWith('.js'))
    .map((file) => {
      try {
        // 使用 Node.js VM 模块验证语法
        new vm.Script(file.content)
        return { name: `JS 语法 ${file.path}`, status: 'passed', message: '语法检查通过' }
      } catch (error) {
        return { name: `JS 语法 ${file.path}`, status: 'failed', message: error instanceof Error ? error.message : '语法错误' }
      }
    })
}

/**
 * 检查 CSS 选择器是否与页面结构匹配（避免无用的选择器）
 * @param files 文件列表
 * @returns 验证结果
 */
function checkCssSelectors(files: GeneratedFile[]): ValidationCheck {
  const refs = collectDomRefs(files)
  const framework = detectFrameworkUsage(files)
  const scriptText = files.filter((file) => file.path.endsWith('.js')).map((file) => file.content).join('\n')
  const cssText = files.filter((file) => file.path.endsWith('.css')).map((file) => file.content).join('\n')
  // 移除颜色值避免误匹配
  const selectorText = cssText.replace(hexColorPattern, '')
  // 提取所有 id 和 class 选择器
  const ids = extractMatches(selectorText, /(^|[^\w-])#([_a-zA-Z][\w-]*)/g)
  const classes = extractMatches(selectorText, /(^|[^\w-])\.([_a-zA-Z-][\w-]*)/g)
  // 找出未在页面或脚本中使用的选择器
  const missingIds = [...ids].filter((id) => !refs.ids.has(id) && !scriptText.includes(id))
  const missingClasses = [...classes].filter((name) => !refs.classes.has(name) && !scriptText.includes(name) && !isFrameworkClass(name, framework))
  const missing = [...missingIds.map((id) => `#${id}`), ...missingClasses.map((name) => `.${name}`)]

  return missing.length
    ? { name: 'CSS 选择器', status: 'failed', message: `样式选择器未匹配到页面或脚本：${missing.slice(0, 6).join(', ')}` }
    : { name: 'CSS 选择器', status: 'passed', message: 'CSS id/class 与页面结构一致' }
}

/**
 * 检查 JS 选择器（如 getElementById、querySelector）是否与页面结构匹配
 * @param files 文件列表
 * @returns 验证结果
 */
function checkScriptSelectors(files: GeneratedFile[]): ValidationCheck {
  const refs = collectDomRefs(files)
  const scriptText = files.filter((file) => file.path.endsWith('.js')).map((file) => file.content).join('\n')
  // 提取各种选择器调用中的 id 和 class
  const ids = extractMatches(scriptText, /getElementById\(\s*['"`]([^'"`]+)['"`]\s*\)/g, 1)
  const selectedIds = extractMatches(scriptText, /querySelector(?:All)?\(\s*['"`]#([_a-zA-Z][\w-]*)/g, 1)
  const selectedClasses = extractMatches(scriptText, /querySelector(?:All)?\(\s*['"`]\.([_a-zA-Z-][\w-]*)/g, 1)
  const dynamicIds = extractMatches(scriptText, /\.id\s*=\s*['"`]([^'"`]+)['"`]/g, 1)
  const dynamicClasses = collectDynamicClasses(scriptText)
  // 找出未在页面中使用且不是动态生成的选择器
  const missing = [
    ...[...new Set([...ids, ...selectedIds])].filter((id) => !refs.ids.has(id) && !dynamicIds.has(id)).map((id) => `#${id}`),
    ...[...selectedClasses].filter((name) => !refs.classes.has(name) && !dynamicClasses.has(name)).map((name) => `.${name}`)
  ]

  return missing.length
    ? { name: 'JS 选择器', status: 'failed', message: `脚本选择器未匹配到页面元素：${missing.slice(0, 6).join(', ')}` }
    : { name: 'JS 选择器', status: 'passed', message: 'JS 查询的 id/class 与页面结构一致' }
}

/**
 * 检查按钮是否都有样式覆盖（避免无样式的原生按钮）
 * @param files 文件列表
 * @returns 验证结果
 */
function checkButtonStyleCoverage(files: GeneratedFile[]): ValidationCheck {
  const html = files.find((file) => file.path === 'index.html')?.content ?? ''
  const cssText = files.filter((file) => file.path.endsWith('.css')).map((file) => file.content).join('\n')
  if (!cssText) return { name: '按钮样式', status: 'passed', message: '未使用本地 CSS 文件，跳过按钮覆盖检查' }
  // 找出有 id 或 class 但没有对应样式的按钮
  const missing = [...html.matchAll(/<button\b([^>]*)>/gi)]
    .map((match) => parseButtonAttrs(match[1]))
    .filter((button) => button.id || button.classes.length)
    .filter((button) => !buttonHasStyle(button, cssText))
    .map((button) => button.id ? `#${button.id}` : `.${button.classes[0]}`)

  return missing.length
    ? { name: '按钮样式', status: 'failed', message: `按钮缺少本地样式覆盖：${missing.slice(0, 6).join(', ')}` }
    : { name: '按钮样式', status: 'passed', message: '按钮均有 id/class 样式覆盖' }
}

/**
 * 检查 Vue 运行时配置是否正确
 * @param files 文件列表
 * @returns 验证结果
 */
function checkVueRuntime(files: GeneratedFile[]): ValidationCheck {
  const html = getIndexHtml(files)
  const content = files.map((file) => file.content).join('\n')
  if (!hasVueTemplateSyntax(html)) return { name: 'Vue 运行时', status: 'passed', message: '未使用 Vue 模板语法' }
  // 检查是否有 Vue 挂载代码
  const hasMount = /createApp\s*\(|Vue\.createApp\s*\(|\bapp\.mount\s*\(/.test(content)
  return hasMount
    ? { name: 'Vue 运行时', status: 'passed', message: '已检测到 Vue 模板和挂载代码，预览会加载本地 Vue runtime' }
    : { name: 'Vue 运行时', status: 'failed', message: '使用了 Vue 模板语法，但缺少 createApp/app.mount 挂载代码' }
}

/**
 * 检查 Element Plus 运行时配置是否正确
 * @param files 文件列表
 * @returns 验证结果
 */
function checkElementPlusRuntime(files: GeneratedFile[]): ValidationCheck {
  const html = getIndexHtml(files)
  const content = files.map((file) => file.content).join('\n')
  if (!/<el-[a-z-]/i.test(html)) return { name: 'Element Plus 运行时', status: 'passed', message: '未使用 Element Plus 组件' }
  // 检查是否注册了 Element Plus
  const hasInstall = /ElementPlus\b/.test(content) && /\.use\s*\(\s*ElementPlus\s*\)/.test(content)
  return hasInstall
    ? { name: 'Element Plus 运行时', status: 'passed', message: '已检测到 Element Plus 组件注册，预览会加载本地 Element Plus' }
    : { name: 'Element Plus 运行时', status: 'failed', message: '使用了 <el-*> 组件，但缺少 app.use(ElementPlus)' }
}

/**
 * 检查 ECharts 运行时配置是否正确
 * @param files 文件列表
 * @returns 验证结果
 */
function checkEchartsRuntime(files: GeneratedFile[]): ValidationCheck {
  const html = getIndexHtml(files)
  const scripts = files.filter((file) => file.path.endsWith('.js')).map((file) => file.content).join('\n')
  if (!/\becharts\./i.test(`${html}\n${scripts}`)) return { name: 'ECharts 运行时', status: 'passed', message: '未使用 ECharts' }
  return { name: 'ECharts 运行时', status: 'passed', message: '已检测到 ECharts 用法，预览会加载本地 ECharts runtime' }
}

/**
 * 执行风格配置相关的检查
 * @param files 文件列表
 * @param profile 风格配置
 * @returns 验证结果数组
 */
function checkStyleProfile(files: GeneratedFile[], profile?: StyleProfile): ValidationCheck[] {
  if (!profile) return []
  const content = files.map((file) => file.content).join('\n')
  return [
    checkStyleMarker(files, profile),     // 检查风格标记
    checkTokenUsage(content, profile),    // 检查 token 使用情况
    checkForbiddenClasses(content, profile), // 检查禁止使用的类
    checkUnknownColors(content, profile), // 检查未知颜色
    checkRadius(content, profile)         // 检查圆角是否符合规范
  ]
}

/**
 * 检查 index.html 是否声明了风格标记 data-style-profile
 * @param files 文件列表
 * @param profile 风格配置
 * @returns 验证结果
 */
function checkStyleMarker(files: GeneratedFile[], profile: StyleProfile): ValidationCheck {
  const html = files.find((file) => file.path === 'index.html')?.content ?? ''
  const escapedId = escapeRegExp(profile.id)
  const hasMarker = new RegExp(`<(?:html|body)\\b[^>]*\\bdata-style-profile=["']${escapedId}["']`, 'i').test(html)
  return hasMarker
    ? { name: '风格标记', status: 'passed', message: `已声明 ${profile.id}` }
    : { name: '风格标记', status: 'warning', message: `index.html 未声明 data-style-profile="${profile.id}"` }
}

/**
 * 检查是否使用了风格配置中的 token
 * @param content 文件内容
 * @param profile 风格配置
 * @returns 验证结果
 */
function checkTokenUsage(content: string, profile: StyleProfile): ValidationCheck {
  const variableNames = [...Object.keys(buildPrototypeCssVars(profile)), ...Object.keys(profile.elementPlus.cssVars)]
  const usedVariables = variableNames.filter((name) => content.includes(`var(${name}`) || content.includes(`var( ${name}`))
  const tokenHits = Object.values(profile.tokens.colors).filter((color) => content.toLowerCase().includes(color.toLowerCase()))

  return usedVariables.length || tokenHits.length >= 3
    ? { name: 'Token 使用', status: 'passed', message: usedVariables.length ? `已使用 ${usedVariables.length} 个风格变量` : `已使用 ${tokenHits.length} 个颜色 token` }
    : { name: 'Token 使用', status: 'warning', message: '未明显使用 StyleProfile token，后续迭代容易产生视觉漂移' }
}

/**
 * 检查是否使用了禁止的 Tailwind 类
 * @param content 文件内容
 * @param profile 风格配置
 * @returns 验证结果
 */
function checkForbiddenClasses(content: string, profile: StyleProfile): ValidationCheck {
  const hits = profile.tailwind.forbiddenClasses.filter((name) => content.includes(name))
  return hits.length
    ? { name: '风格禁用类', status: 'failed', message: `出现禁用样式：${hits.join(', ')}` }
    : { name: '风格禁用类', status: 'passed', message: '未发现禁用 Tailwind 类或视觉倾向' }
}

/**
 * 检查是否使用了未在风格配置中登记的颜色
 * @param content 文件内容
 * @param profile 风格配置
 * @returns 验证结果
 */
function checkUnknownColors(content: string, profile: StyleProfile): ValidationCheck {
  const allowed = new Set([...Object.values(profile.tokens.colors), ...Object.values(profile.elementPlus.cssVars), ...neutralHexColors].map(normalizeHex).filter(Boolean))
  const used = [...new Set([...content.matchAll(hexColorPattern)].map((match) => normalizeHex(match[0])).filter(Boolean))]
  const unknown = used.filter((color) => !allowed.has(color))
  const loudColors = unknown.filter(isLoudColor)
  if (loudColors.length) {
    return { name: '颜色 Token', status: 'failed', message: `发现外来高饱和品牌色：${loudColors.slice(0, 6).join(', ')}` }
  }
  return unknown.length
    ? { name: '颜色 Token', status: 'warning', message: `发现未登记颜色：${unknown.slice(0, 6).join(', ')}` }
    : { name: '颜色 Token', status: 'passed', message: '颜色符合当前 StyleProfile' }
}

/**
 * 检查圆角是否符合风格配置的最大值限制
 * @param content 文件内容
 * @param profile 风格配置
 * @returns 验证结果
 */
function checkRadius(content: string, profile: StyleProfile): ValidationCheck {
  const maxRadius = Math.max(...Object.values(profile.tokens.radius).map((value) => Number.parseInt(value, 10)))
  const radii = [...content.matchAll(/border-radius:\s*(\d+)px|rounded-(?:2xl|3xl|full)/g)]
  const oversized = radii.some((match) => match[0].includes('2xl') || match[0].includes('3xl') || match[0].includes('full') || Number(match[1]) > maxRadius)
  return oversized
    ? { name: '圆角 Token', status: 'warning', message: `发现超过 ${maxRadius}px 或过度圆角的样式` }
    : { name: '圆角 Token', status: 'passed', message: '圆角符合当前 StyleProfile' }
}

/**
 * 抽取 HTML 中稳定的 id/class，供 CSS 与 JS 跨文件一致性校验使用
 * @param files 文件列表
 * @returns id 和 class 的集合
 */
function collectDomRefs(files: GeneratedFile[]) {
  const html = getIndexHtml(files)
  const ids = extractMatches(html, /\bid=["']([^"']+)["']/gi, 1)
  const classes = new Set<string>()
  // 收集普通 class 属性
  for (const classValue of extractMatches(html, /\bclass=["']([^"']+)["']/gi, 1)) {
    classValue.split(/\s+/).filter(Boolean).forEach((name) => classes.add(name))
  }
  // 收集 Vue 动态 class 属性
  for (const classValue of extractMatches(html, /\b(?::class|v-bind:class)=["']([^"']+)["']/gi, 1)) {
    collectVueClassTokens(classValue).forEach((name) => classes.add(name))
  }
  return { ids, classes }
}

/**
 * 从 JS 代码中收集动态设置的 class
 * @param scriptText JS 代码内容
 * @returns class 集合
 */
function collectDynamicClasses(scriptText: string) {
  const classes = new Set<string>()
  // 收集直接赋值的 class
  for (const value of extractMatches(scriptText, /\bclass=["']([^"']+)["']/gi, 1)) addClassTokens(classes, value)
  // 收集 className 属性赋值
  for (const value of extractMatches(scriptText, /\.className\s*=\s*['"`]([^'"`]+)['"`]/g, 1)) addClassTokens(classes, value)
  // 收集 classList.add 调用
  for (const value of extractMatches(scriptText, /\.classList\.add\(([^)]+)\)/g, 1)) {
    ;[...value.matchAll(/['"`]([^'"`]+)['"`]/g)].forEach((match) => addClassTokens(classes, match[1]))
  }
  return classes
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
 * 从 Vue 动态 class 表达式中收集 class 名称
 * @param value Vue class 表达式
 * @returns class 集合
 */
function collectVueClassTokens(value: string) {
  const classes = new Set<string>()
  for (const match of value.matchAll(/['"`]([_a-zA-Z-][\w-]*(?:\s+[_a-zA-Z-][\w-]*)*)['"`]/g)) addClassTokens(classes, match[1])
  return classes
}

/**
 * 解析按钮标签的属性
 * @param attrs 属性字符串
 * @returns 包含 id 和 classes 的对象
 */
function parseButtonAttrs(attrs: string) {
  const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1]
  const classes = attrs.match(/\bclass=["']([^"']+)["']/i)?.[1]?.split(/\s+/).filter(Boolean) ?? []
  return { id, classes }
}

/**
 * 检查按钮是否有对应的 CSS 样式
 * @param button 按钮对象
 * @param cssText CSS 内容
 * @returns 是否有样式覆盖
 */
function buttonHasStyle(button: { id?: string; classes: string[] }, cssText: string) {
  if (/\bbutton\b/.test(cssText)) return true // 全局 button 选择器
  if (button.id && cssText.includes(`#${button.id}`)) return true // 特定 id 选择器
  return button.classes.some((name) => cssText.includes(`.${name}`) || name.includes(':')) // 类选择器
}

/**
 * 从文本中提取正则匹配结果
 * @param text 文本内容
 * @param pattern 正则表达式
 * @param group 捕获组索引
 * @returns 匹配结果集合
 */
function extractMatches(text: string, pattern: RegExp, group = 2) {
  return new Set([...text.matchAll(pattern)].map((match) => match[group]).filter(Boolean))
}

/**
 * 判断引用是否为本地引用
 * @param ref 引用路径
 * @returns 是否为本地引用
 */
function isLocalRef(ref: string) {
  return !/^(https?:|data:|mailto:|tel:|#|javascript:)/i.test(ref)
}

/**
 * 根据检查项结果汇总整体状态
 * @param checks 检查项结果数组
 * @returns 整体状态
 */
function reduceStatus(checks: ValidationCheck[]) {
  if (checks.some((check) => check.status === 'failed')) return 'failed'
  if (checks.some((check) => check.status === 'warning')) return 'warning'
  return 'passed'
}

/**
 * 获取 index.html 内容
 * @param files 文件列表
 * @returns HTML 内容
 */
function getIndexHtml(files: GeneratedFile[]) {
  return files.find((file) => file.path === 'index.html')?.content ?? ''
}

/**
 * 检测项目中使用的框架
 * @param files 文件列表
 * @returns 框架使用情况
 */
function detectFrameworkUsage(files: GeneratedFile[]) {
  const content = files.map((file) => file.content).join('\n')
  return {
    elementPlus: /<el-[a-z-]|\bElementPlus\b|element-plus/i.test(content),
    vue: hasVueTemplateSyntax(content)
  }
}

/**
 * 检查内容中是否包含 Vue 模板语法
 * @param content 内容
 * @returns 是否包含 Vue 语法
 */
function hasVueTemplateSyntax(content: string) {
  const template = content.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  return /\bv-(?:if|for|model|bind|on|show|html|text)\b|(?:\s|<)[@:][\w-]+=|\{\{[\s\S]+?\}\}/.test(template)
}

/**
 * 判断 class 是否为框架类（Element Plus 或 Vue）
 * @param name class 名称
 * @param framework 框架使用情况
 * @returns 是否为框架类
 */
function isFrameworkClass(name: string, framework: ReturnType<typeof detectFrameworkUsage>) {
  return (framework.elementPlus && /^el-/.test(name)) || (framework.vue && /^(v-|vue-)/.test(name))
}

/**
 * 中性色列表，这些颜色不需要在风格配置中登记
 */
const neutralHexColors = ['#fff', '#ffffff', '#000', '#000000', '#f8f9fa', '#f5f5f5', '#fafafa', '#f0f0f0']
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
 * 判断颜色是否为高饱和色（通常意味着引入了另一套品牌色）
 * @param color 颜色值
 * @returns 是否为高饱和色
 */
function isLoudColor(color: string) {
  const rgb = hexToRgb(color)
  if (!rgb) return false
  const max = Math.max(rgb.r, rgb.g, rgb.b)
  const min = Math.min(rgb.r, rgb.g, rgb.b)
  const saturation = max === 0 ? 0 : (max - min) / max
  return saturation > 0.45 && max > 120
}

/**
 * 将十六进制颜色转换为 RGB 对象
 * @param color 颜色值
 * @returns RGB 对象或 undefined
 */
function hexToRgb(color: string) {
  const match = color.match(/^#([0-9a-f]{6})$/i)
  if (!match) return undefined
  const value = Number.parseInt(match[1], 16)
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 }
}

/**
 * 转义正则表达式特殊字符
 * @param value 原始字符串
 * @returns 转义后的字符串
 */
function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}