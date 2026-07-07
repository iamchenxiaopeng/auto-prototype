import 'dotenv/config'
import cors from 'cors'
import express from 'express'
import JSZip from 'jszip'
import { z } from 'zod'
import { streamEditPrototype, type EditEvent } from './editor.js'
import { generatePrototype, streamPrototype, type GenerateEvent } from './generator.js'
import { repairDraftById, streamRepairDraftById } from './draftRepair.js'
import {
  addVersion,
  createDraft,
  getProject,
  getVersionDownloadFiles,
  listProjects,
  renderDraftPreviewHtml,
  renderPreviewHtml,
  saveDraft,
  softDeleteProject,
  updateDeploymentUrl
} from './storage.js'
import { getVendorMounts } from './runtimeAssets.js'
import { getStyleProfile, styleProfiles } from './styleProfiles.js'
import { finalizeStyleProfile } from './styleRepair.js'

/**
 * Express 应用实例
 */
const app = express() 
/**
 * 服务器端口，从环境变量读取或默认 4100
 */
const port = Number(process.env.PORT ?? 4100)

/**
 * 自动检测服务器公网 IP 地址
 * 通过访问外部服务获取当前服务器的公网 IP，作为 PUBLIC_BASE_URL 的 fallback
 * @returns 公网 IP 地址，如果检测失败则返回 localhost
 */
async function detectServerIp(): Promise<string> {
  try {
    const response = await fetch('https://api.ipify.org?format=json')
    const data = await response.json()
    return data.ip || 'localhost'
  } catch {
    try {
      const response = await fetch('https://icanhazip.com')
      const ip = await response.text()
      return ip.trim() || 'localhost'
    } catch {
      return 'localhost'
    }
  }
}

let serverIp: string = 'localhost'

async function initializeServerIp() {
  serverIp = await detectServerIp()
}

/**
 * 配置中间件：CORS、JSON 解析、静态资源托管（映射）
 */
app.use(cors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173' }))
app.use(express.json({ limit: '2mb' }))
getVendorMounts().forEach((mount) => app.use(mount.route, express.static(mount.dir)))

/**
 * 预览页面的 Content Security Policy，限制资源加载来源
 */
const previewCsp = [
  "default-src 'none'",
  "img-src 'self' https: data:",
  "font-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com",
  "connect-src 'self' https://cdn.tailwindcss.com"
].join('; ')

/**
 * 大模型配置验证 Schema
 */
const llmConfigSchema = z.object({
  baseUrl: z.string().trim().optional(),
  apiKey: z.string().trim().optional(),
  model: z.string().trim().optional()
}).optional()

/**
 * 生成请求验证 Schema
 */
const promptSchema = z.object({
  prompt: z.string().min(4, '请输入更明确的原型需求'),
  name: z.string().min(1).max(80).optional(),
  baseVersionId: z.string().optional(),
  styleProfileId: z.string().optional(),
  llmConfig: llmConfigSchema
})

/**
 * 获取用户 ID（MVP 阶段用请求头模拟登录用户；接入 Auth 后只需要替换这里）
 * @param req Express 请求对象
 * @returns 用户 ID
 */
function getUserId(req: express.Request) {
  return String(req.header('x-user-id') || 'demo-user')
}

/**
 * 在项目中查找指定版本
 * @param project 项目对象
 * @param versionId 版本 ID
 * @returns 版本对象或 undefined
 */
function findVersion(project: Awaited<ReturnType<typeof getProject>>, versionId: string) {
  return project?.versions.find((version) => version.id === versionId)
}

/**
 * 流式生成/编辑完成事件的结果类型
 */
type StreamDone = Extract<GenerateEvent | EditEvent, { type: 'done' }>['result']

/**
 * 健康检查接口
 */
app.get('/health', (_req, res) => {
  res.json({ ok: true })
})

/**
 * 获取用户项目列表
 * GET /api/projects
 */
app.get('/api/projects', async (req, res, next) => {
  try {
    res.json(await listProjects(getUserId(req)))
  } catch (error) {
    next(error)
  }
})

/**
 * 获取所有风格配置列表
 * GET /api/style-profiles
 */
app.get('/api/style-profiles', (_req, res) => {
  res.json(styleProfiles)
})

/**
 * 创建新项目（非流式版本）
 * POST /api/projects
 */
app.post('/api/projects', async (req, res, next) => {
  try {
    const body = promptSchema.parse(req.body)
    const userId = getUserId(req)
    const styleProfile = getStyleProfile(body.styleProfileId)
    const generated = await generatePrototype({ prompt: body.prompt, styleProfile, llmConfig: body.llmConfig })
    const styled = finalizeStyleProfile(generated.files, styleProfile)
    const draft = await createDraft({ userId, name: body.name, prompt: body.prompt, styleProfileId: styleProfile.id, styleSnapshot: styleProfile, ...generated, ...styled })
    res.status(201).json(draft)
  } catch (error) {
    next(error)
  }
})

/**
 * 创建新项目（流式版本）
 * POST /api/projects/stream
 */
app.post('/api/projects/stream', async (req, res, next) => {
  try {
    const body = promptSchema.parse(req.body)
    const userId = getUserId(req)
    const styleProfile = getStyleProfile(body.styleProfileId)
    prepareStream(res)
    writeStreamEvent(res, { type: 'stage', stage: 'planning', message: '正在分析需求并规划文件' })

    let generated: Extract<GenerateEvent, { type: 'done' }>['result'] | undefined
    for await (const event of streamPrototype({ prompt: body.prompt, styleProfile, llmConfig: body.llmConfig })) {
      if (event.type === 'done') {
        generated = event.result
        continue
      }
      writeStreamEvent(res, event)
    }

    if (!generated) throw new Error('生成结果为空')
    writeStreamEvent(res, { type: 'stage', stage: 'validating', message: '正在检查资源、运行时风险和 UI 风格' })
    const styled = finalizeStyleProfile(generated.files, styleProfile)
    const draft = await createDraft({ userId, name: body.name, prompt: body.prompt, styleProfileId: styleProfile.id, styleSnapshot: styleProfile, ...generated, ...styled })
    writeStreamEvent(res, { type: 'stage', stage: 'ready', message: '草稿已生成，正在准备预览' })
    writeStreamEvent(res, { type: 'draft', draft })
    res.end()
  } catch (error) {
    if (res.headersSent) {
      writeStreamEvent(res, { type: 'error', message: error instanceof Error ? error.message : '生成失败' })
      res.end()
      return
    }
    next(error)
  }
})

/**
 * 获取单个项目详情
 * GET /api/projects/:projectId
 */
app.get('/api/projects/:projectId', async (req, res, next) => {
  try {
    const project = await getProject(getUserId(req), req.params.projectId)
    if (!project) return res.status(404).json({ message: '项目不存在或无权访问' })
    res.json(project)
  } catch (error) {
    next(error)
  }
})

/**
 * 获取草稿预览 HTML
 * GET /api/drafts/:draftId/preview
 */
app.get('/api/drafts/:draftId/preview', async (req, res, next) => {
  try {
    const html = await renderDraftPreviewHtml(getUserId(req), req.params.draftId)
    if (!html) return res.status(404).send('Not found')
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Content-Security-Policy', previewCsp)
    res.send(html)
  } catch (error) {
    next(error)
  }
})

/**
 * 保存草稿为项目版本
 * POST /api/drafts/:draftId/save
 */
app.post('/api/drafts/:draftId/save', async (req, res, next) => {
  try {
    const saved = await saveDraft(getUserId(req), req.params.draftId)
    if (!saved?.project || !saved.version) return res.status(404).json({ message: '草稿不存在或无权访问' })
    res.json({ project: saved.project, version: saved.version })
  } catch (error) {
    next(error)
  }
})

/**
 * 修复草稿（非流式版本）
 * POST /api/drafts/:draftId/repair
 */
app.post('/api/drafts/:draftId/repair', async (req, res, next) => {
  try {
    const repaired = await repairDraftById(getUserId(req), req.params.draftId)
    if (!repaired) return res.status(404).json({ message: '草稿不存在或无权访问' })
    res.json(repaired)
  } catch (error) {
    next(error)
  }
})

/**
 * 修复草稿（流式版本）
 * POST /api/drafts/:draftId/repair/stream
 */
app.post('/api/drafts/:draftId/repair/stream', async (req, res, next) => {
  try {
    prepareStream(res)
    for await (const event of streamRepairDraftById(getUserId(req), req.params.draftId)) writeStreamEvent(res, event)
    res.end()
  } catch (error) {
    if (res.headersSent) {
      writeStreamEvent(res, { type: 'error', message: error instanceof Error ? error.message : '自动修复失败' })
      res.end()
      return
    }
    next(error)
  }
})

/**
 * 删除项目（软删除）
 * DELETE /api/projects/:projectId
 */
app.delete('/api/projects/:projectId', async (req, res, next) => {
  try {
    const project = await softDeleteProject(getUserId(req), req.params.projectId)
    if (!project) return res.status(404).json({ message: '项目不存在或无权访问' })
    res.json({ ok: true, projectId: project.id })
  } catch (error) {
    next(error)
  }
})

/**
 * 基于已有版本生成新草稿（非流式版本）
 * POST /api/projects/:projectId/generate
 */
app.post('/api/projects/:projectId/generate', async (req, res, next) => {
  try {
    const body = promptSchema.parse(req.body)
    const userId = getUserId(req)
    const project = await getProject(userId, req.params.projectId)
    if (!project) return res.status(404).json({ message: '项目不存在或无权访问' })

    const baseVersionId = body.baseVersionId ?? project.currentVersionId
    const baseVersion = baseVersionId ? findVersion(project, baseVersionId) : undefined
    if (!baseVersion) return res.status(404).json({ message: '基础版本不存在' })
    const styleProfile = getStyleProfile(project.styleProfileId ?? baseVersion.styleProfileId)

    let generated: StreamDone | undefined
    for await (const event of streamEditPrototype({ prompt: body.prompt, files: baseVersion.files, styleProfile, llmConfig: body.llmConfig })) {
      if (event.type === 'done') generated = event.result
    }
    if (!generated) throw new Error('生成结果为空')
    const styled = finalizeStyleProfile(generated.files, styleProfile, { mapColors: false, mapRadius: false })
    const draft = await createDraft({ userId, projectId: project.id, baseVersionId, styleProfileId: styleProfile.id, styleSnapshot: styleProfile, prompt: body.prompt, ...generated, ...styled })
    res.status(201).json(draft)
  } catch (error) {
    next(error)
  }
})

/**
 * 基于已有版本生成新草稿（流式版本）
 * POST /api/projects/:projectId/generate/stream
 */
app.post('/api/projects/:projectId/generate/stream', async (req, res, next) => {
  try {
    const body = promptSchema.parse(req.body)
    const userId = getUserId(req)
    const project = await getProject(userId, req.params.projectId)
    if (!project) return res.status(404).json({ message: '项目不存在或无权访问' })

    prepareStream(res)
    writeStreamEvent(res, { type: 'stage', stage: 'planning', message: '正在分析修改范围并规划最小改动' })
    const baseVersionId = body.baseVersionId ?? project.currentVersionId
    const baseVersion = baseVersionId ? findVersion(project, baseVersionId) : undefined
    if (!baseVersion) {
      writeStreamEvent(res, { type: 'error', message: '基础版本不存在' })
      res.end()
      return
    }
    const styleProfile = getStyleProfile(project.styleProfileId ?? baseVersion.styleProfileId)
    let generated: StreamDone | undefined

    for await (const event of streamEditPrototype({ prompt: body.prompt, files: baseVersion.files, styleProfile, llmConfig: body.llmConfig })) {
      if (event.type === 'done') {
        generated = event.result
        continue
      }
      writeStreamEvent(res, event)
    }

    if (!generated) throw new Error('生成结果为空')
    writeStreamEvent(res, { type: 'stage', stage: 'validating', message: '正在检查资源、运行时风险和 UI 风格' })
    const styled = finalizeStyleProfile(generated.files, styleProfile, { mapColors: false, mapRadius: false })
    const draft = await createDraft({ userId, projectId: project.id, baseVersionId, styleProfileId: styleProfile.id, styleSnapshot: styleProfile, prompt: body.prompt, ...generated, ...styled })
    writeStreamEvent(res, { type: 'stage', stage: 'ready', message: '草稿已生成，正在准备预览' })
    writeStreamEvent(res, { type: 'draft', draft })
    res.end()
  } catch (error) {
    if (res.headersSent) {
      writeStreamEvent(res, { type: 'error', message: error instanceof Error ? error.message : '生成失败' })
      res.end()
      return
    }
    next(error)
  }
})

/**
 * 获取版本预览 HTML
 * GET /api/projects/:projectId/versions/:versionId/preview
 */
app.get('/api/projects/:projectId/versions/:versionId/preview', async (req, res, next) => {
  try {
    const userId = getUserId(req)
    const project = await getProject(userId, req.params.projectId)
    if (!findVersion(project, req.params.versionId)) return res.status(404).send('Not found')

    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Content-Security-Policy', previewCsp)
    const html = await renderPreviewHtml(userId, req.params.projectId, req.params.versionId)
    if (!html) return res.status(404).send('Not found')
    res.send(html)
  } catch (error) {
    next(error)
  }
})

/**
 * 下载版本文件（ZIP 格式）
 * GET /api/projects/:projectId/versions/:versionId/download
 */
app.get('/api/projects/:projectId/versions/:versionId/download', async (req, res, next) => {
  try {
    const project = await getProject(getUserId(req), req.params.projectId)
    const version = findVersion(project, req.params.versionId)
    if (!version || !project) return res.status(404).json({ message: '版本不存在或无权访问' })

    const zip = new JSZip()
    const files = await getVersionDownloadFiles(getUserId(req), project.id, version.id)
    files?.forEach((file) => zip.file(file.path, file.content))
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    res.attachment(`${project.name}-${version.id}.zip`)
    res.send(buffer)
  } catch (error) {
    next(error)
  }
})

/**
 * 部署版本
 * POST /api/projects/:projectId/versions/:versionId/deploy
 */
app.post('/api/projects/:projectId/versions/:versionId/deploy', async (req, res, next) => {
  try {
    const userId = getUserId(req)
    const project = await getProject(userId, req.params.projectId)
    const version = findVersion(project, req.params.versionId)
    if (!version || !project) return res.status(404).json({ message: '版本不存在或无权访问' })

    // 部署适配器占位：先返回可访问预览地址，后续替换为 Vercel/Pages API
    const baseUrl = process.env.PUBLIC_BASE_URL ?? `http://${serverIp}:${port}`
    const url = `${baseUrl}/api/projects/${project.id}/versions/${version.id}/preview`
    await updateDeploymentUrl(userId, project.id, version.id, url)
    res.json({ url, provider: 'local-preview' })
  } catch (error) {
    next(error)
  }
})

/**
 * 全局错误处理中间件
 */
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = error instanceof Error ? error.message : '服务器错误'
  res.status(400).json({ message })
})

/**
 * 启动服务器
 */
async function startServer() {
  await initializeServerIp()
  app.listen(port, () => {
    console.log(`API listening on http://${serverIp}:${port}`)
    if (serverIp !== 'localhost') {
      console.log(`Public access URL: http://${serverIp}:${port}`)
    }
  })
}

void startServer()

/**
 * 准备流式响应的 HTTP 头
 * @param res Express 响应对象
 */
function prepareStream(res: express.Response) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()
}

/**
 * 写入流式事件（NDJSON 格式）
 * @param res Express 响应对象
 * @param event 事件对象
 */
function writeStreamEvent(res: express.Response, event: unknown) {
  res.write(`${JSON.stringify(event)}\n`)
}