/**
 * 导出 HTML 名单文本解析（v3.9.3 修复 P2-3）常驻测试。
 *
 * 被测的是 `portal-ui/src/utils/rosterCore.ts` 的真实实现（不是源码字符串断言）：
 * 它跑在导出 HTML 的 bundle 里，逻辑仍可在 node 里直接跑，所以这里**直接 import**。
 *
 * 钉住一条口径：**字段含义只认表头**。没有表头时，`0101` 这种四位数字可能是学号，
 * 绝不能自动当成身份证后四位——宁可空着，也不生成一个假的尾号。
 */
import { describe, expect, it } from 'vitest'

import {
  buildChipLabels,
  buildNameCounts,
  parseRoster,
  rosterFromBackup,
  rosterToText,
  ROSTER_TEXT_HEADER,
} from '../../portal-ui/src/utils/rosterCore'

describe('导出名单 · 文本解析不猜字段', () => {
  it('无表头的普通文本：四位数字不当身份证后四位', () => {
    const rows = parseRoster('张三,男,男生1栋209,0101')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ name: '张三', gender: '男', dorm: '男生1栋209' })
    expect(rows[0]?.idCardSuffix).toBeUndefined()
  })

  it('无表头时学号 / 考号等长数字也不会落进尾号或寝室', () => {
    const rows = parseRoster('李四 女 女生2栋113 20230101\n王五 男 20230102')
    expect(rows.map((row) => row.idCardSuffix)).toEqual([undefined, undefined])
    expect(rows[0]).toMatchObject({ name: '李四', dorm: '女生2栋113' })
    expect(rows[1]).toMatchObject({ name: '王五', gender: '男' })
    expect(rows[1]?.dorm).toBeUndefined()
  })

  it('有明确表头：身份证后四位可以正确读取', () => {
    const text = ['姓名,性别,寝室,身份证后四位', '赵六,男,男生1栋210,9999'].join('\n')
    const rows = parseRoster(text)
    expect(rows).toEqual([
      { id: '', name: '赵六', gender: '男', dorm: '男生1栋210', idCardSuffix: '9999' },
    ])
  })

  it('表头允许换列序、换分隔符（Tab / 全角逗号都行）', () => {
    const text = ['寝室\t姓名\t身份证尾号\t性别', '女生2栋115\t次仁央金\t328X\t女'].join('\n')
    const rows = parseRoster(text)
    expect(rows[0]).toMatchObject({
      name: '次仁央金',
      gender: '女',
      dorm: '女生2栋115',
      idCardSuffix: '328X',
    })
  })

  it('表头没写尾号列：那几列数字一律不读（学号列不会被当成尾号）', () => {
    const text = ['姓名,性别,寝室,学号', '张三,男,男生1栋209,0101'].join('\n')
    const rows = parseRoster(text)
    expect(rows[0]?.idCardSuffix).toBeUndefined()
    expect(rows[0]?.name).toBe('张三')
  })

  it('「身份证号」整列（完整号码）不会被当四位尾号读进来', () => {
    const text = ['姓名,身份证号', '张三,110101199001013287'].join('\n')
    const rows = parseRoster(text)
    expect(rows[0]?.idCardSuffix).toBeUndefined()
    expect(JSON.stringify(rows)).not.toContain('110101199001013287')
  })

  it('尾号列里不是 3–4 位数字 / X 的值：整格丢弃，不猜', () => {
    const text = ['姓名,身份证后四位', '张三,未知', '李四,12'].join('\n')
    expect(parseRoster(text).map((row) => row.idCardSuffix)).toEqual([undefined, undefined])
  })

  it('缺少尾号时不虚构：空单元格不写成空串反而落键', () => {
    const text = ['姓名,性别,寝室,身份证后四位', '张三,男,男生1栋209,'].join('\n')
    const rows = parseRoster(text)
    expect(rows[0]).not.toHaveProperty('idCardSuffix')
    expect(rows[0]).not.toHaveProperty('studentNo')
  })

  it('单列姓名（带表头 / 不带表头）都能读，且没有尾号', () => {
    expect(parseRoster(['姓名', '张三', '李四'].join('\n')).map((row) => row.name)).toEqual([
      '张三',
      '李四',
    ])
    expect(parseRoster('张三\n李四').map((row) => row.name)).toEqual(['张三', '李四'])
  })

  it('导出文本自带表头，编辑一圈回来尾号仍在（roundtrip）', () => {
    const roster = [
      {
        id: 'a',
        name: '旦增卓玛',
        gender: '女' as const,
        dorm: '女生2栋113',
        idCardSuffix: '3287',
      },
      { id: 'b', name: '李明', gender: '男' as const, dorm: '男生1栋209' },
    ]
    const text = rosterToText(roster)
    expect(text.split('\n')[0]).toBe(ROSTER_TEXT_HEADER.join(','))
    const back = parseRoster(text)
    expect(back.map((row) => [row.name, row.idCardSuffix])).toEqual([
      ['旦增卓玛', '3287'],
      ['李明', undefined],
    ])
  })
})

describe('导出名单 · 备份 JSON 只读可信字段', () => {
  const backup = {
    kind: 'teacherdesk-backup',
    data: {
      'teacherdesk:students': [
        {
          id: 'b1',
          name: '白马央宗',
          gender: 'female',
          dormitory: '女生2栋201',
          idCardSuffix: '1111',
        },
        { id: 'b2', name: '扎西顿珠', gender: 'male', dormitory: '男生1栋301', studentNo: '0101' },
        { id: 'b3', name: '退档的', gender: 'male', deletedAt: '2026-01-01T00:00:00.000Z' },
      ],
    },
  }

  it('结构里的 idCardSuffix 正常读取，学号不被当尾号', () => {
    const result = rosterFromBackup(JSON.stringify(backup))
    expect(result?.rows.map((row) => row.idCardSuffix)).toEqual(['1111', undefined])
    expect(result?.rows[1]).toMatchObject({ name: '扎西顿珠' })
    expect(result?.skipped).toBe(1)
  })

  it('非备份 JSON 返回 null（不把随便一个文件当名单）', () => {
    expect(rosterFromBackup('{"a":1}')).toBeNull()
    expect(rosterFromBackup('不是 JSON')).toBeNull()
  })
})

describe('导出名单 · 已选项可区分（与主站同规则）', () => {
  it('同名同尾号：补寝室 / 临时序号，两两不同', () => {
    const counts = buildNameCounts([
      { name: '白马央宗' },
      { name: '白马央宗' },
      { name: '白马央宗' },
    ])
    const labels = buildChipLabels(
      [
        { id: 'a', name: '白马央宗', idCardSuffix: '1111', dorm: '女生2栋201' },
        { id: 'b', name: '白马央宗', idCardSuffix: '1111', dorm: '女生2栋202' },
        { id: 'c', name: '白马央宗', idCardSuffix: '1111' },
      ],
      counts,
    )
    expect([labels.a, labels.b, labels.c]).toEqual([
      '白马央宗（1111） · 女生2栋201',
      '白马央宗（1111） · 女生2栋202',
      '白马央宗（1111） · 同名项 1',
    ])
    expect(new Set(Object.values(labels)).size).toBe(3)
  })
})
