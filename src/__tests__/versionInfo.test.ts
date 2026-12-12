/**
 * 「我的」页版本信息弹窗（v3.7.7）自检。
 *
 * 这不是「真的检查更新」：不调 GitHub API、不请求远程版本、不接 Releases。
 * 测试要钉住三件事：
 *  ① 版本号来自 package.json，弹窗显示当前版本（v3.9.3 为 `V3.9.3`）；
 *  ② 更新日志集中在 `config/releaseNotes.ts`，当前版本有 2～4 条、与版本号对齐；
 *  ③ 品牌卡片用「检查更新」替换了 GitHub 链接，弹窗复用 AppModal 且没有网络请求。
 */
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { appConfig } from '@/config'
import {
  RELEASE_NOTES,
  currentReleaseDate,
  currentReleaseHighlights,
  currentVersionLabel,
} from '@/config/releaseNotes'

const read = (path: string) => readFileSync(path, 'utf8')

describe('版本信息：当前版本与本地更新日志', () => {
  it('当前版本来自 package.json，弹窗显示口径为 V3.9.3', () => {
    expect(appConfig.version).toBe('3.9.3')
    expect(currentVersionLabel).toBe('V3.9.3')
  })

  it('当前版本在更新日志里有记录，且条目数在 2～4 条之间', () => {
    const note = RELEASE_NOTES.find((item) => item.version === appConfig.version)
    expect(note).toBeDefined()
    expect(note!.highlights.length).toBeGreaterThanOrEqual(2)
    expect(note!.highlights.length).toBeLessThanOrEqual(4)
    expect(currentReleaseHighlights()).toEqual(note!.highlights)
  })

  it('v3.9.3 的更新内容与实际交付一致（不夸大能力）', () => {
    expect(currentReleaseDate()).toBe('2026-12-12')
    const highlights = currentReleaseHighlights()
    expect(highlights).toEqual([
      '班级管理里新增「名单快选」：按姓名、寝室或性别挑人，已选名单能一个个移除，一键复制、导出 TXT 或 Excel（名单 / 分男女两张表）。挑完就结束，不会记进档案，刷新后自动清空。',
      '导出的班级网页把课程表换成了名单快选：手机上也能挑人导出，学生档案里新增家庭地址，并跟随系统深色模式。',
      '同名学生在名单里显示身份证后四位；没填尾号的会标「同名」，靠寝室区分，不会拿别的信息顶替。',
    ])
    // 本次没有交付 Sync v2/v3：更新说明不许把实验能力写成已发布
    const all = highlights.join('')
    for (const forbidden of [
      '自动合并',
      '已上线',
      '已修复',
      '已部署',
      '已解决',
      '多设备同时登录',
      '云端已',
      '人脸',
      '历史版本',
      '记录级版本',
      '三方合并',
      '同步新增',
    ]) {
      expect(all, `更新说明不该出现 ${forbidden}`).not.toContain(forbidden)
    }
  })

  it('v3.9.1 的更新说明仍留在历史记录里', () => {
    const previous = RELEASE_NOTES.find((item) => item.version === '3.9.1')
    expect(previous).toBeDefined()
    expect(previous!.highlights).toHaveLength(4)
  })

  it('每条更新日志都有版本号和非空内容', () => {
    // 数据质量底线；查找逻辑本身允许当前版本暂无记录（此时返回空数组，不编造内容）。
    expect(RELEASE_NOTES.every((note) => note.version && note.highlights.length > 0)).toBe(true)
  })
})

describe('品牌卡片与弹窗的实现约束', () => {
  it('品牌卡片右下角是「检查更新」，GitHub 仓库链接已撤下', () => {
    const source = read('src/views/My/components/AboutCard.vue')
    expect(source).toContain('检查更新')
    expect(source).toContain('aria-haspopup="dialog"')
    expect(source).toContain('VersionModal')
    expect(source).not.toContain('https://github.com')
    expect(source).not.toContain('Github')
  })

  it('弹窗复用 AppModal（ESC / 遮罩 / 滚动锁 / 焦点还原）', () => {
    const source = read('src/views/My/components/VersionModal.vue')
    expect(source).toContain('<AppModal')
    expect(source).toContain('aria-label="版本信息"')
    expect(source).toContain('已经是最新版本')
    expect(source).toContain('本次更新内容')
    expect(source).toContain('currentReleaseDate')
    expect(source).toContain('更新于')
    expect(source).toContain('好的')
  })

  it('弹窗不发起任何网络请求，也不引用 GitHub / Releases', () => {
    const source = read('src/views/My/components/VersionModal.vue')
    for (const forbidden of ['fetch(', 'XMLHttpRequest', 'axios', 'https://', 'github.com']) {
      expect(source, `版本弹窗不该出现 ${forbidden}`).not.toContain(forbidden)
    }
  })
})
