/**
 * 冲突裁决前的只读对比数据（v3.9.2）。
 *
 * 这里只描述「界面能看到什么」，不做任何判定与写入。所有字段必须来自真实读取到的本机
 * 数据与云端快照；拿不到的信息宁可留空并在 `notes` 里说明，不许编差异。
 */

/** 一条记录的预览（取自数组里真实存在的对象） */
export interface ConflictRecordPreview {
  /** 有 id 就用原 id；没有 id 的记录不进 id 级差异，只在数量里体现 */
  id: string | null
  /** 通用规则提取的标题；认不出就明确写「无可用标题」 */
  title: string
  /** 额外一行线索（如学生姓名、分类），没有就不给 */
  detail: string | null
  /** 仅用于「两边同一条但不同」：实际值不一样的字段名 */
  changedFields: readonly string[]
}

/** 一边（本机或云端）的概况 */
export interface ConflictSideSummary {
  /** 数组记录条数；解析失败或不是数组时为 null */
  count: number | null
  /** 最后修改时刻（毫秒）；没有记录时为 null */
  updatedAt: number | null
  /** 前若干条记录预览 */
  preview: readonly ConflictRecordPreview[]
  /** 照片模块的元数据概况；其它模块为 null */
  photo: ConflictPhotoSummary | null
  /** 数据无法读取/解析时的原因 */
  unreadable: string | null
}

/** 照片元数据概况（照片文件本身不在 JSON 里，明确区分） */
export interface ConflictPhotoSummary {
  /** 有云端 fileId 的元数据条数 */
  withFileId: number
  /** 没有 fileId 的元数据条数 */
  withoutFileId: number
  /** 当前证件照条数 */
  currentIdPhotos: number
  /** 软删除墓碑条数 */
  deleted: number
}

/** 按 id 对齐后的差异（从本机视角看云端） */
export interface ConflictDiffSummary {
  /** 只在本机有的记录数 */
  localOnly: number
  /** 只在云端有的记录数 */
  remoteOnly: number
  /** 两边都有但内容不同的记录数 */
  changed: number
  /** 两边都有且完全相同的记录数 */
  same: number
  /** 没有 id、无法进入 id 级对比的记录数 */
  withoutId: number
  /** 差异样例（最多若干条），每条给出两侧标题与不同字段 */
  samples: readonly ConflictDiffSample[]
}

export interface ConflictDiffSample {
  id: string
  local: ConflictRecordPreview
  remote: ConflictRecordPreview
}

/** 一个冲突模块的完整对比 */
export interface ConflictDetail {
  /** 存储键，供排查用 */
  key: string
  /** 教师看得懂的模块名 */
  label: string
  local: ConflictSideSummary
  remote: ConflictSideSummary
  diff: ConflictDiffSummary
  /** 无法准确比较的点，逐条明示 */
  notes: readonly string[]
}
