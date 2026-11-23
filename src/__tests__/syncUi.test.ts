/**
 * 数据与同步页的界面守约（v3.9.2）。
 *
 * 同步按钮的圆圈曾经和双箭头同时出现：AppButton 的 `loading` 自己画一个 spinner，
 * 而按钮 slot 里本来就有 RefreshCw。这里钉住「只转原有图标」的结构，避免回归。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync('src/views/Toolbox/index.vue', 'utf8')

describe('数据与同步页文案', () => {
  it('删除说明文字，但保留导出/导入能力', () => {
    expect(source).not.toContain('备份说明：')
    expect(source).not.toContain('它会生成一个 ZIP（内含 backup.json 与照片文件）')
    expect(source).not.toContain('两种文件都能从这里导入；旧版 JSON 备份照常可用')
    expect(source).not.toContain('同步规则：')
    expect(source).toContain('exportBackup')
    expect(source).toContain('restoreFullBackup')
    expect(source).toContain('pickFile')
  })
})

describe('立即同步按钮动画', () => {
  it('不再让 AppButton 画圆圈，只旋转按钮原有的双箭头', () => {
    const button = source.match(/<AppButton[\s\S]*?@click="onCloudRow"[\s\S]*?<\/AppButton>/)?.[0]
    expect(button).toBeDefined()
    expect(button).not.toContain(':loading="cloudBusy"')
    expect(button).toContain('class="sync-icon"')
    expect(button).toContain("'is-spinning': cloudBusy || cloud.status === 'syncing'")
    expect(button).toContain('<RefreshCw')
    expect(source).toContain('@keyframes sync-spin')
  })
})
