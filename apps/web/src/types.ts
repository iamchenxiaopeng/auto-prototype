export type GeneratedFile = {
  path: string
  content: string
}

export type ProjectVersion = {
  id: string
  projectId: string
  prompt: string
  summary: string
  files: GeneratedFile[]
  styleProfileId?: string
  styleSnapshot?: StyleProfile
  createdAt: string
  deploymentUrl?: string
}

export type Project = {
  id: string
  userId: string
  name: string
  styleProfileId?: string
  currentVersionId?: string
  createdAt: string
  updatedAt: string
  deletedAt?: string
  versions: ProjectVersion[]
}

export type PrototypeValidation = {
  status: 'passed' | 'warning' | 'failed'
  checks: Array<{
    name: string
    status: 'passed' | 'warning' | 'failed'
    message: string
  }>
}

export type PrototypeDraft = {
  id: string
  name?: string
  projectId?: string
  baseVersionId?: string
  styleProfileId?: string
  styleSnapshot?: StyleProfile
  prompt: string
  summary: string
  files: GeneratedFile[]
  validation: PrototypeValidation
  createdAt: string
}

export type LlmConfig = {
  baseUrl?: string
  apiKey?: string
  model?: string
}

export type StyleProfile = {
  id: string
  name: string
  description: string
  tokens: {
    colors: Record<string, string>
    radius: Record<string, string>
    spacing: Record<string, string>
    shadow: Record<string, string>
  }
  elementPlus: { cssVars: Record<string, string>; componentRules: string[] }
  tailwind: { preferredClasses: string[]; forbiddenClasses: string[] }
  generationRules: string[]
  validationRules: string[]
}
