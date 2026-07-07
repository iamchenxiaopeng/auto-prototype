/**
 * 生成文件类型定义，用于表示由 AI 生成的单个文件
 */
export type GeneratedFile = {
  /** 文件路径，相对于项目根目录 */
  path: string
  /** 文件内容 */
  content: string
}

/**
 * 项目版本类型定义，表示项目的一个快照版本
 */
export type ProjectVersion = {
  /** 版本唯一标识符 */
  id: string
  /** 所属项目 ID */
  projectId: string
  /** 生成该版本时使用的用户提示词 */
  prompt: string
  /** 版本内容的一句话摘要 */
  summary: string
  /** 版本包含的所有生成文件 */
  files: GeneratedFile[]
  /** 关联的风格配置文件 ID */
  styleProfileId?: string
  /** 生成时的风格配置快照，用于历史版本的一致性展示 */
  styleSnapshot?: StyleProfile
  /** 版本创建时间 */
  createdAt: string
  /** 部署后的访问 URL */
  deploymentUrl?: string
}

/**
 * 项目类型定义，表示一个完整的原型项目
 */
export type Project = {
  /** 项目唯一标识符 */
  id: string
  /** 项目所属用户 ID */
  userId: string
  /** 项目名称 */
  name: string
  /** 项目级别的风格配置文件 ID */
  styleProfileId?: string
  /** 当前活跃版本 ID */
  currentVersionId?: string
  /** 项目创建时间 */
  createdAt: string
  /** 项目最后更新时间 */
  updatedAt: string
  /** 软删除时间（标记删除但不实际删除） */
  deletedAt?: string
  /** 项目的所有版本列表 */
  versions: ProjectVersion[]
}

/**
 * 单个校验检查项的结果
 */
export type ValidationCheck = {
  /** 检查项名称 */
  name: string
  /** 检查状态：通过、警告、失败 */
  status: 'passed' | 'warning' | 'failed'
  /** 检查结果描述信息 */
  message: string
}

/**
 * 原型校验的整体结果
 */
export type PrototypeValidation = {
  /** 整体校验状态 */
  status: 'passed' | 'warning' | 'failed'
  /** 所有检查项的详细结果 */
  checks: ValidationCheck[]
}

/**
 * 原型草稿类型定义，表示生成过程中的临时状态
 */
export type PrototypeDraft = {
  /** 草稿唯一标识符 */
  id: string
  /** 草稿所属用户 ID */
  userId: string
  /** 草稿名称 */
  name?: string
  /** 关联的项目 ID（如果有的话） */
  projectId?: string
  /** 基于的基础版本 ID */
  baseVersionId?: string
  /** 风格配置文件 ID */
  styleProfileId?: string
  /** 生成时的风格配置快照 */
  styleSnapshot?: StyleProfile
  /** 生成草稿时使用的用户提示词 */
  prompt: string
  /** 草稿内容的一句话摘要 */
  summary: string
  /** 草稿包含的所有生成文件 */
  files: GeneratedFile[]
  /** 草稿的校验结果 */
  validation: PrototypeValidation
  /** 草稿创建时间 */
  createdAt: string
}

/**
 * 大模型配置类型定义
 */
export type LlmConfig = {
  /** 大模型 API 基础 URL */
  baseUrl?: string
  /** 大模型 API Key */
  apiKey?: string
  /** 使用的模型名称 */
  model?: string
}

/**
 * 数据库整体结构类型定义
 */
export type DatabaseShape = {
  /** 所有项目列表 */
  projects: Project[]
}

/**
 * 风格配置文件类型定义，用于规范 UI 设计风格
 */
export type StyleProfile = {
  /** 风格配置唯一标识符 */
  id: string
  /** 风格配置名称 */
  name: string
  /** 风格配置描述，说明适用场景 */
  description: string
  /** 设计 token，包含颜色、圆角、间距、阴影等基础设计变量 */
  tokens: {
    /** 颜色 token，如主色、成功色、警告色等 */
    colors: Record<string, string>
    /** 圆角 token，如控件圆角、卡片圆角等 */
    radius: Record<string, string>
    /** 间距 token，如页面内边距、区块间距等 */
    spacing: Record<string, string>
    /** 阴影 token，如面板阴影、下拉菜单阴影等 */
    shadow: Record<string, string>
  }
  /** Element Plus 组件库相关配置 */
  elementPlus: {
    /** Element Plus CSS 变量覆盖 */
    cssVars: Record<string, string>
    /** Element Plus 组件使用规则 */
    componentRules: string[]
  }
  /** Tailwind CSS 工具类配置 */
  tailwind: {
    /** 推荐使用的 Tailwind 类 */
    preferredClasses: string[]
    /** 禁止使用的 Tailwind 类 */
    forbiddenClasses: string[]
  }
  /** 生成规则，指导 AI 生成符合风格的代码 */
  generationRules: string[]
  /** 校验规则，用于验证生成的代码是否符合风格要求 */
  validationRules: string[]
}