/**
 * 视觉意图正则表达式，匹配与颜色、背景、主题相关的关键词
 */
const visualIntentPattern = /颜色|背景|主题|配色|渐变|色彩|阴影|background|color|gradient|theme|shadow/i

/**
 * 布局意图正则表达式，匹配与布局、位置、对齐相关的关键词
 */
const layoutIntentPattern = /布局|位置|居中|对齐|间距|宽|高|大小|遮挡|挡住|排列|上下|左右|layout|position|align|center|width|height|margin|padding|gap|flex|grid/i

/**
 * 对齐意图正则表达式，匹配与居中、对齐相关的关键词
 */
const alignmentIntentPattern = /居中|对齐|文本对齐|align|center|text-align/i

/**
 * 排版意图正则表达式，匹配与字号、字体相关的关键词
 */
const typographyIntentPattern = /字号|字体|字重|行高|下划线|斜体|font|line-height|letter-spacing|typography/i

/**
 * 交互意图正则表达式，匹配与交互、点击、函数相关的关键词
 */
const interactionIntentPattern = /交互|点击|切换|弹窗|提交|校验|筛选|搜索|动画|事件|函数|数据|interaction|click|toggle|modal|submit|filter|search|event|function/i

/**
 * 文本意图正则表达式，匹配与文案、文字相关的关键词
 */
const textIntentPattern = /文案|文字|标题|描述|内容|改成|替换为|命名|名称|label|title|text|copy/i

/**
 * 视觉样式属性正则表达式，匹配颜色、背景、边框、阴影等属性
 */
const visualStylePattern = /(?:\b(?:background|background-color|background-image|color|border(?:-\w+)?-color|box-shadow|text-shadow|border-radius|outline-color)|--[\w-]*(?:color|bg|background|text|border|shadow|primary|secondary|accent|success|warning|danger|radius)[\w-]*)\s*:/i

/**
 * 视觉属性匹配正则表达式（带捕获组）
 */
const visualPropertyPattern = /^(\s*(?:(?:background|background-color|background-image|color|border(?:-\w+)?-color|box-shadow|text-shadow|border-radius|outline-color)|--[\w-]*(?:color|bg|background|text|border|shadow|primary|secondary|accent|success|warning|danger|radius)[\w-]*)\s*:\s*)([^;]+)(;?)/i

/**
 * 布局属性匹配正则表达式（带捕获组）
 */
const layoutPropertyPattern = /^(\s*(?:display|position|inset|top|right|bottom|left|z-index|width|min-width|max-width|height|min-height|max-height|margin(?:-\w+)?|padding(?:-\w+)?|gap|row-gap|column-gap|grid(?:-\w+)?|flex(?:-\w+)?|align-items|align-content|align-self|justify-content|justify-items|justify-self|place-items|place-content|float|clear|overflow(?:-\w+)?|transform|translate|scale|rotate|aspect-ratio|object-fit|object-position)\s*:\s*)([^;]+)(;?)/i

/**
 * 对齐属性匹配正则表达式（带捕获组）
 */
const alignmentPropertyPattern = /^(\s*(?:text-align|vertical-align)\s*:\s*)([^;]+)(;?)/i

/**
 * 排版属性匹配正则表达式（带捕获组）
 */
const typographyPropertyPattern = /^(\s*(?:font(?:-\w+)?|line-height|letter-spacing|word-spacing|text-decoration(?:-\w+)?|text-transform|white-space|word-break|overflow-wrap)\s*:\s*)([^;]+)(;?)/i

/**
 * 守卫意图类型，由 getGuardIntent 函数返回
 */
type GuardIntent = ReturnType<typeof getGuardIntent>

/**
 * 编辑守卫函数：迭代只允许修改用户提到的 UI 维度，避免小改动污染整页风格
 * @param path 文件路径
 * @param before 修改前的内容
 * @param after 修改后的内容
 * @param prompt 用户的编辑提示
 * @returns 经过守卫后的内容
 */
export function guardFileEdit(path: string, before: string, after: string, prompt: string) {
  const intent = getGuardIntent(prompt)
  if (path.endsWith('.js')) return intent.interaction || intent.text ? after : before
  const withInlineStyles = path.endsWith('.html') ? restoreInlineStyles(before, after, intent) : after
  const withClasses = path.endsWith('.html') && !intent.ui ? restoreClassAttrs(before, withInlineStyles) : withInlineStyles
  return path.endsWith('.css') || path.endsWith('.html') ? restoreCssDeclarations(before, withClasses, intent) : withClasses
}

/**
 * 从用户提示中提取意图信息
 * @param prompt 用户的编辑提示
 * @returns 意图对象，包含各 UI 维度的布尔值
 */
function getGuardIntent(prompt: string) {
  const visual = visualIntentPattern.test(prompt)
  const layout = layoutIntentPattern.test(prompt)
  const alignment = alignmentIntentPattern.test(prompt)
  const typography = typographyIntentPattern.test(prompt)
  return {
    visual,
    layout,
    alignment,
    typography,
    interaction: interactionIntentPattern.test(prompt),
    text: textIntentPattern.test(prompt),
    ui: visual || layout || alignment || typography
  }
}

/**
 * 恢复内联样式中未授权的声明
 * @param before 修改前的 HTML
 * @param after 修改后的 HTML
 * @param intent 意图对象
 * @returns 恢复后的 HTML
 */
function restoreInlineStyles(before: string, after: string, intent: GuardIntent) {
  const beforeStyles = collectInlineStyles(before)
  const afterCounts = new Map<string, number>()
  const afterTagCounts = new Map<string, number>()
  return after.replace(/<([a-z][\w-]*)([^>]*)>/gi, (tag, tagName, attrs) => {
    const className = attrs.match(/\bclass=["']([^"']+)["']/i)?.[1]
    const style = attrs.match(/\bstyle=["']([^"']*)["']/i)?.[1]
    const tagKey = `${tagName.toLowerCase()}|*`
    const tagIndex = afterTagCounts.get(tagKey) ?? 0
    afterTagCounts.set(tagKey, tagIndex + 1)
    if (!className || !style || !shouldGuardStyle(style, intent)) return tag
    const classKey = `${tagName.toLowerCase()}|${className}`
    const classIndex = afterCounts.get(classKey) ?? 0
    afterCounts.set(classKey, classIndex + 1)
    const previous = beforeStyles.get(`${classKey}|${classIndex}`) ?? beforeStyles.get(`${tagKey}|${tagIndex}`)
    if (!previous || previous === style) return tag
    const guardedStyle = restoreStyleDeclarations(style, previous, intent)
    return tag.replace(/\bstyle=(["'])([^"']*)\1/i, `style=$1${guardedStyle}$1`)
  })
}

/**
 * 从 HTML 中收集所有内联样式
 * @param html HTML 内容
 * @returns 样式映射表（键为标签名|类名|索引，值为样式字符串）
 */
function collectInlineStyles(html: string) {
  const styles = new Map<string, string>()
  const classCounts = new Map<string, number>()
  const tagCounts = new Map<string, number>()
  for (const match of html.matchAll(/<([a-z][\w-]*)([^>]*)>/gi)) {
    const className = match[2].match(/\bclass=["']([^"']+)["']/i)?.[1]
    const style = match[2].match(/\bstyle=["']([^"']*)["']/i)?.[1]
    if (!style) continue
    const tagKey = `${match[1].toLowerCase()}|*`
    const tagIndex = tagCounts.get(tagKey) ?? 0
    tagCounts.set(tagKey, tagIndex + 1)
    styles.set(`${tagKey}|${tagIndex}`, style)
    if (!className) continue
    const classKey = `${match[1].toLowerCase()}|${className}`
    const classIndex = classCounts.get(classKey) ?? 0
    classCounts.set(classKey, classIndex + 1)
    styles.set(`${classKey}|${classIndex}`, style)
  }
  return styles
}

/**
 * 恢复 class 属性值（当用户没有请求 UI 修改时）
 * @param before 修改前的 HTML
 * @param after 修改后的 HTML
 * @returns 恢复后的 HTML
 */
function restoreClassAttrs(before: string, after: string) {
  const beforeClasses = collectClassAttrs(before)
  const afterCounts = new Map<string, number>()
  return after.replace(/<([a-z][\w-]*)([^>]*)>/gi, (tag, tagName, attrs) => {
    const className = attrs.match(/\bclass=["']([^"']+)["']/i)?.[1]
    if (!className) return tag
    const baseKey = tagName.toLowerCase()
    const index = afterCounts.get(baseKey) ?? 0
    afterCounts.set(baseKey, index + 1)
    const previous = beforeClasses.get(`${baseKey}|${index}`)
    return previous ? tag.replace(/\bclass=(["'])([^"']*)\1/i, `class=$1${previous}$1`) : tag
  })
}

/**
 * 从 HTML 中收集所有 class 属性值
 * @param html HTML 内容
 * @returns class 映射表（键为标签名|索引，值为 class 字符串）
 */
function collectClassAttrs(html: string) {
  const classes = new Map<string, string>()
  const counts = new Map<string, number>()
  for (const match of html.matchAll(/<([a-z][\w-]*)([^>]*)>/gi)) {
    const className = match[2].match(/\bclass=["']([^"']+)["']/i)?.[1]
    if (!className) continue
    const baseKey = match[1].toLowerCase()
    const index = counts.get(baseKey) ?? 0
    counts.set(baseKey, index + 1)
    classes.set(`${baseKey}|${index}`, className)
  }
  return classes
}

/**
 * 恢复 CSS 声明中未授权的属性
 * @param before 修改前的 CSS
 * @param after 修改后的 CSS
 * @param intent 意图对象
 * @returns 恢复后的 CSS
 */
function restoreCssDeclarations(before: string, after: string, intent: GuardIntent) {
  const beforeRules = collectCssRules(before)
  const afterCounts = new Map<string, number>()
  return after.replace(/([^{}]+)\{([^{}]*)\}/g, (rule, selector, body) => {
    const key = selector.trim()
    const index = afterCounts.get(key) ?? 0
    afterCounts.set(key, index + 1)
    const previous = beforeRules.get(`${key}|${index}`)
      ?? beforeRules.get(`${key}|*`)
    if (!previous) return rule
    const nextBody = body
      .split(';')
      .map((part: string) => restoreCssDeclaration(part, previous, intent))
      .filter((part: string) => part.trim())
      .join(';')
    return `${selector}{${nextBody}}`
  })
}

/**
 * 从 CSS 中收集所有规则的声明
 * @param css CSS 内容
 * @returns 规则映射表（键为选择器|索引，值为声明映射）
 */
function collectCssRules(css: string) {
  const rules = new Map<string, Map<string, string>>()
  const counts = new Map<string, number>()
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const key = match[1].trim()
    const index = counts.get(key) ?? 0
    counts.set(key, index + 1)
    const declarations = collectVisualDeclarations(match[2])
    rules.set(`${key}|${index}`, declarations)
    if (!rules.has(`${key}|*`)) rules.set(`${key}|*`, declarations)
  }
  return rules
}

/**
 * 收集视觉相关的 CSS 声明
 * @param body CSS 规则体
 * @param intent 意图对象（可选，用于过滤）
 * @returns 声明映射表
 */
function collectVisualDeclarations(body: string, intent?: GuardIntent) {
  const declarations = new Map<string, string>()
  for (const part of body.split(';')) {
    const { declaration } = splitLeadingCssComments(part)
    const match = matchGuardedDeclaration(declaration, intent ?? denyAllIntent)
    if (match) declarations.set(match[1].trim().toLowerCase(), match[0])
  }
  return declarations
}

/**
 * 恢复内联样式声明中未授权的属性
 * @param style 当前样式字符串
 * @param previousStyle 之前的样式字符串
 * @param intent 意图对象
 * @returns 恢复后的样式字符串
 */
function restoreStyleDeclarations(style: string, previousStyle: string, intent: GuardIntent) {
  const previous = collectVisualDeclarations(previousStyle, intent)
  return style
    .split(';')
    .map((part) => restoreInlineDeclaration(part, previous, intent))
    .filter((part) => part.trim())
    .join(';')
}

/**
 * 恢复单个内联样式声明
 * @param part 声明部分
 * @param previous 之前的声明映射
 * @param intent 意图对象
 * @returns 恢复后的声明
 */
function restoreInlineDeclaration(part: string, previous: Map<string, string>, intent: GuardIntent) {
  const { prefix, declaration } = splitLeadingCssComments(part)
  const match = matchGuardedDeclaration(declaration, intent)
  if (!match) return part
  const restored = previous.get(match[1].trim().toLowerCase())
  return restored ? `${prefix}${restored}` : ''
}

/**
 * 恢复单个 CSS 声明
 * @param part 声明部分
 * @param previous 之前的声明映射
 * @param intent 意图对象
 * @returns 恢复后的声明
 */
function restoreCssDeclaration(part: string, previous: Map<string, string>, intent: GuardIntent) {
  const { prefix, declaration } = splitLeadingCssComments(part)
  const match = matchGuardedDeclaration(declaration, intent)
  if (!match) return part
  const restored = previous.get(match[1].trim().toLowerCase())
  return restored ? `${prefix}${restored}` : ''
}

/**
 * 判断样式是否需要被守卫
 * @param style 样式字符串
 * @param intent 意图对象
 * @returns 是否需要守卫
 */
function shouldGuardStyle(style: string, intent: GuardIntent) {
  return Boolean(matchGuardedDeclaration(style, intent)) || visualStylePattern.test(style)
}

/**
 * 匹配需要被守卫的 CSS 声明
 * @param declaration 声明字符串
 * @param intent 意图对象
 * @returns 匹配结果或 undefined
 */
function matchGuardedDeclaration(declaration: string, intent: GuardIntent) {
  if (!intent.visual) {
    const visual = declaration.match(visualPropertyPattern)
    if (visual) return visual
  }
  if (!intent.layout) {
    const layout = declaration.match(layoutPropertyPattern)
    if (layout) return layout
  }
  if (!intent.alignment) {
    const alignment = declaration.match(alignmentPropertyPattern)
    if (alignment) return alignment
  }
  if (!intent.typography) {
    const typography = declaration.match(typographyPropertyPattern)
    if (typography) return typography
  }
  return undefined
}

/**
 * 分离 CSS 声明中的前导注释和实际声明
 * @param part 声明部分
 * @returns 包含前缀（注释）和声明的对象
 */
function splitLeadingCssComments(part: string) {
  const match = part.match(/^(\s*(?:\/\*[\s\S]*?\*\/\s*)+)([\s\S]*)$/)
  return match ? { prefix: match[1], declaration: match[2] } : { prefix: '', declaration: part }
}

/**
 * 拒绝所有意图的常量对象，用于默认过滤
 */
const denyAllIntent = {
  visual: false,
  layout: false,
  alignment: false,
  typography: false,
  interaction: false,
  text: false,
  ui: false
}