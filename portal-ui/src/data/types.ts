/** Public, read-only shapes used by the pages. No sensitive fields by design. */
export interface ClassInfo {
  name: string
  grade: string
  welcome: string
  lastUpdated: string
  studentCount: number
}

export interface Student {
  id: string
  name: string
  gender?: '男' | '女'
  dorm?: string
  /** 班级职务（TeacherDesk `Student.cadreRole`） */
  duty?: string
  /**
   * 身份证后四位（v3.9.3 起进快照）。
   *
   * **唯一用途是重名消歧**：名单快选里同名学生在姓名旁显示它，不重名时一律不显示。
   * 完整身份证号从不进快照，这个字段在投影时就被截到 4 位。
   */
  idCardSuffix?: string
  /**
   * 家庭地址（v3.9.3 起进快照，学生档案详情展示用）。
   * 不出现在名单快选的卡片上，也不进名单导出结果。
   */
  familyAddress?: string
  bio?: string
  color?: string
}

export interface Classroom {
  name: string
  rows: number
  cols: number
  blocks: readonly [number, number, number]
  podiumLabel: string
}

export interface Seat {
  row: number
  col: number
  studentId: string | null
}

/** A fictional student-ID placeholder. No real photo or identity data. */
export interface Photo {
  id: string
  title: string
  studentId: string
  /** 证件照 / 生活照；导出快照据实标记，不把生活照冒充证件照。 */
  category?: 'id-photo' | 'life-photo'
  ratio: number
  url: string
  color: string
  available?: boolean
}

/**
 * 三个模块各自的更新时间（已格式化；空串 = 该模块没有可信时间）。
 * v3.9.3 删掉 `schedule`：课程表整页已从导出 HTML 移除，只属于它的时间戳一并删除。
 */
export interface ModuleUpdatedAt {
  students: string
  seats: string
  photos: string
}

/**
 * The only interface pages are allowed to read from.
 * Swap this implementation for an API-backed one later; pages never import demo data directly.
 */
export interface PortalDataSource {
  readonly mode: 'demo' | 'api'
  readonly classInfo: ClassInfo
  readonly updatedAt: ModuleUpdatedAt
  readonly students: readonly Student[]
  readonly classroom: Classroom
  readonly seats: readonly Seat[]
  readonly photos: readonly Photo[]
  studentById(id: string): Student | undefined
  photoUrl(photo: Photo): string
}
