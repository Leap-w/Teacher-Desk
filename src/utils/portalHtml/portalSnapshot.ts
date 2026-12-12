/**
 * 单文件 HTML 导出的数据映射（v3.9.0，v3.9.3 删课程表）——纯函数，不读 store / 不碰 DOM，可在 node 里测试。
 *
 * 职责：把 TeacherDesk 的领域数据投影成 Class Portal 的数据契约（PortalSnapshotData），
 * 映射口径与 Portal 前端 `data/index.ts` 保持一致：
 * - 座位固定空位 / 非活跃学生的 studentId 置空；
 * - 照片取全部有效照片（v3.9.1：不再只认「当前证件照」），字节已由调用方缩放并转成 data URL 内联；
 * - 学生只映射名单快选与档案要用的字段：姓名 / 性别 / 宿舍 / 班级职务 /
 *   身份证后四位（**仅重名消歧用**）/ 家庭地址（**仅档案详情用**）；
 *   内部备注 `remark`、电话 `phone`、学号等**不进入快照**。
 *
 * v3.9.3：导出 HTML 的课程表整页删除，`periods` / `week` / `updatedAt.schedule` 随之
 * 从快照里去掉——课程表不再有任何入口，留一份课表数据在 HTML 里只会是死数据。
 *
 * 这里刻意不 import Portal 项目源码（两个工程独立），而是在本文件复刻其数据形状；
 * 界面资源由 portalAssets.ts 固化。改 Portal 契约时要同步这里。
 */
import { DEFAULT_CLASSROOM_CONFIG } from '@/types/classroom'
import type { Student } from '@/types'
import type { Seat } from '@/types/seat'

/** 与 Portal `data/types.ts` 等价的只读数据形状（无敏感字段）。 */
export interface PortalStudent {
  id: string
  name: string
  gender?: '男' | '女'
  dorm?: string
  /** 班级职务（TeacherDesk Student.cadreRole）；参考门户学生卡片的职务徽章与档案「班级职务」都读它。 */
  duty?: string
  /**
   * 身份证后四位（v3.9.3）。
   *
   * **只用于名单快选里的重名消歧**：同名学生在姓名旁显示它，不重名一律不显示；
   * 完整身份证号从不进快照（这里只取 4 位，与 `Student.idCardSuffix` 的既有约束一致）。
   */
  idCardSuffix?: string
  /** 家庭地址（v3.9.3，学生档案详情展示；不进名单快选卡片与名单导出）。 */
  familyAddress?: string
  /**
   * 学生公开介绍。
   *
   * **v3.9.1 起刻意留空、不做任何映射**：TeacherDesk 里没有「学生公开介绍」这个字段，
   * 唯一的自由文本是 `Student.remark`（班主任内部备注，常写家庭情况、情绪、家长沟通要点）。
   * 导出的 HTML 会被转发到学生/家长手里，把内部备注当介绍发出去属于隐私事故，
   * 所以这里宁可空着，也不拿备注顶替。门户在 `bio` 为空时不渲染这一块。
   */
  bio?: string
  color?: string
}
export interface PortalPhoto {
  /** 照片自身的稳定 id（不是学生 id）：一名学生可能同时有证件照与生活照。 */
  id: string
  title: string
  studentId: string
  /** 照片类型；参考门户只呈现「当前证件照」，生活照据实标记、不冒充证件照。 */
  category: 'id-photo' | 'life-photo'
  ratio: number
  url: string
  color: string
  available?: boolean
}
export interface PortalSnapshotData {
  classInfo: {
    name: string
    grade: string
    welcome: string
    lastUpdated: string
    studentCount: number
  }
  updatedAt: { students: string; seats: string; photos: string }
  students: PortalStudent[]
  classroom: {
    name: string
    rows: number
    cols: number
    blocks: readonly [number, number, number]
    podiumLabel: string
  }
  seats: Array<{ row: number; col: number; studentId: string | null }>
  photos: PortalPhoto[]
}

/** 调用方提供的、已读出字节的内联照片。 */
export interface InlinePhotoInput {
  /** 照片记录 id（不是学生 id），保证一名学生多张照片时 key 不冲突。 */
  photoId: string
  studentId: string
  studentName: string
  category: 'id-photo' | 'life-photo'
  dataUrl: string
}

export interface BuildSnapshotInput {
  students: readonly Student[]
  seats: readonly Seat[]
  photos: readonly InlinePhotoInput[]
  /** 快照生成时刻，用于「数据更新至」。 */
  generatedAt: Date
}

function colorFor(value: string): string {
  let hash = 0
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  const palette = ['#2F8F83', '#4B7F9E', '#8A6F9E', '#B07A56', '#5F8F6B', '#A46B6B']
  return palette[hash % palette.length] ?? '#2F8F83'
}

/** 本地日历日时间（与项目其它处一致，不用 toISOString，避免 UTC 偏移）。 */
export function formatLocalDateTime(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 身份证后四位：去空白 + 截到 4 位；空值返回 undefined（不写空键） */
function idCardSuffixOf(student: Student): string | undefined {
  const suffix = student.idCardSuffix?.trim()
  return suffix ? suffix.slice(0, 4) : undefined
}

export function buildPortalSnapshot(input: BuildSnapshotInput): PortalSnapshotData {
  const activeStudents = input.students.filter((student) => !student.deletedAt)
  const activeIds = new Set(activeStudents.map((student) => student.id))

  const students: PortalStudent[] = activeStudents.map((student) => {
    const suffix = idCardSuffixOf(student)
    const familyAddress = student.familyAddress?.trim()
    return {
      id: student.id,
      name: student.name,
      ...(student.gender === 'male'
        ? { gender: '男' as const }
        : student.gender === 'female'
          ? { gender: '女' as const }
          : {}),
      ...(student.dormitory ? { dorm: student.dormitory } : {}),
      ...(student.cadreRole?.trim() ? { duty: student.cadreRole.trim() } : {}),
      ...(suffix ? { idCardSuffix: suffix } : {}),
      ...(familyAddress ? { familyAddress } : {}),
      // 刻意不映射 student.remark / student.phone / student.studentNo：
      // 内部备注不是对外介绍；电话与学号在导出 HTML 的任何页面都不展示。
      color: colorFor(student.id),
    }
  })

  const seats = input.seats.map((seat) => ({
    row: seat.row,
    col: seat.col,
    studentId: seat.studentId && activeIds.has(seat.studentId) ? seat.studentId : null,
  }))

  const photos: PortalPhoto[] = input.photos
    .filter((photo) => activeIds.has(photo.studentId) && photo.dataUrl)
    .map((photo) => ({
      id: photo.photoId,
      title: photo.studentName,
      studentId: photo.studentId,
      category: photo.category,
      ratio: 3 / 4,
      url: photo.dataUrl,
      color: colorFor(photo.studentId),
      available: true,
    }))
    // 与学生列表同口径：按姓名 zh-CN 排；同姓名按证件照优先、照片 id 稳定兜底。
    .sort(
      (a, b) =>
        a.title.localeCompare(b.title, 'zh-CN') ||
        Number(b.category === 'id-photo') - Number(a.category === 'id-photo') ||
        a.id.localeCompare(b.id),
    )

  const stamp = formatLocalDateTime(input.generatedAt)
  const displayName = DEFAULT_CLASSROOM_CONFIG.name

  return {
    classInfo: {
      name: displayName,
      grade: '高一',
      welcome: '欢迎回到班级门户',
      lastUpdated: stamp,
      studentCount: activeStudents.length,
    },
    updatedAt: { students: stamp, seats: stamp, photos: stamp },
    students,
    classroom: {
      name: displayName,
      rows: DEFAULT_CLASSROOM_CONFIG.rows,
      cols: DEFAULT_CLASSROOM_CONFIG.cols,
      blocks: DEFAULT_CLASSROOM_CONFIG.blocks,
      podiumLabel: '讲台',
    },
    seats,
    photos,
  }
}
