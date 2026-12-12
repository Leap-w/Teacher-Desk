/**
 * 复制到剪贴板的决策逻辑（v3.9.4）常驻测试。
 *
 * 被测的是**真实实现**，而且是两份：主站 `src/utils/clipboard.ts` 与导出页
 * `portal-ui/src/utils/clipboard.ts`（两份逐行相同、各自打包）。同一套矩阵跑两遍，
 * 杜绝「只修了一端」。
 *
 * 钉住四条口径：
 * ① Clipboard API 拒绝 / 超时后**不再**补 `execCommand`——手机上手势早失效，
 *    异步之后那条路只会假装试过，还会误导用户以为已经尽力了；
 * ② 永不落定（iOS `file://` 的已知形态）必须在超时后给出**失败**结论，
 *    界面据此弹手动复制窗，而不是「点了没反应」；
 * ③ 迟到的 resolve / reject 不得翻案，也不得变成 unhandled rejection；
 * ④ `execCommand` 返回 true 只算 `unverified`，绝不报「已复制」。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import { describe, expect, it, vi } from 'vitest'

import * as mainClip from '@/utils/clipboard'
import type { LegacyCopyArea, LegacyCopyDom } from '@/utils/clipboard'

import * as portalClip from '../../portal-ui/src/utils/clipboard'

type ClipModule = typeof mainClip

/** 两端各跑一遍：任一份走偏都会红 */
const ENDS: ReadonlyArray<readonly [string, ClipModule]> = [
  ['主站', mainClip],
  ['导出页', portalClip],
]

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

for (const [label, clip] of ENDS) {
  describe(`复制决策（${label}）`, () => {
    it('Clipboard API 正常 resolve：算 copied，且不再动 execCommand', async () => {
      const written: string[] = []
      const execCopy = vi.fn(() => true)
      const result = await clip.copyText('张三、李四', {
        hasClipboard: true,
        writeClipboard: (text) => {
          written.push(text)
          return Promise.resolve()
        },
        execCopy,
      })
      expect(result).toEqual({ status: 'copied' })
      expect(written).toEqual(['张三、李四'])
      expect(execCopy).not.toHaveBeenCalled()
    })

    it('Clipboard API reject：算 failed，且不在异步之后补 execCommand', async () => {
      const execCopy = vi.fn(() => true)
      const result = await clip.copyText('张三', {
        hasClipboard: true,
        writeClipboard: () => Promise.reject(new Error('NotAllowedError')),
        execCopy,
      })
      expect(result).toEqual({ status: 'failed', reason: 'rejected' })
      // 关键：手势已失效，异步之后再 execCommand 只是自欺
      expect(execCopy).not.toHaveBeenCalled()
    })

    it('Clipboard API 永不落定：超时后给 failed（界面据此弹手动复制）', async () => {
      const execCopy = vi.fn(() => true)
      const started = Date.now()
      const result = await clip.copyText('张三', {
        hasClipboard: true,
        writeClipboard: () => new Promise<void>(() => {}),
        execCopy,
        timeoutMs: 40,
      })
      expect(result).toEqual({ status: 'failed', reason: 'timeout' })
      expect(Date.now() - started).toBeGreaterThanOrEqual(30)
      expect(execCopy).not.toHaveBeenCalled()
    })

    /**
     * 迟到的 resolve。**只断言模块层真的能观测到的东西**：
     * ① 不补 `execCommand`；② 写入只发生一次（不重试）；③ 迟到结果不变成未处理拒绝。
     *
     * 有两件事在模块层**无法**观测，不在这里假装能测：
     * - 「第二次结算」：原生 Promise 只能结算一次，返回值又是不可变快照，重复断言同一个对象
     *   是空话（旧版测试就犯了这个毛病，已删除）；
     * - 「第二条用户反馈」：toast 是视图的单例状态，由 `copySeq` 守卫，属浏览器验收项。
     */
    it('超时后原始 Promise 迟到 resolve：不补 execCommand、不重试、不留未处理拒绝', async () => {
      const unhandled: unknown[] = []
      const onUnhandled = (reason: unknown): void => {
        unhandled.push(reason)
      }
      process.on('unhandledRejection', onUnhandled)
      try {
        let settleLate: (() => void) | undefined
        const pending = new Promise<void>((resolve) => {
          settleLate = resolve
        })
        const writeClipboard = vi.fn(() => pending)
        const execCopy = vi.fn(() => true)

        const result = await clip.copyText('张三、李四', {
          hasClipboard: true,
          writeClipboard,
          execCopy,
          timeoutMs: 30,
        })
        expect(result).toEqual({ status: 'failed', reason: 'timeout' })

        settleLate?.()
        await delay(60)

        // 迟到之后：没有补一刀 execCommand，也没有重新发起写入
        expect(execCopy).not.toHaveBeenCalled()
        expect(writeClipboard).toHaveBeenCalledTimes(1)
        expect(unhandled).toEqual([])
      } finally {
        process.off('unhandledRejection', onUnhandled)
      }
    })

    it('超时后原始 Promise 迟到 reject：不补 execCommand，也不留未处理的 rejection', async () => {
      const unhandled: unknown[] = []
      const onUnhandled = (reason: unknown): void => {
        unhandled.push(reason)
      }
      process.on('unhandledRejection', onUnhandled)
      try {
        let rejectLate: ((error: Error) => void) | undefined
        const pending = new Promise<void>((_resolve, reject) => {
          rejectLate = reject
        })
        const execCopy = vi.fn(() => true)
        const result = await clip.copyText('张三', {
          hasClipboard: true,
          writeClipboard: () => pending,
          execCopy,
          timeoutMs: 30,
        })
        expect(result).toEqual({ status: 'failed', reason: 'timeout' })
        rejectLate?.(new Error('迟到的拒绝'))
        await delay(60)
        expect(execCopy).not.toHaveBeenCalled()
        expect(unhandled).toEqual([])
      } finally {
        process.off('unhandledRejection', onUnhandled)
      }
    })

    it('没有 Clipboard API：在**同一次点击**里同步跑 execCommand，true 只算 unverified', async () => {
      const writeClipboard = vi.fn(() => Promise.resolve())
      let calledBeforeAwait = false
      const promise = clip.copyText('张三', {
        hasClipboard: false,
        writeClipboard,
        execCopy: () => {
          calledBeforeAwait = true
          return true
        },
      })
      // 还没 await 就已经调过了 —— 说明仍在用户手势的调用栈里
      expect(calledBeforeAwait).toBe(true)
      await expect(promise).resolves.toEqual({ status: 'unverified' })
      expect(writeClipboard).not.toHaveBeenCalled()
    })

    it('execCommand 返回 false：算 failed（不给假的成功）', async () => {
      const result = await clip.copyText('张三', {
        hasClipboard: false,
        writeClipboard: () => Promise.resolve(),
        execCopy: () => false,
      })
      expect(result).toEqual({ status: 'failed', reason: 'exec-failed' })
    })

    it('execCommand 抛异常：算 failed，不把异常漏给调用方', async () => {
      const result = await clip.copyText('张三', {
        hasClipboard: false,
        writeClipboard: () => Promise.resolve(),
        execCopy: () => {
          throw new Error('copy boom')
        },
      })
      expect(result).toEqual({ status: 'failed', reason: 'exec-failed' })
    })

    it('writeClipboard 同步抛错：算 failed，同样不补 execCommand', async () => {
      const execCopy = vi.fn(() => true)
      const result = await clip.copyText('张三', {
        hasClipboard: true,
        writeClipboard: () => {
          throw new Error('sync boom')
        },
        execCopy,
      })
      expect(result).toEqual({ status: 'failed', reason: 'threw' })
      expect(execCopy).not.toHaveBeenCalled()
    })

    it('默认超时是 1500ms（手机被拒是立刻 reject，这个值只兜挂住的情况）', () => {
      expect(clip.COPY_TIMEOUT_MS).toBe(1500)
    })
  })

  describe(`隐藏文本框兜底（${label}）`, () => {
    interface FakeArea extends LegacyCopyArea {
      readonly attrs: Record<string, string>
      selection: [number, number] | null
    }

    const makeDom = (
      options: {
        execCommand?: () => boolean
        failOnAppend?: boolean
        failOnSelect?: boolean
        failOnCreate?: boolean
      } = {},
    ) => {
      const children: FakeArea[] = []
      const created: FakeArea[] = []
      const dom: LegacyCopyDom<FakeArea> = {
        createElement: () => {
          if (options.failOnCreate) throw new Error('create boom')
          const attrs: Record<string, string> = {}
          const area: FakeArea = {
            value: '',
            style: { position: '', top: '', left: '', opacity: '' },
            attrs,
            selection: null,
            setAttribute: (name, value) => {
              attrs[name] = value
            },
            select: () => {
              if (options.failOnSelect) throw new Error('select boom')
              area.selection = [0, area.value.length]
            },
            setSelectionRange: (start, end) => {
              if (options.failOnSelect) throw new Error('range boom')
              area.selection = [start, end]
            },
          }
          created.push(area)
          return area
        },
        body: {
          appendChild: (node) => {
            if (options.failOnAppend) throw new Error('append boom')
            children.push(node)
          },
          removeChild: (node) => {
            const index = children.indexOf(node)
            if (index < 0) throw new Error('not in tree')
            children.splice(index, 1)
          },
        },
        execCommand: () => (options.execCommand ? options.execCommand() : true),
      }
      return { dom, children, created }
    }

    it('成功路径：只读、写入文本、全选，并清理临时节点', () => {
      const { dom, children, created } = makeDom()
      expect(clip.legacyCopy('张三、李四', dom)).toBe(true)
      const area = created[0]!
      expect(area.value).toBe('张三、李四')
      expect(area.attrs.readonly).toBe('')
      expect(area.attrs.contenteditable).toBeUndefined()
      expect(area.selection).toEqual([0, '张三、李四'.length])
      expect(children).toHaveLength(0)
    })

    it('execCommand 返回 false：false，且不残留节点', () => {
      const { dom, children } = makeDom({ execCommand: () => false })
      expect(clip.legacyCopy('张三', dom)).toBe(false)
      expect(children).toHaveLength(0)
    })

    it('execCommand 抛异常：false，不把异常漏出去', () => {
      const { dom, children } = makeDom({
        execCommand: () => {
          throw new Error('copy boom')
        },
      })
      expect(() => clip.legacyCopy('张三', dom)).not.toThrow()
      expect(clip.legacyCopy('张三', dom)).toBe(false)
      expect(children).toHaveLength(0)
    })

    it('插入 DOM 失败：false，不留下半截节点', () => {
      const { dom, children } = makeDom({ failOnAppend: true })
      expect(clip.legacyCopy('张三', dom)).toBe(false)
      expect(children).toHaveLength(0)
    })

    it('选区操作抛错：false，节点仍被清理', () => {
      const { dom, children } = makeDom({ failOnSelect: true })
      expect(clip.legacyCopy('张三', dom)).toBe(false)
      expect(children).toHaveLength(0)
    })

    it('连 createElement 都失败：false，不抛', () => {
      const { dom } = makeDom({ failOnCreate: true })
      expect(clip.legacyCopy('张三', dom)).toBe(false)
    })
  })

  /**
   * 并发与「超时之后的副作用」。
   *
   * 这组只证明**决策层**的保证：模块没有可变状态，两次请求的结果互不串写；
   * 超时之后不会再偷偷补一刀 execCommand。界面层的「旧请求不覆盖新提示」靠视图的
   * `copySeq` 守卫，Node 里没有 DOM / 组件环境（项目刻意不装 jsdom），属浏览器验收项。
   */
  describe(`并发与超时副作用（${label}）`, () => {
    it('先挂起、后成功：两份结果互不影响', async () => {
      const slow = clip.copyText('旧名单', {
        hasClipboard: true,
        writeClipboard: () => new Promise<void>(() => {}),
        execCopy: () => true,
        timeoutMs: 40,
      })
      const quick = await clip.copyText('新名单', {
        hasClipboard: true,
        writeClipboard: () => Promise.resolve(),
        execCopy: () => true,
      })
      expect(quick).toEqual({ status: 'copied' })
      // 新请求成功不会「救活」旧请求：它仍按自己的超时收尾
      await expect(slow).resolves.toEqual({ status: 'failed', reason: 'timeout' })
    })

    it('三次并发全部挂起：各自超时，互不串扰', async () => {
      const calls = [0, 1, 2].map(() =>
        clip.copyText('张三', {
          hasClipboard: true,
          writeClipboard: () => new Promise<void>(() => {}),
          execCopy: () => true,
          timeoutMs: 30,
        }),
      )
      const results = await Promise.all(calls)
      expect(results).toEqual([
        { status: 'failed', reason: 'timeout' },
        { status: 'failed', reason: 'timeout' },
        { status: 'failed', reason: 'timeout' },
      ])
    })

    it('超时之后不再触碰 ports：写入只发生一次，绝不补 execCommand', async () => {
      const writeClipboard = vi.fn(() => new Promise<void>(() => {}))
      const execCopy = vi.fn(() => true)
      await clip.copyText('张三', {
        hasClipboard: true,
        writeClipboard,
        execCopy,
        timeoutMs: 25,
      })
      // 再等一会儿：任何「超时后补一刀」的逻辑都该在这段时间里露出马脚
      await delay(60)
      expect(writeClipboard).toHaveBeenCalledTimes(1)
      expect(execCopy).not.toHaveBeenCalled()
    })
  })
}

/* ---------- 视图接线：Node 里跑不了 .vue，就用源码级断言守住 ---------- */

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function readRepoFile(relative: string): string {
  return readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8')
}

describe('复制按钮接线（源码级）', () => {
  const views: ReadonlyArray<readonly [string, string]> = [
    ['主站', 'src/views/Roster/index.vue'],
    ['导出页', 'portal-ui/src/views/RosterView.vue'],
  ]

  for (const [label, relative] of views) {
    describe(label, () => {
      const source = stripComments(readRepoFile(relative))

      it('不直接 await navigator.clipboard（一律走 decision 模块，带超时）', () => {
        expect(source).not.toContain('navigator.clipboard.writeText')
        expect(source).toContain('writeClipboard(text, copyPorts())')
      })

      it('复制流程有 try/catch，异常不会静默结束', () => {
        expect(source).toContain("result = { status: 'failed', reason: 'threw' }")
      })

      it('用序号保证「只有最后一次点击能改界面」', () => {
        expect(source).toContain('++copySeq')
        expect(source).toContain('seq !== copySeq')
      })

      it('失败 / 超时都有明确去处，不谎报已复制', () => {
        expect(source).toContain("status === 'copied'")
        expect(source).toContain("status === 'unverified'")
      })
    })
  }

  it('导出页手动复制窗：只读 textarea + nextTick 里 focus/select，关窗清理文案', () => {
    const source = stripComments(readRepoFile('portal-ui/src/views/RosterView.vue'))
    expect(source).toContain('manualCopyArea')
    expect(source).toContain('await nextTick()')
    expect(source).toContain('manualCopyArea.value?.focus()')
    expect(source).toContain('manualCopyArea.value?.select()')
    expect(source).toContain('function closeManualCopy')
    // 只读：手机上一聚焦就弹键盘，会把整屏顶掉
    expect(source).toContain('readonly')
    // 不用 contentEditable 与 setSelectionRange 混搭
    expect(source).not.toContain('contentEditable')
    expect(source).not.toContain('contenteditable')
  })
})

/* ---------- 两份实现：正文必须逐字一致 ---------- */

describe('两份决策模块：正文逐字一致', () => {
  /** 去掉文件头的项目说明注释：正文从文件头注释块的结束标记之后开始 */
  function bodyOf(relative: string): string[] {
    const source = readRepoFile(relative)
    const end = source.indexOf(' */')
    expect(end, `${relative} 没有文件头注释块`).toBeGreaterThan(0)
    return source
      .slice(end + 3)
      .trimStart()
      .split('\n')
  }

  it('portal-ui 那份与主站那份正文相同（只允许头注释不同）', () => {
    const main = bodyOf('src/utils/clipboard.ts')
    const portal = bodyOf('portal-ui/src/utils/clipboard.ts')
    const index = main.findIndex((line, i) => line !== portal[i])
    const at =
      index >= 0 ? index : main.length === portal.length ? -1 : Math.min(main.length, portal.length)
    if (at >= 0) {
      throw new Error(
        `正文从第 ${at + 1} 行开始分叉（两端要一起改）：\n` +
          `  主站：  ${main[at] ?? '（没有这一行）'}\n` +
          `  导出页：${portal[at] ?? '（没有这一行）'}`,
      )
    }
    expect(portal).toHaveLength(main.length)
  })
})

/* ---------- 失败 → 手动复制窗：结构断言（行为本身见浏览器验收） ---------- */

describe('失败分支的界面映射（结构断言）', () => {
  function functionBody(source: string, signature: string): string {
    const start = source.indexOf(signature)
    expect(start, `找不到 ${signature}`).toBeGreaterThan(-1)
    const end = source.indexOf('\n}\n', start)
    expect(end, `${signature} 没有在顶层正常结束`).toBeGreaterThan(start)
    return source.slice(start, end)
  }

  it('导出页 onCopy：失败 / 超时 / 抛错统一落到 openManualCopy，且带完整文本', () => {
    const source = stripComments(readRepoFile('portal-ui/src/views/RosterView.vue'))
    const body = functionBody(source, 'async function onCopy')
    const copied = body.indexOf("result.status === 'copied'")
    const unverified = body.indexOf("result.status === 'unverified'")
    const manual = body.indexOf('openManualCopy(')
    expect(copied).toBeGreaterThan(-1)
    // 顺序固定：先判成功，再判「不确定」，最后才是兜底开窗
    expect(unverified).toBeGreaterThan(copied)
    expect(manual).toBeGreaterThan(unverified)
    // 开窗带的是**这次点击生成的完整文本**，不是截断片段
    expect(body).toMatch(/await openManualCopy\(\s*text,/)
  })

  it('导出页：「已复制」全文件只出现一次，且只在 copied 分支里', () => {
    const source = stripComments(readRepoFile('portal-ui/src/views/RosterView.vue'))
    expect(source.match(/已复制/g) ?? []).toHaveLength(1)
    const body = functionBody(source, 'async function onCopy')
    expect(body.indexOf('已复制')).toBeGreaterThan(body.indexOf("result.status === 'copied'"))
  })

  it('主站 copySelected：只有 copied 才 success，其余走 danger 并指向「导出 TXT」', () => {
    const source = stripComments(readRepoFile('src/views/Roster/index.vue'))
    expect(source.match(/已复制/g) ?? []).toHaveLength(1)
    const body = functionBody(source, 'async function copySelected')
    expect(body).toContain('toast.success(`已复制 ${count} 人`)')
    expect(body).toContain("toast.danger('浏览器没有完成复制，请改用「导出 TXT」')")
    expect(body.indexOf('toast.danger')).toBeGreaterThan(body.indexOf('toast.success'))
  })

  it('导出页手动窗：文案来自 onCopy 的 text，关窗即清空（不留上一批人）', () => {
    const source = stripComments(readRepoFile('portal-ui/src/views/RosterView.vue'))
    const open = functionBody(source, 'async function openManualCopy')
    expect(open).toContain('manualCopyText.value = text')
    expect(open).toContain('await nextTick()')
    const close = functionBody(source, 'function closeManualCopy')
    expect(close).toContain('manualCopyOpen.value = false')
    expect(close).toContain("manualCopyText.value = ''")
  })
})
