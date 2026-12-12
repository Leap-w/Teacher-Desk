/**
 * 名单快选（v3.9.3）常驻测试。
 *
 * 钉住三件事：
 * ① 卡片只拿得到「姓名 / 身份证后四位 / 寝室」——学号、家庭地址、电话、备注
 *    在投影这一步就被丢掉，页面不可能顺手渲染出去；
 * ② 重名消歧**只在重名时**给尾号，缺尾号时绝不拿学号或寝室冒充（需求 3.2）；
 *    已选列表必须**逐条可区分**（同名同尾号靠寝室 / 临时序号，v3.9.3 修复 P2-2）;
 * ③ 导出的两张表形状与参考页一致（名单 / 分男女），TXT 是顿号分隔的纯姓名。
 *
 * 另有一条源码级断言：页面不得落盘（选择结果不写 localStorage / 不进仓储）。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import { describe, expect, it } from 'vitest'

import { buildNameCounts } from '@/utils/student'
import {
  buildRosterSheets,
  buildRosterTxt,
  filterRosterStudents,
  buildRosterChipLabels,
  isRosterNameAmbiguous,
  rosterFilename,
  rosterGenderCounts,
  rosterSearchText,
  rosterSuffixOf,
  toRosterPickStudent,
  type RosterPickStudent,
} from '@/utils/rosterPicker'
import type { Student } from '@/types'

function student(overrides: Partial<Student> = {}): Student {
  return {
    id: 's1',
    name: '张三',
    studentNo: '20230101',
    gender: 'male',
    ...overrides,
  }
}

function pick(overrides: Partial<RosterPickStudent> = {}): RosterPickStudent {
  return { id: 'p1', name: '张三', gender: 'male', ...overrides }
}

const FIXED = new Set<string>()

describe('名单快选 · 学生投影', () => {
  it('只保留姓名 / 性别 / 寝室 / 身份证后四位，其余字段一律不进卡片数据', () => {
    const projected = toRosterPickStudent(
      student({
        dormitory: '女生2栋113',
        idCardSuffix: '3287',
        familyAddress: '西藏自治区昌都市卡若区某某村',
        phone: '13900001111',
        remark: '单亲，注意家长沟通',
        cadreRole: '班长',
        tags: ['高个'],
        seatNumber: 12,
      }),
    )
    expect(projected).toEqual({
      id: 's1',
      name: '张三',
      gender: 'male',
      dormitory: '女生2栋113',
      idCardSuffix: '3287',
    })
    // 家庭地址、电话、备注这几个键连影子都不该有
    expect(Object.keys(projected).sort()).toEqual(
      ['dormitory', 'gender', 'id', 'idCardSuffix', 'name'].sort(),
    )
  })

  it('空白寝室 / 空白尾号不写成空串（与项目「空值不落键」的约定一致）', () => {
    const projected = toRosterPickStudent(student({ dormitory: '   ', idCardSuffix: '' }))
    expect(projected.dormitory).toBeUndefined()
    expect(projected.idCardSuffix).toBeUndefined()
  })
})

describe('名单快选 · 筛选与检索', () => {
  const roster: RosterPickStudent[] = [
    pick({
      id: 'a',
      name: '旦增卓玛',
      gender: 'female',
      dormitory: '女生2栋113',
      idCardSuffix: '3287',
    }),
    pick({
      id: 'b',
      name: '旦增卓玛',
      gender: 'female',
      dormitory: '女生2栋114',
      idCardSuffix: '6145',
    }),
    pick({ id: 'c', name: '李明', gender: 'male', dormitory: '男生1栋209' }),
  ]

  it('检索覆盖姓名 / 寝室 / 身份证后四位', () => {
    expect(rosterSearchText(roster[0]!)).toContain('3287')
    const byName = filterRosterStudents(roster, {
      keyword: '李明',
      gender: 'all',
      onlySelected: false,
      selectedIds: FIXED,
    })
    expect(byName.map((s) => s.id)).toEqual(['c'])
    const byDorm = filterRosterStudents(roster, {
      keyword: '2栋114',
      gender: 'all',
      onlySelected: false,
      selectedIds: FIXED,
    })
    expect(byDorm.map((s) => s.id)).toEqual(['b'])
    const bySuffix = filterRosterStudents(roster, {
      keyword: '6145',
      gender: 'all',
      onlySelected: false,
      selectedIds: FIXED,
    })
    expect(bySuffix.map((s) => s.id)).toEqual(['b'])
  })

  it('学号不参与检索（卡片上本来就没有学号）', () => {
    const only = [
      pick({ id: 'a', name: '李明', studentNo: '20230103' } as Partial<RosterPickStudent>),
    ]
    expect(
      filterRosterStudents(only, {
        keyword: '20230103',
        gender: 'all',
        onlySelected: false,
        selectedIds: FIXED,
      }),
    ).toEqual([])
  })

  it('性别筛选与「只看已选」可以叠加', () => {
    const male = filterRosterStudents(roster, {
      keyword: '',
      gender: 'male',
      onlySelected: false,
      selectedIds: FIXED,
    })
    expect(male.map((s) => s.id)).toEqual(['c'])
    const selected = new Set(['b'])
    const onlySelected = filterRosterStudents(roster, {
      keyword: '',
      gender: 'all',
      onlySelected: true,
      selectedIds: selected,
    })
    expect(onlySelected.map((s) => s.id)).toEqual(['b'])
    expect(rosterGenderCounts(roster)).toEqual({ all: 3, male: 1, female: 2 })
  })
})

describe('名单快选 · 重名消歧', () => {
  const counts = buildNameCounts([{ name: '旦增卓玛' }, { name: '旦增卓玛' }, { name: '李明' }])

  it('不重名：不给后缀（界面只显示姓名）', () => {
    expect(rosterSuffixOf(pick({ name: '李明', idCardSuffix: '3287' }), counts)).toBeUndefined()
    expect(isRosterNameAmbiguous(pick({ name: '李明' }), counts)).toBe(false)
  })

  it('重名且填了尾号：后缀就是身份证后四位', () => {
    const target = pick({ name: '旦增卓玛', idCardSuffix: '3287' })
    expect(rosterSuffixOf(target, counts)).toBe('3287')
    expect(isRosterNameAmbiguous(target, counts)).toBe(false)
  })

  it('重名但缺尾号：不冒充尾号，卡片挂「同名」标', () => {
    const target = pick({ name: '旦增卓玛', dormitory: '女生2栋113' })
    expect(rosterSuffixOf(target, counts)).toBeUndefined()
    expect(isRosterNameAmbiguous(target, counts)).toBe(true)
  })

  it('不重名的人即使填了尾号也不显示后缀', () => {
    const labels = buildRosterChipLabels(
      [pick({ id: 'x', name: '李明', idCardSuffix: '3287' })],
      counts,
    )
    expect(labels.get('x')).toBe('李明')
  })
})

/* ---------- 已选列表：逐条可区分（v3.9.3 修复 P2-2） ---------- */

describe('名单快选 · 已选项文案', () => {
  const counts = buildNameCounts([
    { name: '白马央宗' },
    { name: '白马央宗' },
    { name: '白马央宗' },
    { name: '白马央宗' },
  ])
  const labelOf = (list: RosterPickStudent[]) => [...buildRosterChipLabels(list, counts).values()]

  it('同名、尾号不同：显示姓名 + 尾号，互不相同', () => {
    const labels = labelOf([
      pick({ id: 'a', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋201' }),
      pick({ id: 'b', name: '白马央宗', idCardSuffix: '2222', dormitory: '女生2栋202' }),
    ])
    expect(labels).toEqual(['白马央宗（1111）', '白马央宗（2222）'])
  })

  it('同名、同尾号、寝室不同：追加寝室', () => {
    const labels = labelOf([
      pick({ id: 'a', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋212' }),
      pick({ id: 'b', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋114' }),
    ])
    expect(labels).toEqual(['白马央宗（1111） · 女生2栋212', '白马央宗（1111） · 女生2栋114'])
    expect(new Set(labels).size).toBe(2)
  })

  it('同名、同尾号、寝室也相同：退回「同名项 N」临时序号', () => {
    const labels = labelOf([
      pick({ id: 'a', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋212' }),
      pick({ id: 'b', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋212' }),
    ])
    expect(labels).toEqual(['白马央宗（1111） · 同名项 1', '白马央宗（1111） · 同名项 2'])
  })

  it('同名、同尾号、寝室都为空：同样退回临时序号，不编造寝室', () => {
    const labels = labelOf([
      pick({ id: 'a', name: '白马央宗', idCardSuffix: '1111' }),
      pick({ id: 'b', name: '白马央宗', idCardSuffix: '1111' }),
    ])
    expect(labels).toEqual(['白马央宗（1111） · 同名项 1', '白马央宗（1111） · 同名项 2'])
  })

  it('同名缺尾号的两人：仍靠寝室区分（不与「同名项」混用）', () => {
    const labels = labelOf([
      pick({ id: 'a', name: '白马央宗', dormitory: '女生2栋201' }),
      pick({ id: 'b', name: '白马央宗', dormitory: '女生2栋202' }),
    ])
    expect(labels).toEqual(['白马央宗 · 女生2栋201', '白马央宗 · 女生2栋202'])
  })

  it('混合：唯一寝室先用寝室，重复寝室的两人才编号，序号不跳号', () => {
    const labels = labelOf([
      pick({ id: 'a', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋201' }),
      pick({ id: 'b', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋202' }),
      pick({ id: 'c', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋202' }),
    ])
    expect(labels).toEqual([
      '白马央宗（1111） · 女生2栋201',
      '白马央宗（1111） · 同名项 1',
      '白马央宗（1111） · 同名项 2',
    ])
  })

  it('移除其中一位后，剩下的人重新出标签且仍然唯一', () => {
    const both = [
      pick({ id: 'a', name: '白马央宗', idCardSuffix: '1111' }),
      pick({ id: 'b', name: '白马央宗', idCardSuffix: '1111' }),
      pick({ id: 'c', name: '李明', idCardSuffix: '3287' }),
    ]
    const afterRemove = buildRosterChipLabels([both[0]!, both[2]!], counts)
    expect([...afterRemove.values()]).toEqual(['白马央宗（1111）', '李明'])
    // 被移除的那位不在结果里；剩下的同名项恢复成不带序号的写法
    expect(afterRemove.has('b')).toBe(false)
  })

  it('标签表只做展示：每个 id 都有值且互不冲突', () => {
    const list = [
      pick({ id: 'a', name: '白马央宗', idCardSuffix: '1111' }),
      pick({ id: 'b', name: '白马央宗', idCardSuffix: '1111' }),
      pick({ id: 'c', name: '白马央宗', idCardSuffix: '1111', dormitory: '女生2栋201' }),
      pick({ id: 'd', name: '李明' }),
    ]
    const labels = buildRosterChipLabels(list, counts)
    expect(labels.size).toBe(4)
    expect(new Set(labels.values()).size).toBe(4)
  })
})

describe('名单快选 · 导出', () => {
  const roster: RosterPickStudent[] = [
    pick({ id: 'a', name: '旦增卓玛', gender: 'female' }),
    pick({ id: 'b', name: '李明', gender: 'male' }),
    pick({ id: 'c', name: '张浩然', gender: 'male' }),
  ]

  it('复制 / TXT 正文是顿号分隔的纯姓名，不带标题与日期', () => {
    expect(buildRosterTxt(['张三', '李四'])).toBe('张三、李四')
    expect(buildRosterTxt([])).toBe('')
  })

  it('Excel 两张表：名单（一列姓名）→ 分男女（男生 / 女生各一列）', () => {
    const [names, byGender] = buildRosterSheets(roster)
    expect(names).toMatchObject({ sheetName: '名单', headers: ['姓名'] })
    expect(names!.rows).toEqual([['旦增卓玛'], ['李明'], ['张浩然']])
    expect(byGender).toMatchObject({ sheetName: '分男女', headers: ['男生', '女生'] })
    expect(byGender!.rows).toEqual([
      ['李明', '旦增卓玛'],
      ['张浩然', ''],
    ])
  })

  it('性别缺失的学生进「未标注」列，不硬塞进男生或女生', () => {
    const dirty = [
      ...roster,
      // 手改缓存 / 外部导入会漏出非法性别，这里按运行时真实现象模拟
      { id: 'd', name: '无标注', gender: '' as RosterPickStudent['gender'] },
    ]
    const sheet = buildRosterSheets(dirty)[1]!
    expect(sheet.headers).toEqual(['男生', '女生', '未标注'])
    expect(sheet.rows[0]).toEqual(['李明', '旦增卓玛', '无标注'])
  })

  it('文件名带人数、不带日期（与参考页一致）', () => {
    expect(rosterFilename(5, 'txt')).toBe('名单_5人.txt')
    expect(rosterFilename(12, 'xlsx')).toBe('名单_12人.xlsx')
  })
})

/** 源码级断言先剥注释：注释里提到关键词会误伤 not.toContain。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function readRepoFile(relative: string): string {
  return readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), 'utf8')
}

describe('名单快选 · 页面边界（源码级）', () => {
  const source = stripComments(readRepoFile('src/views/Roster/index.vue'))

  it('只读学生档案 store，不碰 mock / seed / 仓储 / 服务层', () => {
    expect(source).toContain('useStudentStore()')
    expect(source).toContain('activeStudents')
    expect(source).not.toContain('mock')
    expect(source).not.toContain('seed-')
    expect(source).not.toContain('@/repositories')
    expect(source).not.toContain('@/services/')
  })

  it('选择结果不落盘：没有 localStorage / sessionStorage / 云同步调用', () => {
    expect(source).not.toContain('localStorage')
    expect(source).not.toContain('sessionStorage')
    expect(source).not.toContain('autoSync')
    expect(source).not.toContain('useSyncEngine')
  })

  it('卡片上没有学号与家庭地址', () => {
    expect(source).not.toContain('studentNo')
    expect(source).not.toContain('familyAddress')
    expect(source).not.toContain('remark')
  })
})
