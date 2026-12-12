/**
 * 名单快选（v3.9.3）的纯函数层：筛选 / 重名标注 / 导出文本 / Excel 表结构。
 *
 * 刻意与页面分开：页面只管「谁被选中」这层临时状态，规则都在这里，
 * 因此「重名怎么标」「导出哪两张表」能脱离浏览器直接单测（`rosterPicker.test.ts`）。
 *
 * **这里不产生任何业务数据**：不写 localStorage、不进 Repository、不进云同步。
 * 选择结果只是这名教师这一次点选的一串 id，关掉页面就该消失（页面持有 `Set`）。
 */
import { disambiguatorOf } from '@/utils/student'
import type { XlsxSheetInput } from '@/utils/xlsxBook'
import type { Student } from '@/types'

/** 性别筛选：全部 / 男生 / 女生（与页面上的三段控件同值域） */
export type RosterGenderFilter = 'all' | 'male' | 'female'

/**
 * 名单快选最小的学生投影：**只取卡片要展示与检索的三个字段**。
 *
 * 卡片只显示姓名、重名时的身份证后四位、寝室（需求 3.2）。学号、家庭地址、
 * 电话、备注一律不进这张卡片；学号也不参与检索——它不在教师眼前的卡片上，
 * 能搜到反而是个「看不见却能命中」的惊喜。
 */
export interface RosterPickStudent {
  id: string
  name: string
  gender: Student['gender']
  dormitory?: string
  /** 身份证尾号（4 位，可能含 X）；进检索范围，但**只在重名时上卡片** */
  idCardSuffix?: string
}

/** 把在读学生投影成名单快选要的字段（其余字段一律丢弃，避免顺手渲染出去） */
export function toRosterPickStudent(student: Student): RosterPickStudent {
  const dormitory = student.dormitory?.trim()
  const suffix = student.idCardSuffix?.trim()
  return {
    id: student.id,
    name: student.name,
    gender: student.gender,
    ...(dormitory ? { dormitory } : {}),
    ...(suffix ? { idCardSuffix: suffix } : {}),
  }
}

interface RosterFilter {
  keyword: string
  gender: RosterGenderFilter
  onlySelected: boolean
  selectedIds: ReadonlySet<string>
}

export const EMPTY_ROSTER_FILTER: RosterFilter = {
  keyword: '',
  gender: 'all',
  onlySelected: false,
  selectedIds: new Set(),
}

/**
 * 检索字段：姓名 / 寝室 / 身份证后四位。
 *
 * 允许搜尾号是为了「拿着报名表把人找出来」（与档案页同一理由），
 * 但**搜得到不等于展示**——卡片上仍然只在重名时出现尾号（需求 3.4）。
 */
export function rosterSearchText(student: RosterPickStudent): string {
  return [student.name, student.dormitory ?? '', student.idCardSuffix ?? ''].join(' ').toLowerCase()
}

/** 按关键词 + 性别 + 只看已选筛出一批学生（顺序沿用传入顺序，不重排） */
export function filterRosterStudents(
  students: readonly RosterPickStudent[],
  filter: RosterFilter,
): RosterPickStudent[] {
  const keyword = filter.keyword.trim().toLowerCase()
  return students.filter((student) => {
    if (filter.onlySelected && !filter.selectedIds.has(student.id)) return false
    if (filter.gender !== 'all' && student.gender !== filter.gender) return false
    if (!keyword) return true
    return rosterSearchText(student).includes(keyword)
  })
}

/** 性别计数（三段控件上的数字；不受关键词影响，与筛选前的人数一致） */
export function rosterGenderCounts(students: readonly RosterPickStudent[]): {
  all: number
  male: number
  female: number
} {
  let male = 0
  let female = 0
  for (const student of students) {
    if (student.gender === 'male') male += 1
    else if (student.gender === 'female') female += 1
  }
  return { all: students.length, male, female }
}

/**
 * 卡片上的重名后缀：**只有重名才给值**，且只取身份证尾号（全站唯一规则
 * `utils/student.ts::disambiguatorOf`，这里只做投影，不另写一套判定）。
 */
export function rosterSuffixOf(
  student: RosterPickStudent,
  nameCounts: ReadonlyMap<string, number>,
): string | undefined {
  return disambiguatorOf(student, nameCounts)
}

/**
 * 重名但**没填**身份证尾号 —— 卡片会显示成一个「同名、同寝室甚至完全一样」的方块。
 *
 * 这类学生不能靠编一个尾号（拿学号 / 寝室冒充）解决，需求明确说了不许；
 * 界面的处理是给姓名挂一个「同名」小标，选中列表里再把寝室带上，
 * 让教师至少知道「这两个是不同的孩子，得按寝室分」。
 */
export function isRosterNameAmbiguous(
  student: RosterPickStudent,
  nameCounts: ReadonlyMap<string, number>,
): boolean {
  return (nameCounts.get(student.name) ?? 1) > 1 && !rosterSuffixOf(student, nameCounts)
}

/**
 * 已选列表里的一行文案（**一次算整张表**，因为「要不要补寝室」取决于同一批已选里有没有撞名）。
 *
 * 规则（v3.9.3 修复 P2-2：同名同尾号也能区分）：
 *
 *     姓名不重名              →  张三
 *     重名、尾号不同          →  张三（4321）
 *     重名、尾号相同          →  张三（4321）· 女生2栋113
 *     连寝室也相同 / 为空     →  张三（4321）· 同名项 1 / 同名项 2
 *
 * 三处刻意约束：
 * - 尾号仍然只来自 `Student.idCardSuffix`，**绝不**拿学号或寝室冒充尾号；
 * - 序号只活在这张显示表里（返回值不写盘、不进导出、不进学生档案），
 *   一旦移除其中一位，剩下的人重新编号，界面不会残留「同名项 2」这种空号；
 * - 判重按**当前已选这批人**算：没选进来的人不会把别人的文案挤成带寝室的。
 */
export function buildRosterChipLabels(
  students: readonly RosterPickStudent[],
  nameCounts: ReadonlyMap<string, number>,
): Map<string, string> {
  const baseOf = (student: RosterPickStudent): string => {
    const suffix = rosterSuffixOf(student, nameCounts)
    return suffix ? `${student.name}（${suffix}）` : student.name
  }

  // 先按「姓名 / 姓名（尾号）」分组：只有同组的人才会看到彼此
  const groups = new Map<string, RosterPickStudent[]>()
  for (const student of students) {
    const base = baseOf(student)
    const bucket = groups.get(base)
    if (bucket) bucket.push(student)
    else groups.set(base, [student])
  }

  const labels = new Map<string, string>()
  for (const [base, group] of groups) {
    if (group.length === 1) {
      labels.set(group[0]!.id, base)
      continue
    }

    // 组内寝室出现次数：只出现一次的寝室足以区分，重复或为空的一律走序号
    const dormCounts = new Map<string, number>()
    for (const student of group) {
      const dorm = student.dormitory?.trim() ?? ''
      if (dorm) dormCounts.set(dorm, (dormCounts.get(dorm) ?? 0) + 1)
    }

    let ordinal = 0
    for (const student of group) {
      const dorm = student.dormitory?.trim() ?? ''
      if (dorm && dormCounts.get(dorm) === 1) {
        labels.set(student.id, `${base} · ${dorm}`)
        continue
      }
      ordinal += 1
      labels.set(student.id, `${base} · 同名项 ${ordinal}`)
    }
  }
  return labels
}

/**
 * 复制 / TXT 的正文：**顿号分隔、不带标题与日期**。
 * 与参考页 `buildTxt` 同口径——教师是拿去粘到微信、Excel、请假条里的，
 * 多一个「名单：」前缀就得每次手删。
 */
export function buildRosterTxt(names: readonly string[]): string {
  return names.join('、')
}

/** 「名单」工作表：一列姓名，按名单顺序 */
function buildRosterNameSheet(students: readonly RosterPickStudent[]): XlsxSheetInput {
  return {
    sheetName: '名单',
    headers: ['姓名'],
    rows: students.map((student) => [student.name]),
  }
}

/**
 * 「分男女」工作表：男生一列、女生一列。
 *
 * 性别不是男 / 女的学生（手改缓存、外部导入的脏数据）落进第三列「未标注」，
 * **不硬塞进某一列**——塞进去等于替教师改了档案。没有这类学生时不加这一列。
 */
function buildRosterGenderSheet(students: readonly RosterPickStudent[]): XlsxSheetInput {
  const male: string[] = []
  const female: string[] = []
  const unknown: string[] = []
  for (const student of students) {
    if (student.gender === 'male') male.push(student.name)
    else if (student.gender === 'female') female.push(student.name)
    else unknown.push(student.name)
  }
  const headers = ['男生', '女生'] as string[]
  const columns = [male, female]
  if (unknown.length) {
    headers.push('未标注')
    columns.push(unknown)
  }
  const rows: string[][] = []
  const maxRows = Math.max(male.length, female.length, unknown.length)
  for (let index = 0; index < maxRows; index += 1) {
    rows.push(columns.map((column) => column[index] ?? ''))
  }
  return { sheetName: '分男女', headers, rows }
}

/** Excel 的两张表（顺序与参考页一致：名单 → 分男女） */
export function buildRosterSheets(students: readonly RosterPickStudent[]): XlsxSheetInput[] {
  return [buildRosterNameSheet(students), buildRosterGenderSheet(students)]
}

/** 导出文件名：`名单_5人.txt` / `名单_5人.xlsx`（参考页同款，不带日期） */
export function rosterFilename(count: number, extension: 'txt' | 'xlsx'): string {
  return `名单_${count}人.${extension}`
}
