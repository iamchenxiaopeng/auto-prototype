# Auto Prototype

一个基于自然语言生成静态交互原型的在线工作台。用户输入需求后，系统调用 OpenAI-compatible 大模型生成多文件 HTML/CSS/JS 原型，支持实时预览、代码流式展示、版本保存、继续迭代、下载和本地预览部署。

## 功能概览

- 自然语言生成静态 HTML 原型
- 多文件输出：`index.html`、CSS、JS 等
- 右侧 iframe 沙箱实时预览
- 右下角文件 tabs，生成时自动切换当前文件
- 流式展示生成代码
- 草稿机制：生成后先进入 `data/temp`，点击保存后才成为正式版本
- 历史项目与版本管理
- 用户隔离：当前 MVP 使用 `x-user-id` 模拟用户
- 项目逻辑删除
- ZIP 下载
- 本地 preview 部署占位
- 迭代时优先局部补丁，减少全量重写
- UI 风格规范 `StyleProfile`：生成和迭代时保持统一风格
- 自动检查：资源缺失、白屏、JS 语法、运行时错误、选择器一致性、按钮样式、风格规则

## 技术栈

前端：

- Vue 3
- Vite
- Tailwind CSS
- lucide-vue-next

后端：

- Node.js
- Express
- TypeScript
- Zod
- JSZip
- OpenAI-compatible Chat Completions API

存储：

- `data/db.json` 保存项目和版本元数据
- `data/projects` 保存正式版本文件
- `data/temp` 保存待确认草稿

## 目录结构

```txt
auto-prototype/
  apps/
    api/
      src/
        index.ts           # Express API 入口
        generator.ts       # 新原型生成流程
        editor.ts          # 迭代与局部补丁流程
        llmClient.ts       # 大模型调用与流式续写
        storage.ts         # 项目、版本、草稿和预览渲染
        validator.ts       # 静态检查与风格检查
        styleProfiles.ts   # UI 风格规范
        types.ts           # 后端类型
      .env.example
    web/
      src/
        App.vue
        api.ts
        runtimeValidation.ts
        components/
          PromptComposer.vue
          PreviewPane.vue
          ProjectSidebar.vue
          VersionList.vue
  data/
    db.json
    projects/
    temp/
  docs/
    tech-sharing.md
```

## 快速开始

安装依赖：

```bash
npm install
```

准备环境变量：

```bash
copy apps\api\.env.example apps\api\.env
```

编辑 `apps/api/.env`：

```bash
PORT=4100
WEB_ORIGIN=http://localhost:5173
OPENAI_API_KEY=
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-5-mini
OPENAI_PLANNER_MAX_TOKENS=1200
OPENAI_FILE_MAX_TOKENS=12000
OPENAI_FILE_MAX_CHUNKS=4
OPENAI_REQUEST_TIMEOUT_MS=360000
PUBLIC_BASE_URL=http://localhost:4100
```

启动开发服务：

```bash
npm run dev
```

访问：

```txt
http://localhost:5173/
```

如果本机浏览器或企业登录环境劫持了 `localhost`，可以尝试：

```txt
http://127.0.0.1:5173/
```

## 常用命令

```bash
npm run dev
npm run dev:api
npm run dev:web
npm run check
npm run build
```

工作区命令：

```bash
npm run typecheck -w apps/api
npm run typecheck -w apps/web
npm run build -w apps/api
npm run build -w apps/web
```

## 环境变量说明

| 变量 | 说明 |
| --- | --- |
| `PORT` | API 服务端口 |
| `WEB_ORIGIN` | 前端地址，用于 CORS |
| `OPENAI_API_KEY` | 大模型 API Key |
| `OPENAI_BASE_URL` | OpenAI-compatible API 地址 |
| `OPENAI_MODEL` | 模型名称 |
| `OPENAI_PLANNER_MAX_TOKENS` | 规划类请求 token 上限 |
| `OPENAI_FILE_MAX_TOKENS` | 单文件生成 token 上限 |
| `OPENAI_FILE_MAX_CHUNKS` | 文件被截断后的最大续写次数 |
| `OPENAI_REQUEST_TIMEOUT_MS` | 大模型请求超时时间 |
| `PUBLIC_BASE_URL` | 部署预览返回的基础地址 |

不要提交包含真实 API Key 的 `.env` 文件。

## 核心流程

### 新建原型

```txt
用户输入需求
  -> 选择 UI 风格
  -> 后端规划文件清单
  -> 逐文件流式生成
  -> 静态检查
  -> 写入 data/temp 草稿
  -> 前端运行时检查
  -> 用户点击保存
  -> 写入正式项目版本
```

### 迭代版本

```txt
用户选择项目版本
  -> 输入修改需求
  -> 沿用项目 StyleProfile
  -> 规划最少编辑文件
  -> 优先生成 oldText/newText 补丁
  -> 补丁失败则回退目标文件重写
  -> 未命中文件保持字节级不变
  -> 生成草稿
  -> 用户确认保存
```

## StyleProfile

`StyleProfile` 用来约束所有生成项目的 UI 风格。它不是一句 prompt，而是一份结构化规范，包含：

- 颜色 token
- 圆角 token
- 间距 token
- 阴影 token
- Element Plus CSS variables
- Tailwind 推荐类和禁用类
- 生成规则
- 校验规则

当前内置两套风格：

- `element-enterprise-clean`：企业后台、CRM、审批、表格和表单密集页面
- `modern-saas-console`：AI 工具、项目管理、轻量 SaaS 控制台

相关文件：

```txt
apps/api/src/styleProfiles.ts
apps/api/src/validator.ts
apps/web/src/components/PromptComposer.vue
```

## 自动检查

服务端静态检查：

- 入口文件检查
- 白屏检查
- 本地资源引用检查
- CSS 选择器一致性
- JS 选择器一致性
- 按钮样式覆盖
- StyleProfile 禁用类检查
- 颜色 token 检查
- 圆角 token 检查
- JS 语法检查

前端运行时检查：

- `console.error`
- window error
- unhandled rejection
- 资源加载失败
- iframe 运行后白屏

## API 摘要

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/health` | 健康检查 |
| `GET` | `/api/style-profiles` | 获取 UI 风格规范 |
| `GET` | `/api/projects` | 获取当前用户项目 |
| `POST` | `/api/projects/stream` | 流式生成新原型草稿 |
| `POST` | `/api/projects/:projectId/generate/stream` | 流式迭代生成草稿 |
| `GET` | `/api/drafts/:draftId/preview` | 草稿预览 |
| `POST` | `/api/drafts/:draftId/save` | 保存草稿为正式版本 |
| `GET` | `/api/projects/:projectId/versions/:versionId/preview` | 正式版本预览 |
| `GET` | `/api/projects/:projectId/versions/:versionId/download` | 下载版本 ZIP |
| `POST` | `/api/projects/:projectId/versions/:versionId/deploy` | 生成本地预览部署地址 |
| `DELETE` | `/api/projects/:projectId` | 逻辑删除项目 |

## 当前限制

- 本地 JSON 存储仅适合 MVP，不适合多人生产环境
- 用户身份目前通过 `x-user-id` 模拟
- 部署功能当前是 local preview 占位
- StyleProfile 校验仍是启发式规则，不等价于完整视觉回归
- 生成内容是静态原型，不接真实业务接口

## 后续计划

- 接入真实用户认证
- 使用 PostgreSQL 替代本地 JSON
- 使用对象存储保存生成文件
- 部署接入 Vercel、Cloudflare Pages 或内部静态托管
- 检查失败后支持一键自动修复
- 增加文件 diff 展示
- 增加截图对比和视觉回归
- 将生成、检查、修复演进为更完整的 Agent 工作流

## 技术分享文档

更完整的开发过程、问题复盘和解决方案见：

[docs/tech-sharing.md](docs/tech-sharing.md)

