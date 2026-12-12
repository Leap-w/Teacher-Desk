/**
 * 复制到剪贴板的**决策核心**（v3.9.4）——导出 HTML 这一份。
 *
 * 与 `src/utils/clipboard.ts` **逻辑逐行相同**，但刻意不互相 import：`portal-ui/` 是
 * 独立构建的离线单文件 bundle（见 `scripts/build-portal-assets.cjs`），不引主站源码。
 * 两端要改就一起改，`src/__tests__/clipboard.test.ts` 用同一套矩阵同时跑两份实现，
 * 任一份走偏都会红。
 *
 * 为什么单独成模块：`navigator.clipboard.writeText()` 在手机上可能**永不落定**
 * （iOS Safari 的 `file://`、部分 WebView / 文件预览器）。旧实现 `await` 一直挂着，
 * 既不成功也不失败，用户看到的就是「点了复制没反应」。这里把「等多久算失败」
 * 「失败后走哪条路」抽成可注入的纯逻辑，好在 Node 里把每条分支都测到——
 * 项目没有 jsdom，`.vue` 里的逻辑测不了。
 *
 * 两条铁律：
 * 1. **不在异步之后补 `execCommand`**。手机对「必须同步在用户手势里调用」很严格，
 *    `await` 之后再调基本无效，却会给人「已经试过了」的错觉。Clipboard API 明确
 *    拒绝或超时时，直接交回上层弹「手动复制」，让教师长按复制。
 * 2. **超时不等于取消**。原始 Promise 迟到的 resolve / reject 一律被吞掉，
 *    不得改写已经给出结论的界面。
 *
 * 复制内容不经过网络，也不落盘。
 */

/** 等 Clipboard API 的上限。真实设备上被拒通常是立刻 reject，这个值只兜「挂住」的情况 */
export const COPY_TIMEOUT_MS = 1500

/** 复制结果：只有 `copied` 才算「剪贴板真的写上了」 */
type CopyStatus = 'copied' | 'unverified' | 'failed'

/** 失败原因（只用于挑提示文案，不对外展示原始错误） */
type CopyFailure = 'rejected' | 'timeout' | 'threw' | 'exec-failed'

export interface CopyResult {
  status: CopyStatus
  reason?: CopyFailure
}

/**
 * 环境注入点。真实浏览器由调用方现拼（见 `RosterView.vue` / `views/Roster/index.vue`），
 * 测试里换成替身，就能把「永挂」「迟到」这类真实设备上偶发的处境稳定复现。
 */
export interface CopyPorts {
  /** Clipboard API 是否可用（**同步**判断，决定走哪条路） */
  hasClipboard: boolean
  /** 调 Clipboard API。允许 reject，也允许永不落定 */
  writeClipboard: (text: string) => Promise<void>
  /** 同步 `execCommand('copy')` 兜底；拿不到 true 返回 false，不得抛 */
  execCopy: (text: string) => boolean
  /** 等 Clipboard API 的上限，默认 {@link COPY_TIMEOUT_MS} */
  timeoutMs?: number
}

type Settle = 'ok' | 'rejected' | 'timeout'

/**
 * 给 Promise 套一个上限。
 *
 * 无论谁先到，两个 handler 都已挂在原始 Promise 上：迟到的 settle 只会落在
 * `done` 已为 true 的分支里被丢掉——既不会二次 resolve，也不会变成 unhandled rejection。
 */
function settleWithin(promise: Promise<void>, timeoutMs: number): Promise<Settle> {
  return new Promise<Settle>((resolve) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      resolve('timeout')
    }, timeoutMs)
    promise.then(
      () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve('ok')
      },
      () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve('rejected')
      },
    )
  })
}

/**
 * 写剪贴板。**返回值决定界面说什么**，绝不因为「按钮被点了」就当成功。
 *
 * - `copied`：Clipboard API resolve，剪贴板确实写上了；
 * - `unverified`：没有 Clipboard API，同步 `execCommand` 返回 true。命令执行了，
 *   但剪贴板到底有没有内容无法校验（iOS 上有「返回 true 但粘贴为空」的已知行为），
 *   所以文案必须是「请粘贴确认」，不能报「已复制」；
 * - `failed`：拒绝 / 超时 / 抛错 / 兜底失败——上层必须给出可操作的去处。
 */
export async function copyText(text: string, ports: CopyPorts): Promise<CopyResult> {
  if (!ports.hasClipboard) {
    // 没有 API 时**同步**跑 execCommand：还在同一次点击的调用栈里，手势没失效
    return execFallback(text, ports.execCopy)
  }

  let pending: Promise<void>
  try {
    pending = Promise.resolve(ports.writeClipboard(text))
  } catch {
    // 同步抛错：同样不补 execCommand（异步之后那条路在手机上不可靠）
    return { status: 'failed', reason: 'threw' }
  }

  const settled = await settleWithin(pending, ports.timeoutMs ?? COPY_TIMEOUT_MS)
  if (settled === 'ok') return { status: 'copied' }
  return { status: 'failed', reason: settled === 'timeout' ? 'timeout' : 'rejected' }
}

function execFallback(text: string, execCopy: (text: string) => boolean): CopyResult {
  let ok = false
  try {
    ok = execCopy(text) === true
  } catch {
    ok = false
  }
  return ok ? { status: 'unverified' } : { status: 'failed', reason: 'exec-failed' }
}

/** `legacyCopy` 需要的临时文本框（`HTMLTextAreaElement` 结构上都满足） */
export interface LegacyCopyArea {
  value: string
  style: { position: string; top: string; left: string; opacity: string }
  setAttribute: (name: string, value: string) => void
  select: () => void
  setSelectionRange: (start: number, end: number) => void
}

/** `legacyCopy` 需要的那几样 DOM 能力。真实浏览器传适配层，测试传替身 */
export interface LegacyCopyDom<TArea extends LegacyCopyArea> {
  createElement: (tag: 'textarea') => TArea
  body: {
    appendChild: (node: TArea) => unknown
    removeChild: (node: TArea) => unknown
  }
  execCommand: (command: 'copy') => boolean
}

/**
 * 隐藏文本框 + `execCommand('copy')` 的老路（只在**没有** Clipboard API 时用）。
 *
 * 每一步都在 try 里：`createElement` / 插入 / `select` / `setSelectionRange` 任何一处
 * 抛错（老 WebView 上确实会）都只能算失败，不能把异常漏给调用方——漏出去的结果就是
 * 「点了没反应」。`finally` 负责清理，连「插入失败」的节点也不会留在树上。
 */
export function legacyCopy<TArea extends LegacyCopyArea>(
  text: string,
  dom: LegacyCopyDom<TArea>,
): boolean {
  let area: TArea | null = null
  try {
    area = dom.createElement('textarea')
    area.value = text
    // 只读：手机上一聚焦就弹键盘，把整屏顶掉
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.top = '0'
    area.style.left = '0'
    area.style.opacity = '0'
    dom.body.appendChild(area)
    area.select()
    area.setSelectionRange(0, text.length)
    return dom.execCommand('copy') === true
  } catch {
    return false
  } finally {
    if (area) {
      try {
        dom.body.removeChild(area)
      } catch {
        // 没插进去 / 已经被别处移除：清理失败不影响结论
      }
    }
  }
}
