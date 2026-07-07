# 在线原型生成工具技术分享

## 1. 项目背景

这个项目要做的是一个在线原型生成工具：用户输入自然语言，系统调用大模型生成可交互的静态 HTML 原型。用户可以实时预览、查看生成代码、继续迭代、保存版本、下载文件，并最终一键部署成可访问 URL。

原型只模拟前端交互，不接真实业务数据流转。它的定位更像产品、设计、前端之间的快速协作工作台。

技术栈：

- 前端：Vue 3、Vite、Tailwind CSS、lucide-vue-next
- 后端：Node.js、Express、TypeScript
- 模型：OpenAI-compatible Chat Completions API，支持自定义 `OPENAI_BASE_URL`
- 存储：本地 JSON 与文件目录，后续可替换为数据库和对象存储

## 2. 已实现功能

- 自然语言生成多文件静态原型
- 支持 `index.html`、CSS、JS 等多文件输出
- iframe 实时预览
- 右下角代码 tabs，生成时自动切换当前文件
- 流式显示生成代码
- 历史项目列表与版本切换
- 项目逻辑删除
- 生成后先进入 temp 草稿，点击“保存”才成为正式版本
- 下载 zip
- 本地 preview 部署占位
- 部署成功后展示“复制地址 / 点击预览”
- 生成中步骤进度：分析需求、规划文件、生成代码、检查修复、生成草稿
- UI 风格规范 `StyleProfile`，生成和迭代时保持统一风格
- 自动检查 JS 错误、资源缺失、白屏、选择器不匹配、按钮样式缺失、风格漂移
- 生成后自动做风格修复，统一颜色、圆角、风格标记
- 迭代时优先局部补丁，减少全量重写

## 3. 总体架构

```mermaid
flowchart LR
  U["用户输入需求"] --> Web["Vue 工作台"]
  Web --> API["Express API"]
  API --> LLM["大模型服务"]
  LLM --> API
  API --> Temp["data/temp 草稿"]
  API --> DB["data/db.json"]
  API --> Files["data/projects 版本文件"]
  Web --> Preview["iframe 预览"]
  Web --> Check["浏览器运行时检查"]
```

后端负责模型调用、生成流程、草稿/版本存储、预览渲染、静态检查。前端负责流式消费、代码展示、iframe 预览、保存草稿和运行时检查。

现在生成链路里还增加了一个生成后处理层：

```mermaid
flowchart LR
  Raw["模型原始文件"] --> Repair["StyleRepair 风格修复"]
  Repair --> Validate["静态校验"]
  Validate --> Draft["写入 temp 草稿"]
  Draft --> Preview["iframe 预览"]
```

这层的目标不是替代模型，而是把模型容易跑偏的部分做成确定性工程规则，例如补充风格标记、修正外来颜色、裁剪错误拼接的 HTML 内容。

## 4. 生成流程设计

生成新项目时，不是让模型一次性吐出所有内容，而是先规划文件清单，再逐个文件生成。

为什么这么做：

- 前端可以提前拿到文件列表并创建 tabs
- 逐文件生成更容易流式展示
- CSS/JS 可以参考已生成的 HTML，减少选择器不一致
- 单个文件被截断时可以做续写

核心代码：

```ts
export async function* streamPrototype(input: GenerateInput) {
  const manifest = normalizeManifest(
    await requestJson(buildManifestMessages(input), manifestSchema, getPlannerMaxTokens())
  )
  yield { type: 'manifest', summary: manifest.summary, files: manifest.files }

  const files: GeneratedFile[] = []
  for (const file of manifest.files) {
    let content = ''
    yield { type: 'file_start', path: file.path }
    for await (const event of streamTextWithContinuation(buildFileMessages(input, manifest, file, files), getFileMaxTokens())) {
      if (event.type === 'delta') {
        content += event.delta
        yield { type: 'file_delta', path: file.path, delta: event.delta }
      }
      if (event.type === 'complete') content = event.content
    }
    files.push({ path: file.path, content })
    yield { type: 'file_complete', file: { path: file.path, content } }
  }
}
```

前端按事件更新代码区：

```ts
function handleStreamEvent(event: StreamEvent) {
  if (event.type === 'manifest') {
    streamingFiles.value = event.files.map((file) => ({ path: file.path, content: '' }))
    activeFilePath.value = streamingFiles.value[0]?.path
  }
  if (event.type === 'file_start') {
    generatingPath.value = event.path
    activeFilePath.value = event.path
  }
  if (event.type === 'file_delta') appendStreamingCode(event.path, event.delta)
  if (event.type === 'file_complete') replaceStreamingFile(event.file)
}
```

后来发现“开始生成”阶段也可能很慢，因为模型要先返回文件清单。如果这段时间前端没有任何变化，用户会误以为系统卡住。

解决方式是在流式连接建立后立即返回阶段事件：

```ts
writeStreamEvent(res, { type: 'stage', stage: 'planning', message: '正在分析需求并规划文件' })
```

前端维护 `generationStage`，只在 `loading` 时显示步骤卡片：

```vue
<GenerationSteps
  v-if="loading"
  :stage="generationStage"
  :loading="loading"
  :files-count="currentFiles.length"
  :generating-path="generatingPath"
/>
```

这样步骤功能只承担“生成过程反馈”，生成完成后自动隐藏，不占用左侧空间。

## 5. 自定义模型地址

项目支持 OpenAI-compatible 模型服务，模型网关不写死。

```bash
OPENAI_BASE_URL=https://your-gateway.example.com/v1
OPENAI_API_KEY=***
OPENAI_MODEL=your-model-name
```

核心代码：

```ts
function getBaseUrl() {
  return (process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '')
}

async function postCompletion(messages: ChatMessage[], maxTokens: number, jsonMode: boolean, stream: boolean) {
  return fetch(`${getBaseUrl()}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL,
      messages,
      max_tokens: maxTokens,
      stream
    })
  })
}
```

这样可以接企业内部网关、私有模型、云厂商模型服务，只要协议兼容即可。

## 6. 草稿与保存机制

早期版本是生成完成后直接保存。后来发现这样会污染历史版本：用户还没确认，失败结果也可能入库。

现在的流程是：

1. 生成或迭代完成后写入 `data/temp/<userId>/<draftId>/`
2. 前端展示“保存”按钮
3. 用户点击保存后，才写入正式项目版本

核心代码：

```ts
export async function createDraft(payload: Omit<PrototypeDraft, 'id' | 'createdAt'>) {
  const draft = { ...payload, id: nanoid(), createdAt: new Date().toISOString() }
  await writeDraft(draft)
  return draft
}

export async function saveDraft(userId: string, draftId: string) {
  const draft = await getDraft(userId, draftId)
  const project = draft.projectId
    ? await getProject(userId, draft.projectId)
    : await createProject(userId, draft.name ?? draft.prompt.slice(0, 28))

  const version = await addVersion(userId, project.id, {
    prompt: draft.prompt,
    summary: draft.summary,
    files: draft.files
  })
  return { project: await getProject(userId, project.id), version }
}
```

这个设计把模型输出的不确定性隔离在草稿层，正式版本只保存用户确认过的结果。

## 7. 局部迭代方案

用户经常只做很小的修改，例如“把按钮改成蓝色”或“新增一个清空未完成按钮”。如果每次都让模型重写整个项目，会带来无关变更和回归风险。

现在迭代采用三段式：

1. 规划最少要编辑哪些文件
2. 优先生成 `oldText/newText` 补丁
3. 补丁失败时才回退为目标文件完整重写

核心代码：

```ts
export async function* streamEditPrototype(input: EditInput) {
  const plan = normalizeEditPlan(
    await requestJson(buildEditPlanMessages(input), editPlanSchema, getPlannerMaxTokens()),
    input.files,
    input.prompt
  )

  yield {
    type: 'manifest',
    summary: plan.summary,
    files: plan.filesToEdit.map((file) => ({ path: file.path, purpose: file.reason }))
  }

  const editedFiles: GeneratedFile[] = []
  for (const target of plan.filesToEdit) {
    yield { type: 'file_start', path: target.path }
    const patchedFile = await tryPatchFile(input, plan, target.path)
    if (patchedFile) {
      for await (const delta of streamStaticText(patchedFile.content)) {
        yield { type: 'file_delta', path: target.path, delta }
      }
      editedFiles.push(patchedFile)
      continue
    }
  }

  yield { type: 'done', result: { summary: plan.summary, files: mergeFiles(input.files, editedFiles) } }
}
```

新增 UI 小功能时，如果改了 `index.html` 但没有选中 CSS，会自动补上 `styles.css`：

```ts
function ensureStyleEditForNewUi(filesToEdit: EditPlan['filesToEdit'], existingPaths: Set<string>, prompt: string) {
  const editsHtml = filesToEdit.some((file) => file.path === 'index.html')
  const editsCss = filesToEdit.some((file) => file.path.endsWith('.css'))
  const addsUi = /新增|添加|加一个|增加/.test(prompt) && /按钮|功能|操作|入口/.test(prompt)
  if (!addsUi || !editsHtml || editsCss || !existingPaths.has('styles.css')) return filesToEdit
  return [...filesToEdit, { path: 'styles.css', reason: '新增页面元素需要补齐按钮或区域样式' }]
}
```

## 8. 流式与补丁模式的矛盾

补丁模式稳定，但它有一个体验问题：模型先返回 JSON 补丁，前端可能等到最后才看到结果，看起来“流式消失了”。

解决方式是：补丁应用后再按块发出 `file_delta`。

```ts
async function* streamStaticText(content: string) {
  for (let index = 0; index < content.length; index += 320) {
    yield content.slice(index, index + 320)
    await new Promise((resolve) => setTimeout(resolve, 8))
  }
}
```

这个方案保留了局部补丁的稳定性，也恢复了用户感知上的流式反馈。

## 9. 模型截断处理

复杂原型可能单个 JS 文件就很长，不能只靠“限制输出长度”解决。

当前做法是检测 `finish_reason === 'length'` 后继续续写：

```ts
export async function* streamTextWithContinuation(messages: ChatMessage[], maxTokens: number) {
  let content = ''
  let finishReason = yield* streamCompletion(messages, maxTokens, (delta) => {
    content += delta
  })

  for (let index = 1; finishReason === 'length' && index < getFileMaxChunks(); index += 1) {
    finishReason = yield* streamCompletion(buildContinuationMessages(messages, content), maxTokens, (delta) => {
      content += delta
    })
  }

  yield { type: 'complete', content: stripCodeFence(content) }
}
```

这样可以支持更复杂的多文件原型，而不是让模型被迫输出简化版本。

## 10. 自动检查体系

生成完成后会做两类检查。

服务端静态检查：

- `index.html` 是否存在
- 页面是否可能白屏
- 本地资源引用是否缺失
- JS 语法是否正确
- CSS 选择器是否匹配 HTML/JS
- JS 查询的 DOM 是否存在
- 按钮是否有样式覆盖
- 是否声明当前 `StyleProfile`
- 是否使用当前风格 token
- 是否出现外来高饱和品牌色
- 圆角是否超过规范

核心代码：

```ts
export function validatePrototype(files: GeneratedFile[], styleProfile?: StyleProfile): PrototypeValidation {
  const checks = [
    checkIndex(files),
    checkBlank(files),
    checkLocalResources(files),
    checkCssSelectors(files),
    checkScriptSelectors(files),
    checkButtonStyleCoverage(files),
    ...checkStyleProfile(files, styleProfile),
    ...checkJavaScriptSyntax(files)
  ]
  return { status: reduceStatus(checks), checks }
}
```

浏览器运行时检查：

- `console.error`
- window error
- unhandled rejection
- 资源加载失败
- iframe 运行后是否白屏

```ts
export async function runRuntimeValidation(previewUrl: string, base: PrototypeValidation) {
  const html = await fetch(previewUrl).then((response) => response.text())
  const result = await inspectInHiddenFrame(injectRuntimeProbe(html))
  const runtimeErrors = result.consoleErrors.concat(result.runtimeErrors)
  return {
    status: reduceStatus(checks),
    checks: [
      ...base.checks,
      { name: '运行时 JS', status: runtimeErrors.length ? 'failed' : 'passed', message: '运行时检查结果' },
      { name: '运行时资源', status: result.resourceErrors.length ? 'failed' : 'passed', message: '资源加载结果' },
      { name: '运行时白屏', status: result.blank ? 'failed' : 'passed', message: '白屏检查结果' }
    ]
  }
}
```

为什么要前后端都检查：服务端适合做结构和语法检查，浏览器才能发现真实运行错误、资源失败和白屏。

## 11. UI 风格统一方案

为了让不同项目、不同版本、不同组件保持统一视觉，系统引入了 `StyleProfile`。

它不是一句简单 prompt，而是一份结构化 UI 规范：

- 颜色 token：主色、成功色、警告色、危险色、页面背景、文本色、边框色
- 圆角 token：控件、卡片、弹窗
- 间距 token：页面 padding、区块 gap、控件高度
- 阴影 token：面板、下拉层
- Element Plus CSS Variables
- Tailwind 推荐类和禁用类
- 生成规则和校验规则

核心思路：

1. 生成前：把 StyleProfile 注入 prompt，要求模型使用当前规范。
2. 生成后：用 `styleRepair` 做确定性修复。
3. 保存前：用 `validator` 检查是否仍然存在风格漂移。
4. 迭代时：项目风格锁定，默认沿用已有 `styleProfileId`。

核心代码：

```ts
export function buildStylePrompt(profile: StyleProfile) {
  return [
    `UI 风格规范：${profile.name}`,
    `风格标记：index.html 的 html 或 body 必须包含 data-style-profile="${profile.id}"。`,
    `颜色 token：${JSON.stringify(profile.tokens.colors)}`,
    `圆角 token：${JSON.stringify(profile.tokens.radius)}`,
    `CSS 变量：${JSON.stringify(buildPrototypeCssVars(profile))}`,
    'CSS 优先使用 var(--proto-*) 或 var(--el-*) 变量；确需写死颜色时只能使用颜色 token 中的值。'
  ].join('\n')
}
```

生成后统一走 `finalizeStyleProfile`：

```ts
export function finalizeStyleProfile(files: GeneratedFile[], profile: StyleProfile) {
  const repairedFiles = repairStyleProfile(files, profile)
  const validation = validatePrototype(repairedFiles, profile)
  return { files: repairedFiles, validation }
}
```

`styleRepair` 主要做四类修复：

- 补 `data-style-profile`
- 将外来高饱和品牌色映射回当前 token
- 将过大圆角压回规范
- 裁剪模型错误拼接到 `index.html` 前后位置的 CSS/JS 内容

示例：

```ts
function mapSemanticColor(rgb: Rgb, profile: StyleProfile) {
  const hue = rgbToHue(rgb)
  if (hue >= 20 && hue < 70) return 'var(--proto-color-warning)'
  if (hue >= 70 && hue < 165) return 'var(--proto-color-success)'
  if (hue >= 345 || hue < 20) return 'var(--proto-color-danger)'
  return 'var(--proto-color-primary)'
}
```

这个方案的价值是：模型负责“创造结构和内容”，系统负责“守住规范边界”。如果完全依赖 prompt，模型偶尔仍会混入 Ant Design 蓝、紫粉渐变、大圆角等另一套风格；如果有生成后修复和校验，风格一致性会稳定很多。

## 12. 遇到的问题与解决方案

### 12.1 自定义模型地址

问题：只能调用默认模型地址，无法接企业内部网关。

解决：抽出 `OPENAI_BASE_URL`、`OPENAI_MODEL`、`OPENAI_API_KEY`，统一封装在 `llmClient.ts`。

### 12.2 流式代码不可见

问题：生成时用户看不到右下角代码实时变化。

解决：后端输出 NDJSON 事件，前端按 `manifest`、`file_start`、`file_delta`、`file_complete` 更新 tabs。

### 12.3 小修改全量重写

问题：只改按钮颜色，也可能重写所有文件。

解决：引入编辑规划器和补丁生成器，未命中文件保持字节级不变。

### 12.4 草稿直接入库

问题：生成结果未确认就进入历史版本。

解决：先写入 `data/temp`，用户点击保存才写入正式版本。

### 12.5 新增按钮样式不生效

问题：“清空未完成”按钮功能存在，但样式没有生效。

根因：HTML/JS 新增了按钮，但 CSS 没有补对应样式，或者 selector 命名不一致。

解决：

- 修复当前版本 CSS
- 增加 CSS/JS 选择器一致性检查
- 增加按钮样式覆盖检查
- 新增 UI 功能时自动把 `styles.css` 纳入编辑计划

### 12.6 补丁模式下流式消失

问题：patch JSON 返回后一次性展示，看起来没有流式。

解决：补丁应用后的完整文件按块重新发 `file_delta`。

### 12.7 生成开始阶段太慢，用户无感知

问题：点击“生成原型”后，模型需要先规划文件清单。这个阶段还没有 `manifest` 和 `file_delta`，用户看不到任何进展，容易认为系统卡住。

解决：

- 后端在流式连接建立后立即发送 `stage: planning`
- 后续在规划文件、生成代码、检查修复、草稿完成时发送阶段事件
- 前端新增 `GenerationSteps`，只在 `loading` 时显示
- 生成完成后自动隐藏步骤卡片，避免占用左侧空间

核心代码：

```ts
prepareStream(res)
writeStreamEvent(res, { type: 'stage', stage: 'planning', message: '正在分析需求并规划文件' })
```

### 12.8 StyleProfile 修复导致预览出现裸 CSS

问题：预览区域顶部出现 `:root{--proto-color-primary:...}` 这类不明代码。

根因：自动风格修复器为了补 CSS token，在 `index.html` 没有 `<style>` 标签时，直接把 `:root{...}` 拼到 HTML 开头。浏览器会把这段内容当作普通文本渲染。

解决：

- 对 `index.html` 做文档边界归一化，只从 `<!DOCTYPE` 或 `<html>` 开始保留
- 如果要给 HTML 补 token 变量，必须插入 `<style>...</style>` 或放入 `</head>` 前
- 如果模型把 CSS/JS 串到 `</html>` 后面，自动裁剪掉

核心代码：

```ts
function normalizeHtmlDocument(html: string) {
  const startIndex = findHtmlStart(html)
  const endIndex = html.toLowerCase().lastIndexOf('</html>')
  const start = startIndex >= 0 ? startIndex : 0
  const end = endIndex >= 0 ? endIndex + '</html>'.length : html.length
  return html.slice(start, end).trim()
}

function ensureTokenVariableBlock(content: string, profile: StyleProfile, htmlFile: boolean) {
  const block = `:root{${vars}}\n`
  if (!htmlFile) return `${block}${content}`
  const styleTag = `<style>${block}</style>`
  return content.includes('</head>') ? content.replace('</head>', `${styleTag}\n</head>`) : `${styleTag}\n${content}`
}
```

这次问题的经验是：后处理不能只关心“文本替换正确”，还要符合 HTML 语义位置，否则修复器本身也会制造可见错误。

### 12.9 `index.html` 混入 CSS/JS，右侧预览显示代码

问题：模型明明生成了三文件，但 `index.html` 末尾又附带了 `styles.css` 或 `script.js` 的内容，预览里就会看到代码。

根因：大模型在长输出或多文件上下文里，偶尔会把多个文件内容串在一起。

解决：

- prompt 中强调“本轮只输出一个文件”
- 后处理增加 `</html>` 后内容裁剪
- 本地资源渲染时仍以独立文件为准，把 CSS/JS 由预览渲染器注入

核心代码：

```ts
function trimHtmlAfterDocumentEnd(html: string) {
  const endIndex = html.toLowerCase().lastIndexOf('</html>')
  return endIndex >= 0 ? html.slice(0, endIndex + '</html>'.length).trim() : html
}
```

后续版本进一步合并为 `normalizeHtmlDocument`，同时处理“前面混入 CSS”和“后面混入 CSS/JS”两种情况。

### 12.10 JS 选择器误报：动态生成的 class 不在静态 HTML 中

问题：校验显示 `JS 选择器失败：.btn-edit`，但实际页面按钮是通过 JS `innerHTML` 动态生成的。

根因：最初的校验器只读取 `index.html` 里的静态 class/id，没有识别 JS 动态创建 DOM 的 class。

解决：校验器新增动态 class 收集逻辑，识别：

- `innerHTML` 中的 `class="..."`
- `element.className = '...'`
- `element.classList.add('...')`

核心代码：

```ts
function collectDynamicClasses(scriptText: string) {
  const classes = new Set<string>()
  for (const value of extractMatches(scriptText, /\bclass=["']([^"']+)["']/gi, 1)) addClassTokens(classes, value)
  for (const value of extractMatches(scriptText, /\.className\s*=\s*['"`]([^'"`]+)['"`]/g, 1)) addClassTokens(classes, value)
  return classes
}
```

这个问题说明：静态检查不能太死板。对于原型生成工具，JS 动态渲染表格行、按钮、标签是常见写法，校验规则要覆盖这种正常模式。

### 12.11 自动颜色修复误伤 CSS 选择器

问题：自动风格修复时，曾把 `#add-btn` 里的 `#add` 误认为十六进制颜色，导致 CSS 选择器被破坏。

根因：颜色匹配正则过宽，`#[0-9a-fA-F]{3,8}\b` 会把部分 CSS id 当颜色。

解决：十六进制颜色必须匹配 3/6/8 位，并且后面不能继续跟字母、数字、下划线或短横线。

```ts
const hexColorPattern = /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?(?![\w-])/g
```

这个问题的经验是：做“自动修复”比做“自动检查”风险更高。修复器必须非常保守，宁可少修，也不能破坏原有选择器和结构。

### 12.12 部署地址展示太长，影响左侧布局

问题：部署成功后直接显示完整 URL，左侧提示区域容易被撑开，信息层级也不清晰。

解决：

- 新增 `DeploymentNotice`
- 文案固定为“部署地址已生成”
- 下方提供两个明确动作：`复制地址`、`点击预览`

核心交互：

```vue
<DeploymentNotice
  v-if="deploymentUrl && !draftId"
  :url="deploymentUrl"
  @copy="copyDeploymentUrl"
  @preview="previewDeploymentUrl"
/>
```

这样部署结果从“长文本提示”变成“状态 + 操作”，更适合左侧窄栏布局。

## 13. 后续优化方向

短期：

- 检查失败时禁止保存或要求二次确认
- 增加“一键自动修复”
- UI 展示文件 diff
- 检查结果定位到具体文件、选择器和行号

中期：

- PostgreSQL 替代本地 JSON
- S3、MinIO 或内部对象存储保存生成文件
- 接入真实用户认证
- 接入 Vercel、Cloudflare Pages 或内部静态托管

长期：

- 做成真正的代码 Agent：规划、编辑、运行检查、自修复
- 支持 Vue/React 项目级原型
- 支持设计系统和品牌规范
- 支持视觉回归截图对比
- 支持自动 E2E 测试生成结果

## 14. 总结

这个项目的难点不是“调用大模型生成 HTML”，而是把模型输出变成一个可用、可保存、可预览、可迭代、可检查的工程化产品。

当前系统围绕大模型的不确定性建立了一套闭环：

- 生成前先规划
- 生成中有流式反馈
- 生成后进入草稿
- 保存前自动检查
- 迭代时尽量局部补丁
- 出错后通过校验体系定位问题

这也是 AI 应用落地时最关键的经验：模型能力只是起点，产品化闭环才决定系统是否真的可用。
