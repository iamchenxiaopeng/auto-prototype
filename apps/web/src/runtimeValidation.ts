import type { PrototypeValidation } from './types'

// 生成完成后在浏览器沙箱里复跑一次，用真实 DOM 状态补齐服务端静态检查。
export async function runRuntimeValidation(previewUrl: string, base: PrototypeValidation): Promise<PrototypeValidation> {
  const html = await fetch(previewUrl).then((response) => response.text())
  const result = await inspectInHiddenFrame(injectRuntimeProbe(html))
  const runtimeErrors = result.consoleErrors.concat(result.runtimeErrors)
  const checks = [
    ...base.checks,
    {
      name: '运行时 JS',
      status: runtimeErrors.length ? ('failed' as const) : ('passed' as const),
      message: runtimeErrors.length ? runtimeErrors.slice(0, 3).join('；') : '未捕获到 console error 或运行时异常'
    },
    {
      name: '运行时资源',
      status: result.resourceErrors.length ? ('failed' as const) : ('passed' as const),
      message: result.resourceErrors.length ? result.resourceErrors.slice(0, 3).join('；') : '未捕获到资源加载失败'
    },
    {
      name: '运行时白屏',
      status: result.blank ? ('failed' as const) : ('passed' as const),
      message: result.blank ? 'iframe 运行后页面可能为空白' : 'iframe 运行后存在可见内容'
    }
  ]
  return { status: reduceStatus(checks), checks }
}

// 探针只记录错误，不再透传到主控制台，避免隐藏校验制造噪声。
function injectRuntimeProbe(html: string) {
  const probe = `<script>
window.__prototypeConsoleErrors = [];
window.__prototypeRuntimeErrors = [];
window.__prototypeResourceErrors = [];
(function(){
  function push(target, message){ target.push(String(message)); }
  console.error = function(){ push(window.__prototypeConsoleErrors, Array.from(arguments).join(' ')); };
  window.addEventListener('error', function(event){
    if (event.target && event.target !== window) {
      push(window.__prototypeResourceErrors, '资源加载失败: ' + (event.target.src || event.target.href || event.target.tagName));
      event.preventDefault();
      return;
    }
    push(window.__prototypeRuntimeErrors, event.message || '运行时错误');
    event.preventDefault();
  }, true);
  window.addEventListener('unhandledrejection', function(event){
    push(window.__prototypeRuntimeErrors, event.reason && event.reason.message || event.reason || '未处理 Promise 错误');
    event.preventDefault();
  });
})();
</script>`
  return html.includes('<head>') ? html.replace('<head>', `<head>${probe}`) : `${probe}${html}`
}

// 使用 srcdoc 隐藏 iframe 检查白屏、资源加载和脚本执行结果。
function inspectInHiddenFrame(html: string) {
  return new Promise<{
    consoleErrors: string[]
    runtimeErrors: string[]
    resourceErrors: string[]
    blank: boolean
  }>((resolve) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')
    frame.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;'
    document.body.appendChild(frame)
    frame.srcdoc = html
    window.setTimeout(() => {
      const doc = frame.contentDocument
      const probeWindow = frame.contentWindow as Window & {
        __prototypeConsoleErrors?: string[]
        __prototypeRuntimeErrors?: string[]
        __prototypeResourceErrors?: string[]
      }
      const consoleErrors = (probeWindow?.__prototypeConsoleErrors ?? []).filter(Boolean)
      const runtimeErrors = (probeWindow?.__prototypeRuntimeErrors ?? []).filter(Boolean)
      const resourceErrors = (probeWindow?.__prototypeResourceErrors ?? []).filter(Boolean)
      const text = doc?.body?.innerText?.trim() ?? ''
      const visualCount = doc?.body?.querySelectorAll('img,svg,canvas,video,button,input,section,main,div').length ?? 0
      frame.remove()
      resolve({ consoleErrors, runtimeErrors, resourceErrors, blank: !text && visualCount === 0 })
    }, 1200)
  })
}

function reduceStatus(checks: PrototypeValidation['checks']) {
  if (checks.some((check) => check.status === 'failed')) return 'failed'
  if (checks.some((check) => check.status === 'warning')) return 'warning'
  return 'passed'
}
