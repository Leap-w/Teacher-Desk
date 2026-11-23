/**
 * 冲突对比的只读契约（v3.9.2）。
 *
 * 重点不是「数字算对」，而是**不许编**：拿不到云端快照就说拿不到，
 * 没有 id 的记录不假装做了逐条对比，照片文件不在元数据里就明确说明。
 * 另外核对页面没有默认选中某一方、也没有在弹窗里偷偷写盘。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

import { buildConflictDetails, type ConflictReaders } from '@/services/conflictInspect'

const KEY = 'teacherdesk:students'

function readers(
  local: unknown[] | string | null,
  remote: unknown[] | undefined,
  localAt = 1_700_000_000_000,
  remoteAt = localAt,
): ConflictReaders {
  const raw = typeof local === 'string' || local === null ? local : JSON.stringify(local)
  return {
    readLocal: vi.fn(() => raw),
    localUpdatedAt: vi.fn(() => localAt),
    remoteDoc: vi.fn(() =>
      remote === undefined ? undefined : { key: KEY, payload: remote, updatedAt: remoteAt },
    ),
  }
}

describe('冲突对比：只读摘要', () => {
  it('给出两侧真实记录数、最后修改时刻与前几条预览', () => {
    const local = [
      { id: 'a', name: '张三', score: 1 },
      { id: 'b', name: '李四' },
    ]
    const remote = [
      { id: 'a', name: '张三', score: 2 },
      { id: 'c', name: '王五' },
    ]
    const r = readers(local, remote, 123, 456)
    const [detail] = buildConflictDetails([KEY], r)
    expect(detail!.label).toBe(KEY)
    expect(detail!.local.count).toBe(2)
    expect(detail!.remote.count).toBe(2)
    expect(detail!.local.updatedAt).toBe(123)
    expect(detail!.remote.updatedAt).toBe(456)
    expect(detail!.local.preview[0]!.title).toBe('张三')
    expect(detail!.remote.preview[0]!.title).toBe('张三')
    expect(r.readLocal).toHaveBeenCalledTimes(1)
  })

  it('按 id 给出差异与不同字段，不把差异说成合并结果', () => {
    const local = [
      { id: 'a', name: '张三', score: 1 },
      { id: 'b', name: '仅本机' },
      { name: '没有 id' },
    ]
    const remote = [
      { id: 'a', name: '张三', score: 2 },
      { id: 'c', name: '仅云端' },
    ]
    const [detail] = buildConflictDetails([KEY], readers(local, remote))
    expect(detail!.diff).toMatchObject({
      localOnly: 1,
      remoteOnly: 1,
      changed: 1,
      same: 0,
      withoutId: 1,
    })
    expect(detail!.diff.samples[0]!.local.changedFields).toEqual(['score'])
    expect(detail!.notes).toContain('1 条记录没有 id，未参与逐条差异对比。')
  })

  it('云端快照不在手上时明确标注，不拿本机顶替', () => {
    const [detail] = buildConflictDetails([KEY], readers([{ id: 'a', name: '张三' }], undefined))
    expect(detail!.remote.count).toBeNull()
    expect(detail!.remote.unreadable).toContain('无法解析')
    expect(detail!.notes).toContain('云端快照不在手上（可能已刷新页面），无法查看云端内容。')
    expect(detail!.diff.changed).toBe(0)
  })

  it('照片模块给出元数据概况，并说明文件本身不在对比范围', () => {
    const photoKey = 'teacherdesk:studentPhotos'
    const rows = [
      { id: 'p1', studentName: '张三', fileId: 'cloud://1', isCurrentIdPhoto: true },
      { id: 'p2', studentName: '李四', fileId: '', deletedAt: '2026-01-01' },
    ]
    const r: ConflictReaders = {
      readLocal: () => JSON.stringify(rows),
      localUpdatedAt: () => 1,
      remoteDoc: () => ({ key: photoKey, payload: rows, updatedAt: 2 }),
    }
    const [detail] = buildConflictDetails([photoKey], r)
    expect(detail!.local.photo).toEqual({
      withFileId: 1,
      withoutFileId: 1,
      currentIdPhotos: 1,
      deleted: 1,
    })
    expect(detail!.notes.some((note) => note.includes('照片文件本身不在其中'))).toBe(true)
  })

  it('解析失败只报告不可读，不抛异常也不编数字', () => {
    const [detail] = buildConflictDetails([KEY], readers('{坏数据', undefined))
    expect(detail!.local.count).toBeNull()
    expect(detail!.local.unreadable).toContain('无法解析')
  })
})

describe('冲突弹窗的页面约束', () => {
  const source = readFileSync('src/views/Toolbox/index.vue', 'utf8')

  it('弹窗展示对比组件，且两个选择按钮都不主打', () => {
    expect(source).toContain('<ConflictCompare :details="conflictDetails" />')
    expect(source).toContain('function openConflictModal(): void')
    expect(source).toContain('conflictDetails.value = getConflictDetails()')
    const remoteButton = source.match(
      /<AppButton[^>]*@click="doResolveConflict\('remote'\)"[\s\S]*?AppButton>/,
    )?.[0]
    const localButton = source.match(
      /<AppButton[^>]*@click="doResolveConflict\('local'\)"[\s\S]*?AppButton>/,
    )?.[0]
    expect(remoteButton).toContain('variant="secondary"')
    expect(localButton).toContain('variant="secondary"')
  })

  it('两种选择的后果都写清楚', () => {
    expect(source).toContain('保留本机：本机这份会推上云端')
    expect(source).toContain('保留云端：云端那份覆盖本机')
    expect(source).toContain('另一份都不会另行保存，且不可撤销')
  })
})
