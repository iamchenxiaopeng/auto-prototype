import { ref } from 'vue'
import type { LlmConfig } from '../types'

const storageKey = 'auto-prototype-llm-config'

export function useLlmConfig() {
  const llmConfig = ref<LlmConfig>(loadLlmConfig())

  function activeLlmConfig() {
    return llmConfig.value.apiKey ? llmConfig.value : undefined
  }

  function saveLlmConfig(config: LlmConfig) {
    llmConfig.value = config
    localStorage.setItem(storageKey, JSON.stringify(config))
  }

  return { llmConfig, activeLlmConfig, saveLlmConfig }
}

function loadLlmConfig(): LlmConfig {
  try {
    return JSON.parse(localStorage.getItem(storageKey) || '{}') as LlmConfig
  } catch {
    return {}
  }
}
