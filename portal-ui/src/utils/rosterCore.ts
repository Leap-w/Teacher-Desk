/**
 * 导出 HTML「名单快选」的纯逻辑（v3.9.3）。
 *
 * 与主站 `src/utils/rosterPicker.ts` **刻意各写一份**：两端不共用 UI 与交互实现，
 * 这里的内嵌 bundle 也不 import 主项目源码（portal-ui 是独立构建）。
 * 但规则必须同口径：重名只看身份证后四位、不重名不加括号、缺尾号不拿别的字段冒充。
 *
 * 名单来自导出时写入 `window.__PORTAL_SNAPSHOT__` 的真实班级数据；
 * **整份名单只在内存里**（页面持有数组），刷新即回到快照，不写 localStorage。
 */

export interface RosterRow {
  id: string
  name: string
  gender?: '男' | '女'
  dorm?: string
  /** 身份证后四位；只用于重名消歧，卡片上仅重名时显示 */
  idCardSuffix?: string
}

/** 快照里的学生（与 data/types.ts 的 Student 对齐的只读子集） */
export interface SnapshotStudentLike {
  id: string
  name: string
  gender?: '男' | '女'
  dorm?: string
  idCardSuffix?: string
}

export type GenderFilter = 'all' | '男' | '女'

/** 姓名 → 同名人数（只数当前这份名单） */
export function buildNameCounts(students: readonly { name: string }[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const student of students) counts[student.name] = (counts[student.name] ?? 0) + 1
  return counts
}

/**
 * 重名消歧后缀：**只有重名时才返回身份证后四位**（与主站 `disambiguatorOf` 同口径）。
 * 缺尾号时返回空串——绝不退回学号（导出快照里没有学号，也不该有）。
 */
export function disambiguatorOf(
  student: Pick<RosterRow, 'name' | 'idCardSuffix'>,
  nameCounts: Record<string, number>,
): string {
  if ((nameCounts[student.name] ?? 1) < 2) return ''
  return student.idCardSuffix?.trim() ?? ''
}

/** 重名但缺尾号：界面挂「同名」小标，选中行改用寝室区分 */
export function isAmbiguous(
  student: Pick<RosterRow, 'name' | 'idCardSuffix'>,
  nameCounts: Record<string, number>,
): boolean {
  return (nameCounts[student.name] ?? 1) > 1 && !disambiguatorOf(student, nameCounts)
}

/**
 * 已选 chip 文案 —— **一次算整批**，因为「补不补寝室」取决于同一批里有没有撞名。
 *
 * v3.9.3 修复 P2-2：同名且尾号也相同的两个人，原先会得到两条一模一样的文案，
 * 教师没法判断该移除谁。现在的规则：
 *
 *     姓名不重名              →  张三
 *     重名、尾号不同          →  张三（4321）
 *     重名、尾号相同          →  张三（4321）· 女生2栋113
 *     连寝室也相同 / 为空     →  张三（4321）· 同名项 1 / 同名项 2
 *
 * 序号只活在这一次显示的文案里：不写 localStorage、不进导出、不改学生数据；
 * 移除其中一位后重新编号，界面上不会残留空号。
 */
export function buildChipLabels(
  students: readonly RosterRow[],
  nameCounts: Record<string, number>,
): Record<string, string> {
  const baseOf = (student: RosterRow): string => {
    const suffix = disambiguatorOf(student, nameCounts)
    return suffix ? `${student.name}（${suffix}）` : student.name
  }

  const groups = new Map<string, RosterRow[]>()
  for (const student of students) {
    const base = baseOf(student)
    const bucket = groups.get(base)
    if (bucket) bucket.push(student)
    else groups.set(base, [student])
  }

  const labels: Record<string, string> = {}
  for (const [base, group] of groups) {
    if (group.length === 1) {
      labels[group[0]!.id] = base
      continue
    }
    const dormCounts = new Map<string, number>()
    for (const student of group) {
      const dorm = student.dorm?.trim() ?? ''
      if (dorm) dormCounts.set(dorm, (dormCounts.get(dorm) ?? 0) + 1)
    }
    let ordinal = 0
    for (const student of group) {
      const dorm = student.dorm?.trim() ?? ''
      if (dorm && dormCounts.get(dorm) === 1) {
        labels[student.id] = `${base} · ${dorm}`
        continue
      }
      ordinal += 1
      labels[student.id] = `${base} · 同名项 ${ordinal}`
    }
  }
  return labels
}

/** 卡片 / 检索用的文本（姓名 + 寝室 + 尾号；卡片只展示其中三项，检索可多认尾号） */
export function searchTextOf(student: RosterRow): string {
  return [student.name, student.dorm ?? '', student.idCardSuffix ?? ''].join(' ').toLowerCase()
}

export interface RosterView {
  keyword: string
  gender: GenderFilter
  onlySelected: boolean
  selected: ReadonlySet<string>
}

export function visibleRows(roster: readonly RosterRow[], view: RosterView): RosterRow[] {
  const keyword = view.keyword.trim().toLowerCase()
  return roster.filter((student) => {
    if (view.onlySelected && !view.selected.has(student.id)) return false
    if (view.gender !== 'all' && student.gender !== view.gender) return false
    if (!keyword) return true
    return searchTextOf(student).includes(keyword)
  })
}

export function genderCounts(roster: readonly RosterRow[]): {
  all: number
  male: number
  female: number
} {
  let male = 0
  let female = 0
  for (const student of roster) {
    if (student.gender === '男') male += 1
    else if (student.gender === '女') female += 1
  }
  return { all: roster.length, male, female }
}

/** 复制 / TXT 正文：顿号分隔、不带标题与日期 */
export function buildTxt(names: readonly string[]): string {
  return names.join('、')
}

/** 「名单」表：一列姓名 */
export function nameSheet(students: readonly RosterRow[]) {
  return {
    name: '名单',
    headers: ['姓名'] as string[],
    columns: [students.map((student) => student.name)],
    width: 20,
  }
}

/**
 * 「分男女」表：男生 / 女生各一列；性别缺失的落进「未标注」列。
 * 没有这类学生时**不加这一列**（空列会被误读成「有一个没标注的人」）。
 */
export function genderSheet(students: readonly RosterRow[]) {
  const male: string[] = []
  const female: string[] = []
  const unknown: string[] = []
  for (const student of students) {
    if (student.gender === '男') male.push(student.name)
    else if (student.gender === '女') female.push(student.name)
    else unknown.push(student.name)
  }
  const headers = ['男生', '女生']
  const columns: string[][] = [male, female]
  if (unknown.length) {
    headers.push('未标注')
    columns.push(unknown)
  }
  return { name: '分男女', headers, columns, width: 20 }
}

/* ---------------- 编辑名单：文本 ↔ 名单 ---------------- */

/**
 * 编辑框里固定的四列，**首行永远写表头**。
 *
 * 为什么必须带表头：v3.9.3 修复 P2-3 后，无表头的普通文本不再推测「哪个数字是身份证后四位」
 * （四位数字可能是学号）。表头是唯一可信的字段声明；不写表头，编辑一圈回来尾号就没了。
 */
export const ROSTER_TEXT_HEADER = ['姓名', '性别', '寝室', '身份证后四位'] as const

/** 导出的名单行格式：`姓名,性别,寝室,身份证后四位`（学号不进导出） */
export function rosterToText(roster: readonly RosterRow[]): string {
  const lines = [ROSTER_TEXT_HEADER.join(',')]
  for (const student of roster) {
    lines.push(
      [student.name, student.gender ?? '', student.dorm ?? '', student.idCardSuffix ?? ''].join(
        ',',
      ),
    )
  }
  return lines.join('\n')
}

function splitLine(line: string): string[] {
  if (/[\t,，;；]/.test(line)) return line.split(/[\t,，;；]+/)
  return line.split(/\s+/)
}

export function genderOf(value: string): '' | '男' | '女' {
  const v = value.trim().toLowerCase()
  if (['男', '男生', 'male', 'm', 'boy'].includes(v)) return '男'
  if (['女', '女生', 'female', 'f', 'girl'].includes(v)) return '女'
  return ''
}

/* ---- 表头识别（P2-3：只有明确的列名才算「字段声明」） ---- */

const NAME_LABELS = ['姓名', '名字', '学生姓名', '学生', 'name']
const GENDER_LABELS = ['性别', 'gender', 'sex']
const DORM_LABELS = ['寝室', '宿舍', '宿舍号', '寝室号', 'dorm', 'dormitory']
/**
 * 只认**明确的尾号列名**。刻意不收单独的「身份证」：
 * 「身份证号」是完全不同的字段，绝不能因为少了两个字就把完整号码当四位尾号读进来。
 */
const SUFFIX_LABELS = [
  '身份证后四位',
  '身份证尾号',
  '身份证后4位',
  '后四位',
  '尾号',
  'idcardsuffix',
]

interface RosterColumns {
  name: number
  gender: number
  dorm: number
  suffix: number
}

function labelIndex(parts: readonly string[], labels: readonly string[]): number {
  return parts.findIndex((part) => labels.includes(part.trim().toLowerCase()))
}

/**
 * 把首行当表头解析出列位置。返回 null = 这行不是表头（按无表头的普通文本处理）。
 *
 * 判定要求：必须有「姓名」列，且**至少两列**能认出含义（单列名单如仅一列「姓名」也接受）。
 * 认不出姓名列时宁可当数据行，也不猜列序——猜错列序比丢掉一列更糟。
 */
function columnsOf(parts: readonly string[]): RosterColumns | null {
  const name = labelIndex(parts, NAME_LABELS)
  if (name < 0) return null
  const gender = labelIndex(parts, GENDER_LABELS)
  const dorm = labelIndex(parts, DORM_LABELS)
  const suffix = labelIndex(parts, SUFFIX_LABELS)
  const known = [name, gender, dorm, suffix].filter((index) => index >= 0).length
  if (known < 2 && parts.length > 1) return null
  return { name, gender, dorm, suffix }
}

/** 四位尾号的值校验（允许身份证末位的 X）；不合法就整格丢弃，不猜 */
function suffixOf(value: string | undefined): string {
  const text = (value ?? '').trim()
  return /^[\dXx]{3,4}$/.test(text) ? text : ''
}

/**
 * 解析名单文本。每行一人，字段用逗号 / 空格 / Tab 分隔。
 *
 * ## 字段含义只认两种来源（v3.9.3 修复 P2-3）
 *
 * ① **表头**：能认出「姓名 / 性别 / 寝室 / 身份证后四位」这类列名时，按列取值。
 *    尾号只从明确的尾号列读，且必须是 3–4 位数字或 X。
 * ② **无表头的普通文本**：只按关键词认性别与寝室（含「栋 / 舍 / 楼 / 室 / 寝」），
 *    其余字段**一律不当尾号**——`0101` 这种四位数字更可能是学号，
 *    宁可空着让教师在表头里重贴一次，也不生成一个假身份证尾号。
 *
 * 学号、考号等编号即使被粘贴进来也不保留：导出的名单快选不含学号。
 */
export function parseRoster(text: string): RosterRow[] {
  const lines = text.split(/\r?\n/)
  const rows: RosterRow[] = []
  let columns: RosterColumns | null = null
  let sawHeader = false
  let sawFirst = false

  for (const raw of lines) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const parts = splitLine(line)
      .map((part) =>
        part
          .trim()
          .replace(/^["']+|["']+$/g, '')
          .trim(),
      )
      .filter(Boolean)
    if (!parts.length) continue

    // 第一条有效行先试着当表头；认不出来就当数据处理（不因为“第一行”强行跳过一个人）
    if (!sawFirst) {
      sawFirst = true
      const header = columnsOf(parts)
      if (header) {
        columns = header
        sawHeader = true
        continue
      }
    }
    if (sawHeader && columns) {
      const name = parts[columns.name] ?? ''
      if (!name) continue
      const gender = columns.gender >= 0 ? genderOf(parts[columns.gender] ?? '') : ''
      const dorm = columns.dorm >= 0 ? (parts[columns.dorm] ?? '').trim() : ''
      const suffix = columns.suffix >= 0 ? suffixOf(parts[columns.suffix]) : ''
      rows.push({
        id: '',
        name,
        ...(gender ? { gender } : {}),
        ...(dorm ? { dorm } : {}),
        ...(suffix ? { idCardSuffix: suffix } : {}),
      })
      continue
    }

    // 无表头：关键词识别性别与寝室，其余字段一律忽略（含任何数字）
    const row: RosterRow = { id: '', name: parts[0]! }
    for (const part of parts.slice(1)) {
      if (!row.gender) {
        const gender = genderOf(part)
        if (gender) {
          row.gender = gender
          continue
        }
      }
      if (!row.dorm && /(栋|舍|楼|室|寝|号房)/.test(part)) {
        row.dorm = part
        continue
      }
      if (!row.dorm && !/^\d+$/.test(part) && !/^[\dXx]{3,4}$/.test(part)) row.dorm = part
    }
    rows.push(row)
  }
  return rows
}

function personKey(row: Pick<RosterRow, 'name' | 'gender' | 'dorm' | 'idCardSuffix'>): string {
  return [row.name, row.gender ?? '', row.dorm ?? '', row.idCardSuffix ?? ''].join('|')
}

function hashKey(value: string): string {
  let h = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

/** 给解析结果分配稳定 id：同一个人沿用旧 id，编辑名单后已选的不会莫名掉选 */
export function assignIds(rows: RosterRow[], previous: readonly RosterRow[]): RosterRow[] {
  const pool: Record<string, string[]> = {}
  for (const student of previous) {
    const key = personKey(student)
    ;(pool[key] ??= []).push(student.id)
  }
  const used: Record<string, boolean> = {}
  return rows.map((row, index) => {
    const key = personKey(row)
    let id = ''
    for (const candidate of pool[key] ?? []) {
      if (!used[candidate]) {
        id = candidate
        break
      }
    }
    if (!id) id = `p-${hashKey(key)}-${index}`
    used[id] = true
    return { ...row, id }
  })
}

/** 快照学生 → 名单行（去掉空串字段，空值不落键） */
export function rowsFromSnapshot(students: readonly SnapshotStudentLike[]): RosterRow[] {
  return students
    .filter((student) => student.name.trim() !== '')
    .map((student) => {
      const dorm = student.dorm?.trim()
      const suffix = student.idCardSuffix?.trim().slice(0, 4)
      return {
        id: student.id,
        name: student.name,
        ...(student.gender ? { gender: student.gender } : {}),
        ...(dorm ? { dorm } : {}),
        ...(suffix ? { idCardSuffix: suffix } : {}),
      }
    })
}

/* ---------------- 从 TeacherDesk 备份 JSON 取名单 ---------------- */

export interface BackupRosterResult {
  rows: RosterRow[]
  skipped: number
}

/**
 * 备份结构：`{ kind: 'teacherdesk-backup', data: { 'teacherdesk:students': [...] } }`。
 * 只认带 `kind` 的备份；**已退档（`deletedAt`）的学生跳过**，与主站「在读」口径一致。
 * 返回 `null` = 这份 JSON 不是 TeacherDesk 备份。
 */
export function rosterFromBackup(text: string): BackupRosterResult | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const root = parsed as { kind?: unknown; data?: unknown }
  if (root.kind !== 'teacherdesk-backup' || !root.data || typeof root.data !== 'object') return null

  const data = root.data as Record<string, unknown>
  const studentsKey = Object.keys(data).find((key) => /(^|:)students$/.test(key))
  if (!studentsKey) return { rows: [], skipped: 0 }
  const list = data[studentsKey]
  if (!Array.isArray(list)) return { rows: [], skipped: 0 }

  const rows: RosterRow[] = []
  let skipped = 0
  for (const item of list) {
    if (!item || typeof item !== 'object') {
      skipped += 1
      continue
    }
    const raw = item as Record<string, unknown>
    if (raw.deletedAt) {
      skipped += 1
      continue
    }
    const name = String(raw.name ?? '').trim()
    if (!name) {
      skipped += 1
      continue
    }
    const gender = genderOf(String(raw.gender ?? ''))
    const dorm = String(raw.dorm ?? raw.dormitory ?? '').trim()
    const suffix = String(raw.idCardSuffix ?? '')
      .trim()
      .slice(0, 4)
    rows.push({
      id: '',
      name,
      ...(gender ? { gender } : {}),
      ...(dorm ? { dorm } : {}),
      ...(suffix ? { idCardSuffix: suffix } : {}),
    })
  }
  return { rows, skipped }
}

/** 文件名：`名单_5人.txt` / `.xlsx` */
export function fileBase(count: number): string {
  return `名单_${count}人`
}
