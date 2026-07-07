import { z } from 'zod'
import type { LlmConfig } from './types.js'

/**
 * 聊天消息类型定义，用于构建大模型请求的消息列表
 */
export type ChatMessage = {
  /** 消息角色：系统消息、用户消息、助手回复 */
  role: 'system' | 'user' | 'assistant'
  /** 消息内容 */
  content: string
}

/**
 * 非流式聊天补全响应类型
 */
type ChatCompletionResponse = {
  /** 响应选项列表 */
  choices?: Array<{
    /** 结束原因 */
    finish_reason?: string
    /** 返回的消息 */
    message?: { content?: string }
  }>
}

/**
 * 流式聊天响应中的单个片段类型
 */
type StreamChoice = {
  choices?: Array<{
    /** 结束原因 */
    finish_reason?: string | null
    /** 增量内容 */
    delta?: { content?: string }
  }>
}

/**
 * 请求大模型返回 JSON 格式响应，并使用 Zod 进行验证
 * @param messages 聊天消息列表
 * @param schema Zod 验证器
 * @param maxTokens 最大 token 数
 * @param config 大模型配置
 * @returns 解析后的类型安全数据
 */
export async function requestJson<T>(messages: ChatMessage[], schema: z.ZodSchema<T>, maxTokens: number, config?: LlmConfig) {
  const content = await requestCompletion(messages, maxTokens, true, config)
  return schema.parse(JSON.parse(extractJson(content.text)))
}

/**
 * 请求大模型返回文本内容，支持自动续接
 * @param messages 聊天消息列表
 * @param maxTokens 最大 token 数
 * @param config 大模型配置
 * @returns 完整的文本内容
 */
export async function requestTextWithContinuation(messages: ChatMessage[], maxTokens: number, config?: LlmConfig) {
  let content = ''
  for await (const event of streamTextWithContinuation(messages, maxTokens, config)) {
    if (event.type === 'delta') content += event.delta
    if (event.type === 'complete') return event.content
  }
  return stripCodeFence(content)
}

/**
 * 逐 token 透传模型内容，同时在 length 截断时自动续写同一文件
 * @param messages 聊天消息列表
 * @param maxTokens 最大 token 数
 * @param config 大模型配置
 * @returns 异步生成器，产生 delta 或 complete 事件
 */
export async function* streamTextWithContinuation(messages: ChatMessage[], maxTokens: number, config?: LlmConfig) {
  let content = ''
  let finishReason = yield* streamCompletion(messages, maxTokens, config, (delta) => {
    content += delta
  })

  // 当因为长度限制中断时，自动续写，最多续写 getFileMaxChunks() 次
  for (let index = 1; finishReason === 'length' && index < getFileMaxChunks(); index += 1) {
    finishReason = yield* streamCompletion(buildContinuationMessages(messages, content), maxTokens, config, (delta) => {
      content += delta
    })
  }

  yield { type: 'complete' as const, content: stripCodeFence(content) }
}

/**
 * 发送非流式请求，获取大模型响应
 * @param messages 聊天消息列表
 * @param maxTokens 最大 token 数
 * @param jsonMode 是否要求 JSON 格式响应
 * @param config 大模型配置
 * @returns 响应文本和结束原因
 */
async function requestCompletion(messages: ChatMessage[], maxTokens: number, jsonMode: boolean, config?: LlmConfig) {
  const response = await postCompletion(messages, maxTokens, jsonMode, false, config)
  const data = (await parseJsonResponse(response)) as ChatCompletionResponse
  return {
    text: data.choices?.[0]?.message?.content ?? '',
    finishReason: data.choices?.[0]?.finish_reason
  }
}

/**
 * 发送流式请求，逐 token 获取大模型响应
 * @param messages 聊天消息列表
 * @param maxTokens 最大 token 数
 * @param config 大模型配置
 * @param onDelta 每收到一个增量时的回调函数
 * @returns 异步生成器，产生 delta 事件
 */
async function* streamCompletion(messages: ChatMessage[], maxTokens: number, config: LlmConfig | undefined, onDelta: (delta: string) => void) {
  const response = await postCompletion(messages, maxTokens, false, true, config)
  const reader = response.body?.getReader()
  if (!reader) throw new Error('大模型流式响应为空')

  const decoder = new TextDecoder()
  let buffer = ''
  let finishReason: string | undefined

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''

    for (const line of lines) {
      const data = line.trim().replace(/^data:\s*/, '')
      if (!data || data === '[DONE]') continue
      const parsed = safeParseStreamChoice(data)
      const choice = parsed.choices?.[0]
      if (choice?.delta?.content) {
        onDelta(choice.delta.content)
        yield { type: 'delta' as const, delta: choice.delta.content }
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason
    }
  }

  return finishReason
}

/**
 * 发送 HTTP POST 请求到大模型 API，包含重试逻辑
 * @param messages 聊天消息列表
 * @param maxTokens 最大 token 数
 * @param jsonMode 是否要求 JSON 格式响应
 * @param stream 是否使用流式响应
 * @param config 大模型配置
 * @returns HTTP 响应对象
 */
async function postCompletion(messages: ChatMessage[], maxTokens: number, jsonMode: boolean, stream: boolean, config?: LlmConfig) {
  const runtime = resolveLlmConfig(config)
  const body: Record<string, unknown> = {
    model: runtime.model,
    messages,
    temperature: 0.35,
    max_tokens: maxTokens,
    stream
  }
  if (jsonMode) body.response_format = { type: 'json_object' }

  let lastError: unknown
  // 重试逻辑：最多重试 getRequestRetries() 次
  for (let attempt = 0; attempt <= getRequestRetries(); attempt += 1) {
    try {
      const response = await fetchCompletion(body, runtime)
      if (response.ok) return response

      const message = await buildHttpErrorMessage(response)
      if (!isRetryableStatus(response.status) || attempt === getRequestRetries()) {
        throw new Error(message)
      }
      lastError = new Error(message)
    } catch (error) {
      if (!isRetryableError(error) || attempt === getRequestRetries()) throw error
      lastError = error
    }
    await sleep(getRetryDelayMs(attempt))
  }
  throw lastError instanceof Error ? lastError : new Error('大模型请求失败')
}

/**
 * 获取规划阶段的最大 token 数配置
 * @returns 规划阶段的最大 token 数
 */
export function getPlannerMaxTokens() {
  return Number(process.env.OPENAI_PLANNER_MAX_TOKENS ?? 1200)
}

/**
 * 获取文件生成阶段的最大 token 数配置
 * @returns 文件生成阶段的最大 token 数
 */
export function getFileMaxTokens() {
  return Number(process.env.OPENAI_FILE_MAX_TOKENS ?? 12000)
}

/**
 * 获取文件续写的最大分段数配置
 * @returns 最大分段数
 */
function getFileMaxChunks() {
  return Number(process.env.OPENAI_FILE_MAX_CHUNKS ?? 4)
}

/**
 * 获取请求超时时间配置
 * @returns 超时时间（毫秒）
 */
function getRequestTimeoutMs() {
  return Number(process.env.OPENAI_REQUEST_TIMEOUT_MS ?? 180000)
}

/**
 * 获取最大重试次数配置
 * @returns 最大重试次数
 */
function getRequestRetries() {
  return Number(process.env.OPENAI_REQUEST_RETRIES ?? 2)
}

/**
 * 计算重试延迟时间，采用指数退避策略
 * @param attempt 当前重试次数
 * @returns 延迟时间（毫秒）
 */
function getRetryDelayMs(attempt: number) {
  return Math.min(3000, 800 * 2 ** attempt)
}

/**
 * 检查是否配置了大模型 API Key
 * @param config 大模型配置
 * @returns 是否有有效的 API Key
 */
export function hasLlmApiKey(config?: LlmConfig) {
  return Boolean(resolveLlmConfig(config).apiKey)
}

/**
 * 解析大模型配置，合并用户配置和环境变量
 * @param config 用户提供的配置
 * @returns 完整的运行时配置
 */
function resolveLlmConfig(config?: LlmConfig) {
  const hasCustomConfig = Boolean(config?.baseUrl?.trim() || config?.apiKey?.trim() || config?.model?.trim())
  return {
    baseUrl: (config?.baseUrl?.trim() || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    apiKey: hasCustomConfig ? config?.apiKey?.trim() ?? '' : process.env.OPENAI_API_KEY || '',
    model: config?.model?.trim() || process.env.OPENAI_MODEL || 'gpt-5-mini'
  }
}

/**
 * 执行实际的 HTTP 请求
 * @param body 请求体
 * @param runtime 运行时配置
 * @returns HTTP 响应对象
 */
async function fetchCompletion(body: Record<string, unknown>, runtime: ReturnType<typeof resolveLlmConfig>) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), getRequestTimeoutMs())
  try {
    if (!runtime.apiKey) throw new Error('未配置大模型 API Key')
    return await fetch(`${runtime.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${runtime.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`大模型请求超时，已等待 ${getRequestTimeoutMs()}ms`)
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * 解析 JSON 响应
 * @param response HTTP 响应对象
 * @returns 解析后的 JSON 对象
 */
async function parseJsonResponse(response: Response) {
  try {
    return await response.json()
  } catch {
    throw new Error('大模型返回了非 JSON 内容，请稍后重试')
  }
}

/**
 * 安全解析流式响应片段，避免解析失败导致整个请求失败
 * @param data JSON 字符串
 * @returns 解析后的 StreamChoice 对象
 */
function safeParseStreamChoice(data: string): StreamChoice {
  try {
    return JSON.parse(data) as StreamChoice
  } catch {
    return {}
  }
}

/**
 * 构建 HTTP 错误消息
 * @param response HTTP 响应对象
 * @returns 格式化的错误消息
 */
async function buildHttpErrorMessage(response: Response) {
  const text = await response.text().catch(() => '')
  const readable = normalizeErrorBody(text)
  const statusHint = response.status === 504
    ? '上游大模型网关超时'
    : response.status === 429
      ? '上游大模型限流'
      : `上游大模型请求失败(${response.status})`
  return readable ? `${statusHint}: ${readable}` : statusHint
}

/**
 * 清理错误响应体，移除 HTML 标签和多余空白
 * @param text 原始响应文本
 * @returns 清理后的可读文本
 */
function normalizeErrorBody(text: string) {
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240)
}

/**
 * 判断 HTTP 状态码是否可重试
 * @param status HTTP 状态码
 * @returns 是否可重试
 */
function isRetryableStatus(status: number) {
  return [408, 429, 500, 502, 503, 504].includes(status)
}

/**
 * 判断错误是否可重试，网关超时和网络抖动短重试，避免偶发 APISIX 504 直接打断生成
 * @param error 错误对象
 * @returns 是否可重试
 */
function isRetryableError(error: unknown) {
  if (!(error instanceof Error)) return false
  return /超时|timeout|network|fetch failed|ECONNRESET|ETIMEDOUT|上游大模型/.test(error.message)
}

/**
 * 延迟函数
 * @param ms 延迟时间（毫秒）
 * @returns Promise
 */
function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 构建续写消息，用于在长度限制中断后继续生成
 * @param messages 原始消息列表
 * @param currentContent 当前已生成的内容
 * @returns 新的消息列表
 */
function buildContinuationMessages(messages: ChatMessage[], currentContent: string): ChatMessage[] {
  return [
    ...messages,
    { role: 'assistant', content: currentContent.slice(-6000) },
    { role: 'user', content: '上一次输出因为长度限制中断。请从中断处继续输出同一个文件的剩余内容，只输出续写内容。' }
  ]
}

/**
 * 从大模型响应中提取 JSON 内容
 * @param content 原始响应内容
 * @returns JSON 字符串
 */
function extractJson(content: string) {
  const trimmed = content.trim()
  // 尝试从代码围栏中提取 JSON
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]) return fenced[1].trim()
  // 尝试从 { 和 } 之间提取
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1)
  throw new Error('大模型没有返回可解析的 JSON')
}

/**
 * 移除 Markdown 代码围栏
 * @param content 原始内容
 * @returns 移除代码围栏后的内容
 */
export function stripCodeFence(content: string) {
  const trimmed = content.trim()
  const fenced = trimmed.match(/^```[a-zA-Z0-9_-]*\s*([\s\S]*?)```$/)
  return fenced?.[1]?.trim() ?? trimmed
}