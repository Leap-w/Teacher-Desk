/**
 * 冲突裁决前的**只读**对比（v3.9.2）。
 *
 * 这里不写盘、不联网、不改同步状态，也不替教师判断谁该赢：只把本来就存在的两份数据
 * 摊开给人看。取不到的内容一律标成「无法比较」，绝不拿一份推断出来的数据顶上。
 *
 * 粒度仍然停在「一个存储键 = 一份整份数组」——这是现有云存储的事实（见 cloudSync.ts 顶部）。
 * 所以这里的按 id 差异只是**展示**，不是字段级合并能力，也不会改变 LWW 裁决逻辑。
 */
import type { RemoteDoc } from '@/services/remote'
import type {
  ConflictDetail,
  ConflictDiffSample,
  ConflictDiffSummary,
  ConflictPhotoSummary,
  ConflictRecordPreview,
  ConflictSideSummary,
} from '@/types/cloudConflict'

/** 预览最多列几条：够看出差异，又不把弹窗撑成数据表 */
const PREVIEW_LIMIT = 5

export interface ConflictReaders {
  /** 本机原文（localStorage 里的字符串），键不存在返回 null */
  readLocal: (key: string) => string | null
  /** 本机该键最后一次写盘时刻（毫秒） */
  localUpdatedAt: (key: string) => number | null
  /** 手上留着的云端快照；没有就是没有，不许现拉、不许编造 */
  remoteDoc: (key: string) => RemoteDoc | undefined
}

/** 建造给页面用的只读详情 */
export function buildConflictDetails(
  keys: readonly string[],
  readers: ConflictReaders,
): ConflictDetail[] {
  return keys.map((key) => {
    const localText = readers.readLocal(key)
    const local = sideOf(parseList(localText), readers.localUpdatedAt(key), isPhotoKey(key))
    const doc = readers.remoteDoc(key)
    const remote = sideOf(doc?.payload ?? null, doc?.updatedAt ?? null, isPhotoKey(key))
    const diff = diffOf(localText, doc?.payload)
    const notes = notesOf(local, remote, diff, localText, doc)

    return { key, label: key, local, remote, diff, notes }
  })
}

/** 只有照片元数据模块才谈「照片文件概况」，其它模块不硬套 */
function isPhotoKey(key: string): boolean {
  return key.endsWith(':studentPhotos')
}

function parseList(raw: string | null): unknown[] | null {
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function sideOf(
  list: unknown[] | null,
  updatedAt: number | null,
  photo: boolean,
): ConflictSideSummary {
  if (list === null) {
    return {
      count: null,
      updatedAt,
      preview: [],
      photo: photo ? emptyPhotoSummary() : null,
      unreadable: '这份数据无法解析成记录列表，不能逐条比较。',
    }
  }
  return {
    count: list.length,
    updatedAt,
    preview: list.slice(0, PREVIEW_LIMIT).map(previewOf),
    photo: photo ? photoSummaryOf(list) : null,
    unreadable: null,
  }
}

function emptyPhotoSummary(): ConflictPhotoSummary {
  return { withFileId: 0, withoutFileId: 0, currentIdPhotos: 0, deleted: 0 }
}

function photoSummaryOf(list: readonly unknown[]): ConflictPhotoSummary {
  const result = emptyPhotoSummary()
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue
    const row = item as Record<string, unknown>
    if (typeof row.fileId === 'string' && row.fileId !== '') result.withFileId += 1
    else result.withoutFileId += 1
    if (row.isCurrentIdPhoto === true) result.currentIdPhotos += 1
    if (typeof row.deletedAt === 'string' && row.deletedAt !== '') result.deleted += 1
  }
  return result
}

/** 通用标题提取：只认真实字段，认不出就如实说没有 */
function previewOf(raw: unknown): ConflictRecordPreview {
  if (typeof raw !== 'object' || raw === null) {
    return { id: null, title: '非对象记录', detail: null, changedFields: [] }
  }
  const row = raw as Record<string, unknown>
  const id = typeof row.id === 'string' && row.id !== '' ? row.id : null
  const title = textOf(row, ['name', 'studentName', 'title', 'label', 'subject', 'content'])
  const detail = textOf(row, ['date', 'category', 'className', 'studentId', 'weekday'])
  return {
    id,
    title: title ?? (id === null ? '无可用标题' : `记录 ${id}`),
    detail,
    changedFields: [],
  }
}

function textOf(row: Record<string, unknown>, fields: readonly string[]): string | null {
  for (const field of fields) {
    const value = row[field]
    if (typeof value === 'string' && value.trim() !== '') return shorten(value.trim())
    if (typeof value === 'number') return String(value)
  }
  return null
}

function shorten(text: string): string {
  return text.length > 40 ? `${text.slice(0, 40)}…` : text
}

/** 按 id 对齐；没有 id 的记录不参与，计数里单独说出来 */
function diffOf(
  localText: string | null,
  remotePayload: unknown[] | undefined,
): ConflictDiffSummary {
  const empty: ConflictDiffSummary = {
    localOnly: 0,
    remoteOnly: 0,
    changed: 0,
    same: 0,
    withoutId: 0,
    samples: [],
  }
  const local = parseList(localText)
  if (local === null || remotePayload === undefined || !Array.isArray(remotePayload)) return empty

  const localMap = indexById(local)
  const remoteMap = indexById(remotePayload)
  empty.withoutId = local.length - localMap.size + (remotePayload.length - remoteMap.size)

  for (const id of localMap.keys()) {
    if (!remoteMap.has(id)) empty.localOnly += 1
  }
  for (const id of remoteMap.keys()) {
    if (!localMap.has(id)) empty.remoteOnly += 1
  }

  const samples: ConflictDiffSample[] = []
  for (const [id, localRow] of localMap) {
    const remoteRow = remoteMap.get(id)
    if (remoteRow === undefined) continue
    if (JSON.stringify(localRow) === JSON.stringify(remoteRow)) {
      empty.same += 1
      continue
    }
    empty.changed += 1
    if (samples.length >= PREVIEW_LIMIT) continue
    const fields = changedFieldsOf(localRow, remoteRow)
    samples.push({
      id,
      local: { ...previewOf(localRow), changedFields: fields },
      remote: { ...previewOf(remoteRow), changedFields: fields },
    })
  }
  return { ...empty, samples }
}

/** `IndexedById` 只收有 id 的对象；同 id 保留首条，不偷偷归并 */
function indexById(list: readonly unknown[]): Map<string, Record<string, unknown>> {
  const result = new Map<string, Record<string, unknown>>()
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue
    const row = item as Record<string, unknown>
    const id = row.id
    if (typeof id !== 'string' || id === '' || result.has(id)) continue
    result.set(id, row)
  }
  return result
}

function changedFieldsOf(
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
): readonly string[] {
  const fields = new Set([...Object.keys(local), ...Object.keys(remote)])
  return [...fields]
    .filter((field) => JSON.stringify(local[field]) !== JSON.stringify(remote[field]))
    .sort()
}

function notesOf(
  local: ConflictSideSummary,
  remote: ConflictSideSummary,
  diff: ConflictDiffSummary,
  localText: string | null,
  doc: RemoteDoc | undefined,
): readonly string[] {
  const notes: string[] = []
  if (local.unreadable || remote.unreadable) notes.push('有一份数据无法解析，差异数量仅供参考。')
  if (doc === undefined) notes.push('云端快照不在手上（可能已刷新页面），无法查看云端内容。')
  if (localText === null) notes.push('本机没有这份数据。')
  if (diff.withoutId > 0) notes.push(`${diff.withoutId} 条记录没有 id，未参与逐条差异对比。`)
  if (local.photo !== null) {
    notes.push('对比的是照片元数据；照片文件本身不在其中，无法逐文件比较。')
  }
  if (local.count !== null && remote.count !== null && local.count === 0) {
    notes.push('本机这份是空列表，不代表删除指令。')
  }
  return notes
}
