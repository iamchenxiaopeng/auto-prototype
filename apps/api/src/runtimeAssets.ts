import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { GeneratedFile } from './types.js'

/**
 * 运行时资源类型定义，用于管理第三方库（如 Vue、Element Plus、ECharts）的加载路径
 */
type RuntimeAsset = {
  /** 资源名称标识 */
  name: 'vue' | 'element-plus-css' | 'element-plus-js' | 'echarts'
  /** API 路由路径 */
  route: string
  /** npm 包内的文件路径 */
  packagePath: string
  /** 下载压缩包中的文件路径 */
  zipPath: string
}

/**
 * 运行时资源列表，定义了所有可用的第三方库及其路径映射
 */
export const runtimeAssets: RuntimeAsset[] = [
  { name: 'vue', route: '/vendor/vue/vue.global.prod.js', packagePath: 'vue/dist/vue.global.prod.js', zipPath: 'vendor/vue/vue.global.prod.js' },
  { name: 'element-plus-css', route: '/vendor/element-plus/index.css', packagePath: 'element-plus/dist/index.css', zipPath: 'vendor/element-plus/index.css' },
  { name: 'element-plus-js', route: '/vendor/element-plus/index.full.min.js', packagePath: 'element-plus/dist/index.full.min.js', zipPath: 'vendor/element-plus/index.full.min.js' },
  { name: 'echarts', route: '/vendor/echarts/echarts.min.js', packagePath: 'echarts/dist/echarts.min.js', zipPath: 'vendor/echarts/echarts.min.js' }
]

/**
 * 获取需要挂载到 Express 服务器的静态资源目录配置
 * @returns 路由和目录的映射数组
 */
export function getVendorMounts() {
  return [
    { route: '/vendor/vue', dir: path.dirname(resolvePackageFile('vue/dist/vue.global.prod.js')) },
    { route: '/vendor/element-plus', dir: path.dirname(resolvePackageFile('element-plus/dist/index.css')) },
    { route: '/vendor/echarts', dir: path.dirname(resolvePackageFile('echarts/dist/echarts.min.js')) }
  ]
}

/**
 * 规范化运行时 HTML：重写资源引用并确保必要的运行时标签存在
 * @param html HTML 内容
 * @returns 规范化后的 HTML
 */
export function normalizeRuntimeHtml(html: string) {
  const rewritten = rewriteRuntimeReferences(html)
  return ensureRuntimeTags(rewritten)
}

/**
 * 判断引用是否为运行时资源
 * @param ref 引用路径
 * @returns 是否为运行时资源
 */
export function isRuntimeResourceRef(ref: string) {
  return /^\/vendor\//.test(ref) || runtimeAssets.some((asset) => isRuntimeAssetUrl(ref, asset.name))
}

/**
 * 构建下载文件列表，包含源码文件和所需的第三方库文件
 * @param files 生成的文件列表
 * @returns 完整的下载文件列表（包含 vendor 文件）
 */
export async function buildDownloadFiles(files: GeneratedFile[]) {
  const html = files.find((file) => file.path === 'index.html')?.content ?? ''
  const neededAssets = detectNeededAssets(html)
  const sourceFiles = files.map((file) => file.path === 'index.html' ? { ...file, content: normalizeDownloadHtml(file.content) } : file)
  const vendorFiles = await Promise.all(
    runtimeAssets
      .filter((asset) => neededAssets.has(asset.name))
      .map(async (asset) => ({ path: asset.zipPath, content: await readFile(resolvePackageFile(asset.packagePath), 'utf8') }))
  )
  return [...sourceFiles, ...vendorFiles]
}

/**
 * 确保 HTML 中包含所有必要的运行时资源标签
 * @param html HTML 内容
 * @returns 添加了运行时标签的 HTML
 */
function ensureRuntimeTags(html: string) {
  const neededAssets = detectNeededAssets(html)
  let next = html
  if (neededAssets.has('element-plus-css') && !next.includes('/vendor/element-plus/index.css')) {
    next = insertBeforeHeadEnd(next, '<link rel="stylesheet" href="/vendor/element-plus/index.css">')
  }
  if (neededAssets.has('vue') && !next.includes('/vendor/vue/vue.global.prod.js')) {
    next = insertBeforeHeadEnd(next, '<script src="/vendor/vue/vue.global.prod.js"></script>')
  }
  if (neededAssets.has('element-plus-js') && !next.includes('/vendor/element-plus/index.full.min.js')) {
    next = insertBeforeHeadEnd(next, '<script src="/vendor/element-plus/index.full.min.js"></script>')
  }
  if (neededAssets.has('echarts') && !next.includes('/vendor/echarts/echarts.min.js')) {
    next = insertBeforeHeadEnd(next, '<script src="/vendor/echarts/echarts.min.js"></script>')
  }
  return next
}

/**
 * 规范化下载用的 HTML，将绝对路径转换为相对路径
 * @param html HTML 内容
 * @returns 适合本地下载的 HTML
 */
function normalizeDownloadHtml(html: string) {
  return normalizeRuntimeHtml(html).replaceAll('/vendor/', 'vendor/')
}

/**
 * 重写 HTML 中的 CDN 资源引用为本地路由
 * @param html HTML 内容
 * @returns 重写后的 HTML
 */
function rewriteRuntimeReferences(html: string) {
  return runtimeAssets.reduce((next, asset) => next.replace(runtimeAssetPattern(asset.name), asset.route), html)
}

/**
 * 检测 HTML 中需要哪些运行时资源
 * @param html HTML 内容
 * @returns 需要的资源名称集合
 */
function detectNeededAssets(html: string) {
  const assets = new Set<RuntimeAsset['name']>()
  if (hasVueSyntax(html) || isRuntimeAssetUrl(html, 'vue')) assets.add('vue')
  if (/<el-[a-z-]/i.test(html) || /ElementPlus\b/.test(html) || isRuntimeAssetUrl(html, 'element-plus-js')) {
    assets.add('vue')
    assets.add('element-plus-css')
    assets.add('element-plus-js')
  }
  if (/\becharts\./i.test(html) || isRuntimeAssetUrl(html, 'echarts')) assets.add('echarts')
  return assets
}

/**
 * 判断 HTML 是否包含 Vue 语法
 * @param html HTML 内容
 * @returns 是否包含 Vue 语法
 */
function hasVueSyntax(html: string) {
  return /\bv-(?:if|for|model|bind|on|show|html|text)\b|(?:\s|<)[@:][\w-]+=|\{\{[\s\S]+?\}\}/.test(html)
}

/**
 * 在 HTML 的 </head> 标签前插入内容
 * @param html HTML 内容
 * @param tag 要插入的标签
 * @returns 更新后的 HTML
 */
function insertBeforeHeadEnd(html: string, tag: string) {
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${tag}\n</head>`) : `${tag}\n${html}`
}

/**
 * 获取特定运行时资源的 CDN URL 正则表达式
 * @param name 资源名称
 * @returns 匹配 CDN URL 的正则表达式
 */
function runtimeAssetPattern(name: RuntimeAsset['name']) {
  if (name === 'vue') return /https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm)\/vue@?[^"'<\s]*\/dist\/vue\.global(?:\.prod)?\.js/gi
  if (name === 'element-plus-css') return /https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm)\/element-plus@?[^"'<\s]*\/dist\/index\.css/gi
  if (name === 'element-plus-js') return /https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm)\/element-plus(?:@[^"'<\s\/]+)?(?:\/dist\/index\.full(?:\.min)?\.js)?/gi
  return /https?:\/\/(?:cdn\.jsdelivr\.net\/npm\/echarts@?[^"'<\s]*|unpkg\.com\/echarts@?[^"'<\s]*)\/dist\/echarts(?:\.min)?\.js/gi
}

/**
 * 判断文本中是否包含特定运行时资源的引用
 * @param text 文本内容
 * @param name 资源名称
 * @returns 是否包含该资源引用
 */
function isRuntimeAssetUrl(text: string, name: RuntimeAsset['name']) {
  return runtimeAssetPattern(name).test(text) || runtimeAssets.some((asset) => asset.name === name && text.includes(asset.route))
}

/**
 * 解析 npm 包文件的绝对路径
 * @param packagePath npm 包内的文件路径
 * @returns 文件的绝对路径
 */
function resolvePackageFile(packagePath: string) {
  return fileURLToPath(import.meta.resolve(packagePath))
}