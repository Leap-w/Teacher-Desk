<script setup lang="ts">
import { formatClock, formatDateOnly } from '@/utils/date'
import type {
  ConflictDetail,
  ConflictPhotoSummary,
  ConflictSideSummary,
} from '@/types/cloudConflict'

/**
 * 冲突裁决前的只读对比（v3.9.2）。
 *
 * 只展示已经读到手的两份数据：记录数、最后修改时间、照片元数据概况、按 id 对齐的差异，
 * 以及每条差异的不同字段。拿不到的信息由数据层填进 `notes`，这里原样显示，
 * 不替云端补内容，也不把「数量不同」说成「谁改了什么」。
 */
defineProps<{ details: readonly ConflictDetail[] }>()

function countText(count: number | null): string {
  return count === null ? '无法读取' : String(count)
}

function timeText(at: number | null): string {
  if (at === null) return '没有记录'
  const date = new Date(at)
  if (Number.isNaN(date.getTime())) return '时间无法识别'
  return `${formatDateOnly(date)} ${formatClock(date)}`
}

function photoText(photo: ConflictPhotoSummary): string {
  const parts = [
    `已上传 ${photo.withFileId} 条`,
    `未上传 ${photo.withoutFileId} 条`,
    `当前证件照 ${photo.currentIdPhotos} 条`,
  ]
  if (photo.deleted > 0) parts.push(`墓碑 ${photo.deleted} 条`)
  return parts.join(' · ')
}

function previewTitle(side: ConflictSideSummary): string {
  return side.unreadable ?? '没有可预览的记录'
}
</script>

<template>
  <div class="compare">
    <p v-if="details.length === 0" class="compare__empty">当前没有可对比的冲突数据。</p>

    <section v-for="detail in details" :key="detail.key" class="compare__module">
      <header class="compare__head">
        <strong>{{ detail.label }}</strong>
        <code>{{ detail.key }}</code>
      </header>

      <div class="compare__grid">
        <div class="compare__side">
          <h4>本机数据</h4>
          <p>记录 {{ countText(detail.local.count) }} 条</p>
          <p>最后修改 {{ timeText(detail.local.updatedAt) }}</p>
          <p v-if="detail.local.photo">照片信息：{{ photoText(detail.local.photo) }}</p>
          <ul v-if="detail.local.preview.length > 0" class="compare__list">
            <li v-for="(row, index) in detail.local.preview" :key="index">
              <span>{{ row.title }}</span>
              <small>{{ row.detail ?? row.id ?? '' }}</small>
            </li>
          </ul>
          <p v-else class="compare__muted">{{ previewTitle(detail.local) }}</p>
        </div>

        <div class="compare__side">
          <h4>云端数据</h4>
          <p>记录 {{ countText(detail.remote.count) }} 条</p>
          <p>最后修改 {{ timeText(detail.remote.updatedAt) }}</p>
          <p v-if="detail.remote.photo">照片信息：{{ photoText(detail.remote.photo) }}</p>
          <ul v-if="detail.remote.preview.length > 0" class="compare__list">
            <li v-for="(row, index) in detail.remote.preview" :key="index">
              <span>{{ row.title }}</span>
              <small>{{ row.detail ?? row.id ?? '' }}</small>
            </li>
          </ul>
          <p v-else class="compare__muted">{{ previewTitle(detail.remote) }}</p>
        </div>
      </div>

      <div class="compare__diff">
        <p class="compare__diff-head">
          按记录 ID 对比：仅本机 {{ detail.diff.localOnly }} 条 · 仅云端
          {{ detail.diff.remoteOnly }} 条 · 两边不同 {{ detail.diff.changed }} 条 · 相同
          {{ detail.diff.same }} 条
        </p>
        <ul v-if="detail.diff.samples.length > 0" class="compare__samples">
          <li v-for="sample in detail.diff.samples" :key="sample.id">
            <code>{{ sample.id }}</code>
            <span>本机：{{ sample.local.title }}</span>
            <span>云端：{{ sample.remote.title }}</span>
            <small>不同字段：{{ sample.local.changedFields.join('、') || '无法逐字段识别' }}</small>
          </li>
        </ul>
        <p v-else class="compare__muted">没有可逐条列出差异的记录（不代表两份完全相同）。</p>
      </div>

      <p v-for="note in detail.notes" :key="note" class="compare__note">{{ note }}</p>
    </section>
  </div>
</template>

<style scoped>
.compare {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  max-height: 56vh;
  overflow-y: auto;
}

.compare__empty,
.compare__muted {
  margin: 0;
  color: var(--color-text-tertiary);
  font-size: var(--text-sm);
}

.compare__module {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--spacing-md);
  border: var(--border-hairline-width) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg-subtle);
}

.compare__head {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
}

.compare__head strong {
  font-size: var(--text-md);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-primary);
}

.compare__head code {
  font-size: var(--font-caption);
  color: var(--color-text-tertiary);
  word-break: break-all;
}

.compare__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--spacing-md);
}

.compare__side {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.compare__side h4 {
  margin: 0 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-secondary);
}

.compare__side p,
.compare__diff p,
.compare__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.compare__list,
.compare__samples {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.compare__list li,
.compare__samples li {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.compare__list small,
.compare__samples small,
.compare__samples code {
  font-size: var(--font-caption);
  color: var(--color-text-tertiary);
  word-break: break-all;
}

.compare__diff {
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
}

.compare__diff-head {
  font-weight: var(--font-weight-medium);
}

.compare__note {
  color: var(--color-text-tertiary);
  font-size: var(--font-caption);
}

@media (max-width: 640px) {
  .compare__grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
