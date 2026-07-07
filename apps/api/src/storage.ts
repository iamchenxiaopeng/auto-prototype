import { createReadStream } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { nanoid } from 'nanoid'
import { buildDownloadFiles, isRuntimeResourceRef, normalizeRuntimeHtml } from './runtimeAssets.js'
import { getStyleProfile, renderStyleVariables } from './styleProfiles.js'
import type { DatabaseShape, GeneratedFile, Project, ProjectVersion, PrototypeDraft } from './types.js'

const moduleDir = path.dirname(fileURLToPath(import.meta.url))

/**
 * 所有生成资产集中放在仓库 data 目录，方便后续替换成对象存储
 */
export const dataRoot = path.resolve(moduleDir, '../../../data')
const dbPath = path.join(dataRoot, 'db.json')

/**
 * 确保数据根目录存在
 */
async function ensureDataRoot() {
  await mkdir(dataRoot, { recursive: true })
}

/**
 * 读取数据库文件
 * @returns 数据库对象
 */
async function readDb(): Promise<DatabaseShape> {
  await ensureDataRoot()
  try {
    return JSON.parse(await readFile(dbPath, 'utf8')) as DatabaseShape
  } catch {
    return { projects: [] }
  }
}

/**
 * 写入数据库文件
 * @param db 数据库对象
 */
async function writeDb(db: DatabaseShape) {
  await ensureDataRoot()
  await writeFile(dbPath, JSON.stringify(db, null, 2), 'utf8')
}

/**
 * 安全检查文件路径，防止路径遍历攻击
 * @param filePath 文件路径
 * @returns 规范化后的安全路径
 */
function assertSafeFilePath(filePath: string) {
  const normalized = path.normalize(filePath).replaceAll('\\', '/')
  if (path.isAbsolute(normalized) || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new Error(`Unsafe generated file path: ${filePath}`)
  }
  return normalized
}

/**
 * 获取用户的项目列表（排除已软删除的项目）
 * @param userId 用户 ID
 * @returns 项目列表
 */
export async function listProjects(userId: string) {
  const db = await readDb()
  return db.projects.filter((project) => project.userId === userId && !project.deletedAt)
}

/**
 * 获取单个项目（排除已软删除的项目）
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @returns 项目对象或 undefined
 */
export async function getProject(userId: string, projectId: string) {
  const db = await readDb()
  return db.projects.find((project) => project.userId === userId && project.id === projectId && !project.deletedAt)
}

/**
 * 创建新项目
 * @param userId 用户 ID
 * @param name 项目名称
 * @param styleProfileId 风格配置 ID
 * @returns 创建的项目对象
 */
export async function createProject(userId: string, name: string, styleProfileId?: string) {
  const db = await readDb()
  const now = new Date().toISOString()
  const project: Project = {
    id: nanoid(),
    userId,
    name,
    styleProfileId,
    createdAt: now,
    updatedAt: now,
    versions: []
  }
  db.projects.unshift(project)
  await writeDb(db)
  return project
}

/**
 * 为项目添加新版本
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param payload 版本数据（提示词、摘要、文件等）
 * @returns 创建的版本对象或 undefined
 */
export async function addVersion(
  userId: string,
  projectId: string,
  payload: Pick<ProjectVersion, 'prompt' | 'summary' | 'styleProfileId' | 'styleSnapshot'> & { files: GeneratedFile[] }
) {
  const db = await readDb()
  const project = db.projects.find((item) => item.userId === userId && item.id === projectId)
  if (!project) return undefined

  const now = new Date().toISOString()
  const version: ProjectVersion = {
    id: nanoid(),
    projectId,
    prompt: payload.prompt,
    summary: payload.summary,
    styleProfileId: 'styleProfileId' in payload ? payload.styleProfileId : project.styleProfileId,
    styleSnapshot: 'styleSnapshot' in payload ? payload.styleSnapshot : getStyleProfile(project.styleProfileId),
    files: payload.files.map((file) => ({ ...file, path: assertSafeFilePath(file.path) })),
    createdAt: now
  }

  project.versions.unshift(version)
  project.currentVersionId = version.id
  project.updatedAt = now
  await writeFiles(userId, projectId, version)
  await writeDb(db)
  return version
}

/**
 * 创建草稿
 * @param payload 草稿数据（不含 ID 和创建时间）
 * @returns 创建的草稿对象
 */
export async function createDraft(payload: Omit<PrototypeDraft, 'id' | 'createdAt'>) {
  const draft: PrototypeDraft = { ...payload, id: nanoid(), createdAt: new Date().toISOString() }
  await writeDraft(draft)
  return draft
}

/**
 * 更新草稿内容
 * @param draft 草稿对象
 * @returns 更新后的草稿对象
 */
export async function updateDraft(draft: PrototypeDraft) {
  await writeDraft(draft)
  return draft
}

/**
 * 获取草稿（验证用户权限）
 * @param userId 用户 ID
 * @param draftId 草稿 ID
 * @returns 草稿对象或 undefined
 */
export async function getDraft(userId: string, draftId: string) {
  try {
    const draft = JSON.parse(await readFile(getDraftMetaPath(userId, draftId), 'utf8')) as PrototypeDraft
    return draft.userId === userId ? draft : undefined
  } catch {
    return undefined
  }
}

/**
 * 将草稿保存为正式项目版本
 * @param userId 用户 ID
 * @param draftId 草稿 ID
 * @returns 包含项目和版本的对象或 undefined
 */
export async function saveDraft(userId: string, draftId: string) {
  const draft = await getDraft(userId, draftId)
  if (!draft) return undefined

  // 如果草稿已有关联项目，则直接添加版本；否则创建新项目
  const project = draft.projectId
    ? await getProject(userId, draft.projectId)
    : await createProject(userId, draft.name ?? draft.prompt.slice(0, 28), draft.styleProfileId)
  if (!project) return undefined
  if (!project.styleProfileId && draft.styleProfileId) project.styleProfileId = draft.styleProfileId

  const version = await addVersion(userId, project.id, {
    prompt: draft.prompt,
    summary: draft.summary,
    files: draft.files,
    styleProfileId: draft.styleProfileId,
    styleSnapshot: draft.styleSnapshot
  })
  return { project: await getProject(userId, project.id), version }
}

/**
 * 更新版本的部署 URL
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param versionId 版本 ID
 * @param url 部署 URL
 * @returns 更新后的版本对象或 undefined
 */
export async function updateDeploymentUrl(userId: string, projectId: string, versionId: string, url: string) {
  const db = await readDb()
  const project = db.projects.find((item) => item.userId === userId && item.id === projectId)
  const version = project?.versions.find((item) => item.id === versionId)
  if (!project || !version) return undefined
  version.deploymentUrl = url
  project.updatedAt = new Date().toISOString()
  await writeDb(db)
  return version
}

/**
 * 软删除项目（标记删除，不实际删除数据）
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @returns 删除的项目对象或 undefined
 */
export async function softDeleteProject(userId: string, projectId: string) {
  const db = await readDb()
  const project = db.projects.find((item) => item.userId === userId && item.id === projectId && !item.deletedAt)
  if (!project) return undefined
  const now = new Date().toISOString()
  project.deletedAt = now
  project.updatedAt = now
  await writeDb(db)
  return project
}

/**
 * 获取版本文件存储目录
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param versionId 版本 ID
 * @returns 目录路径
 */
export function getVersionDir(userId: string, projectId: string, versionId: string) {
  return path.join(dataRoot, 'projects', userId, projectId, versionId)
}

/**
 * 读取版本的预览 HTML 文件
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param versionId 版本 ID
 * @returns HTML 内容
 */
export async function readPreviewHtml(userId: string, projectId: string, versionId: string) {
  const htmlPath = path.join(getVersionDir(userId, projectId, versionId), 'index.html')
  return readFile(htmlPath, 'utf8')
}

/**
 * 读取版本的上下文内容（用于大模型理解现有代码）
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param versionId 版本 ID
 * @returns 版本文件摘要
 */
export async function readVersionContext(userId: string, projectId: string, versionId: string) {
  const project = await getProject(userId, projectId)
  const version = project?.versions.find((item) => item.id === versionId)
  if (!version) return ''
  return version.files.map((file) => `--- ${file.path} ---\n${file.content.slice(0, 12000)}`).join('\n\n')
}

/**
 * 渲染版本的预览 HTML（注入样式变量）
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param versionId 版本 ID
 * @returns 渲染后的 HTML 内容或 undefined
 */
export async function renderPreviewHtml(userId: string, projectId: string, versionId: string) {
  const project = await getProject(userId, projectId)
  const version = project?.versions.find((item) => item.id === versionId)
  if (!project || !version) return undefined

  const styleVars = renderStyleVariables(version.styleSnapshot ?? getStyleProfile(project.styleProfileId))
  return renderFilesAsHtml(version.files, version.styleSnapshot, styleVars)
}

/**
 * 渲染草稿的预览 HTML
 * @param userId 用户 ID
 * @param draftId 草稿 ID
 * @returns 渲染后的 HTML 内容或 undefined
 */
export async function renderDraftPreviewHtml(userId: string, draftId: string) {
  const draft = await getDraft(userId, draftId)
  return draft ? renderFilesAsHtml(draft.files, draft.styleSnapshot) : undefined
}

/**
 * 流式读取版本中的文件
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param versionId 版本 ID
 * @param filePath 文件路径
 * @returns 文件读取流
 */
export function streamFile(userId: string, projectId: string, versionId: string, filePath: string) {
  return createReadStream(path.join(getVersionDir(userId, projectId, versionId), assertSafeFilePath(filePath)))
}

/**
 * 获取版本的下载文件列表（包含运行时资源）
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param versionId 版本 ID
 * @returns 文件列表或 undefined
 */
export async function getVersionDownloadFiles(userId: string, projectId: string, versionId: string) {
  const project = await getProject(userId, projectId)
  const version = project?.versions.find((item) => item.id === versionId)
  return version ? buildDownloadFiles(version.files) : undefined
}

/**
 * 将版本文件写入磁盘
 * @param userId 用户 ID
 * @param projectId 项目 ID
 * @param version 版本对象
 */
async function writeFiles(userId: string, projectId: string, version: ProjectVersion) {
  const versionDir = getVersionDir(userId, projectId, version.id)
  await mkdir(versionDir, { recursive: true })
  await Promise.all(
    version.files.map(async (file) => {
      const target = path.join(versionDir, file.path)
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, file.content, 'utf8')
    })
  )
}

/**
 * 将草稿文件写入磁盘
 * @param draft 草稿对象
 */
async function writeDraft(draft: PrototypeDraft) {
  const draftDir = getDraftDir(draft.userId, draft.id)
  await mkdir(draftDir, { recursive: true })
  await Promise.all(
    draft.files.map(async (file) => {
      const target = path.join(draftDir, assertSafeFilePath(file.path))
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, file.content, 'utf8')
    })
  )
  await writeFile(getDraftMetaPath(draft.userId, draft.id), JSON.stringify(draft, null, 2), 'utf8')
}

/**
 * 获取草稿存储目录
 * @param userId 用户 ID
 * @param draftId 草稿 ID
 * @returns 目录路径
 */
function getDraftDir(userId: string, draftId: string) {
  return path.join(dataRoot, 'temp', userId, draftId)
}

/**
 * 获取草稿元数据文件路径
 * @param userId 用户 ID
 * @param draftId 草稿 ID
 * @returns 文件路径
 */
function getDraftMetaPath(userId: string, draftId: string) {
  return path.join(getDraftDir(userId, draftId), 'draft.json')
}

/**
 * 将多个文件渲染为单个 HTML 页面（注入样式和脚本）
 * @param files 生成的文件列表
 * @param styleProfile 风格配置快照
 * @param styleVars 样式变量字符串
 * @returns 完整的 HTML 内容
 */
function renderFilesAsHtml(files: GeneratedFile[], styleProfile?: PrototypeDraft['styleSnapshot'], styleVars = renderStyleVariables(styleProfile)) {
  // 获取并规范化 index.html 内容
  let html = normalizeRuntimeHtml(files.find((file) => file.path === 'index.html')?.content ?? '')
  // 收集所有 CSS 文件内容
  const styles = files.filter((file) => file.path.endsWith('.css')).map((file) => `\n<style data-file="${file.path}">\n${file.content}\n</style>`).join('\n')
  // 收集所有 JS 文件
  const jsFiles = files.filter((file) => file.path.endsWith('.js'))
  // 检查是否存在顶层变量名冲突
  const isolated = hasTopLevelNameCollision(jsFiles)
  // 生成脚本标签（冲突时使用 module 作用域）
  const scripts = jsFiles.map((file) => `\n<script${isolated ? ' type="module"' : ''} data-file="${file.path}">\n${file.content}\n</script>`).join('\n')
  // 移除项目自身的资源引用标签（保留 vendor 依赖）
  html = stripGeneratedResourceTags(html)
  // 注入样式变量和 CSS 内容
  html = html.includes('</head>') ? html.replace('</head>', `${styleVars}${styles}\n</head>`) : `${styleVars}${styles}\n${html}`
  // 注入脚本内容
  return html.includes('</body>') ? html.replace('</body>', `${scripts}\n</body>`) : `${html}\n${scripts}`
}

/**
 * 只移除项目自身的资源引用；Vue/Element Plus/ECharts vendor 依赖必须保留给模板运行时
 * @param html HTML 内容
 * @returns 清理后的 HTML
 */
function stripGeneratedResourceTags(html: string) {
  return html
    .replace(/<link\b[^>]*href=["']([^"']+\.css)["'][^>]*>/gi, (tag, ref) => (isRuntimeResourceRef(ref) ? tag : ''))
    .replace(/<script\b[^>]*src=["']([^"']+\.js)["'][^>]*>\s*<\/script>/gi, (tag, ref) => (isRuntimeResourceRef(ref) ? tag : ''))
}

/**
 * 多个生成 JS 文件常会重复声明 mockDataSets 等顶层 const；module 作用域可避免白屏级 SyntaxError
 * @param files JS 文件列表
 * @returns 是否存在变量名冲突
 */
function hasTopLevelNameCollision(files: GeneratedFile[]) {
  const seen = new Set<string>()
  for (const file of files) {
    for (const name of collectTopLevelNames(file.content)) {
      if (seen.has(name)) return true
      seen.add(name)
    }
  }
  return false
}

/**
 * 收集 JS 代码中的顶层声明变量名
 * @param code JS 代码内容
 * @returns 变量名集合
 */
function collectTopLevelNames(code: string) {
  const names = new Set<string>()
  const source = stripJsCommentsAndStrings(code)
  for (const match of source.matchAll(/(?:^|\n)\s*(?:const|let|var|function|class)\s+([_$a-zA-Z][\w$]*)/g)) names.add(match[1])
  return names
}

/**
 * 移除 JS 代码中的注释和字符串（用于准确提取变量名）
 * @param code JS 代码内容
 * @returns 清理后的代码
 */
function stripJsCommentsAndStrings(code: string) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n\r]*/g, '')
    .replace(/(['"`])(?:\\[\s\S]|(?!\1)[\s\S])*?\1/g, '""')
}