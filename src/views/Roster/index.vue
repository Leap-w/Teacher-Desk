<script setup lang="ts">
/**
 * 名单快选（`/class/roster`，v3.9.3）。
 *
 * 用途：点名、活动分组、发通知前「把要用的那几个人挑出来」，然后复制或导出。
 *
 * ## 数据从哪来
 * 只读 `useStudentStore().activeStudents`（已剔除 `deletedAt` 的退档学生），
 * 不读 mock / seed，不要求重新导入，也不新建任何学生仓库。
 *
 * ## 选择结果去哪
 * **哪也不去。** 只有本页 `selectedIds` 这一个内存 `Set`，不写 localStorage、
 * 不进 Repository、不上云；刷新或离开即清空（需求 3.5）。因此这里刻意没有
 * `watch(..., { deep: true })` 之类的持久化尾巴。
 *
 * ## 卡片只显示三个字段
 * 姓名 / 重名时的身份证后四位 / 寝室（需求 3.2）。学号、家庭地址、电话、
 * 备注都不上卡片；重名判定走全站唯一实现 `formatStudentShortName` 的底层规则
 * （`utils/student.ts::disambiguatorOf`），不在这里另算一套。
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { Check, Copy, Download, Home, Search, Users } from 'lucide-vue-next'

import { AppButton, AppCard, AppInput, AppSegmented, EmptyState } from '@/components/ui'
import { useToast } from '@/composables/useToast'
import { useStudentStore } from '@/stores/student'
import {
  COPY_TIMEOUT_MS,
  copyText as writeClipboard,
  legacyCopy,
  type CopyPorts,
  type CopyResult,
  type LegacyCopyDom,
} from '@/utils/clipboard'
import { downloadXlsxBuffer, buildXlsxBook } from '@/utils/xlsxBook'
import {
  EMPTY_ROSTER_FILTER,
  buildRosterChipLabels,
  buildRosterSheets,
  buildRosterTxt,
  filterRosterStudents,
  isRosterNameAmbiguous,
  rosterFilename,
  rosterGenderCounts,
  rosterSuffixOf,
  toRosterPickStudent,
  type RosterGenderFilter,
} from '@/utils/rosterPicker'

const studentStore = useStudentStore()
const toast = useToast()

/** 在读学生的最小投影：卡片只需要三个字段（学号 / 地址 / 电话等一律不进来） */
const roster = computed(() => studentStore.activeStudents.map(toRosterPickStudent))

/**
 * 临时选择状态。**故意用 `ref<Set>` + 整体替换**：`Set` 的增删不会触发 Vue 的
 * 依赖追踪，就地 `add` 后界面不动；整体换一个新的 Set 才能让计算属性重算。
 */
const selectedIds = ref<ReadonlySet<string>>(new Set())

const keyword = ref('')
const gender = ref<RosterGenderFilter>('all')
const onlySelected = ref(false)

const filter = computed(() => ({
  ...EMPTY_ROSTER_FILTER,
  keyword: keyword.value,
  gender: gender.value,
  onlySelected: onlySelected.value,
  selectedIds: selectedIds.value,
}))

const visibleStudents = computed(() => filterRosterStudents(roster.value, filter.value))

const counts = computed(() => rosterGenderCounts(roster.value))

/** 性别三段：人数直接写在标签上，教师一眼知道「男生有几个」 */
const genderOptions = computed(() => [
  { value: 'all' as const, label: `全部 ${counts.value.all}` },
  { value: 'male' as const, label: `男生 ${counts.value.male}` },
  { value: 'female' as const, label: `女生 ${counts.value.female}` },
])

/** 已选学生按名单顺序排（不是点选顺序）：导出的名单稳定，不随点击先后抖动 */
const selectedStudents = computed(() => roster.value.filter((s) => selectedIds.value.has(s.id)))

/**
 * 重名后缀 / 「同名但缺尾号」/ 已选行文案，各自先算成一张 id → 值的表。
 * 不在模板里反复调 `disambiguatorOf`：同一张卡片会因此重算两遍，
 * 而这三张表随「名册 + 选择」变化，一次算完整页共用。
 */
const suffixById = computed(() => {
  const map = new Map<string, string>()
  for (const student of roster.value) {
    const suffix = rosterSuffixOf(student, studentStore.nameCounts)
    if (suffix) map.set(student.id, suffix)
  }
  return map
})

const ambiguousIds = computed(
  () =>
    new Set(
      roster.value
        .filter((student) => isRosterNameAmbiguous(student, studentStore.nameCounts))
        .map((student) => student.id),
    ),
)

/** 已选项文案随「已选这一批」重算：同名同尾号时靠寝室/序号区分（见 buildRosterChipLabels） */
const chipLabelById = computed(() =>
  buildRosterChipLabels(selectedStudents.value, studentStore.nameCounts),
)

const selectedCount = computed(() => selectedStudents.value.length)

const hasRoster = computed(() => roster.value.length > 0)

function toggleSelected(id: string): void {
  const next = new Set(selectedIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selectedIds.value = next
}

function selectAllVisible(): void {
  const next = new Set(selectedIds.value)
  for (const student of visibleStudents.value) next.add(student.id)
  selectedIds.value = next
}

function invertVisible(): void {
  const next = new Set(selectedIds.value)
  for (const student of visibleStudents.value) {
    if (next.has(student.id)) next.delete(student.id)
    else next.add(student.id)
  }
  selectedIds.value = next
}

function clearSelection(): void {
  if (!selectedIds.value.size) return
  selectedIds.value = new Set()
  toast.info('已清空所选')
}

function clearFilters(): void {
  keyword.value = ''
  gender.value = 'all'
  onlySelected.value = false
}

function selectionNames(): string[] {
  return selectedStudents.value.map((student) => student.name)
}

/** 把 `document` 收窄成 `legacyCopy` 需要的那几样，调用点就不写类型断言 */
const browserDom: LegacyCopyDom<HTMLTextAreaElement> = {
  createElement: () => document.createElement('textarea'),
  body: {
    appendChild: (node) => document.body.appendChild(node),
    removeChild: (node) => document.body.removeChild(node),
  },
  execCommand: (command) => document.execCommand(command),
}

/**
 * 现拼注入点。`navigator.clipboard` 与 `isSecureContext` 都是同步读的，
 * 所以「没有 API 就退 execCommand」仍发生在这次点击的调用栈里；而 API 存在却拒绝 /
 * 超时时**不再补** execCommand——手机上手势早失效了，那条路只会假装试过。
 */
function copyPorts(): CopyPorts {
  const api = navigator.clipboard
  if (api && typeof api.writeText === 'function' && window.isSecureContext) {
    return {
      hasClipboard: true,
      writeClipboard: (text) => api.writeText(text),
      execCopy: (text) => legacyCopy(text, browserDom),
      timeoutMs: COPY_TIMEOUT_MS,
    }
  }
  return {
    hasClipboard: false,
    // 走不到（hasClipboard=false 时不会调），给个即刻完成的空实现保持类型完整
    writeClipboard: () => Promise.resolve(),
    execCopy: (text) => legacyCopy(text, browserDom),
    timeoutMs: COPY_TIMEOUT_MS,
  }
}

/**
 * 每次点「复制」+1，只有最后一次点击能改提示。
 * 早先那次迟到的结果回来时序号已过期，直接丢掉，不会盖掉新状态。
 */
let copySeq = 0

async function copySelected(): Promise<void> {
  if (!selectedCount.value) return
  const seq = ++copySeq
  const count = selectedCount.value
  const text = buildRosterTxt(selectionNames())

  let result: CopyResult
  try {
    result = await writeClipboard(text, copyPorts())
  } catch {
    // 决策模块本身不该抛；真抛了也按失败处理，不能静默结束
    result = { status: 'failed', reason: 'threw' }
  }
  if (seq !== copySeq) return

  if (result.status === 'copied') {
    toast.success(`已复制 ${count} 人`)
    return
  }
  if (result.status === 'unverified') {
    // execCommand 返回 true 只代表命令执行了，剪贴板内容校验不了 —— 不报「已复制」
    toast.info('复制命令已执行，请粘贴确认；粘贴为空请改用「导出 TXT」')
    return
  }
  // 拒绝 / 超时 / 抛错：不谎报成功，指一条一定能成的路
  toast.danger('浏览器没有完成复制，请改用「导出 TXT」')
}

/** 下载结束后回收 objectURL 的定时器；离开页面时清掉，不留悬挂回调 */
let revokeTimer: number | undefined

onBeforeUnmount(() => {
  if (revokeTimer !== undefined) window.clearTimeout(revokeTimer)
  revokeTimer = undefined
})

function downloadText(text: string, filename: string): boolean {
  try {
    const blob = new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    // 延后一拍再回收：立刻 revoke 有概率打断还没开始的下载（utils/backup.ts 同款处理）
    if (revokeTimer !== undefined) window.clearTimeout(revokeTimer)
    revokeTimer = window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  } catch {
    return false
  }
}

function exportTxt(): void {
  if (!selectedCount.value) return
  const ok = downloadText(
    buildRosterTxt(selectionNames()),
    rosterFilename(selectedCount.value, 'txt'),
  )
  if (ok) toast.success(`已导出 ${selectedCount.value} 人的 TXT`)
  else toast.danger('浏览器未接受下载')
}

async function exportXlsx(): Promise<void> {
  if (!selectedCount.value) return
  const buffer = await buildXlsxBook(buildRosterSheets(selectedStudents.value))
  if (!buffer) {
    toast.danger('生成 Excel 失败')
    return
  }
  if (!downloadXlsxBuffer(buffer, rosterFilename(selectedCount.value, 'xlsx'))) {
    toast.danger('浏览器未接受下载')
    return
  }
  toast.success('已导出 Excel（名单 / 分男女）')
}
</script>

<template>
  <div class="roster-page">
    <header class="roster-toolbar">
      <label class="roster-search">
        <Search :size="16" :stroke-width="2" aria-hidden="true" />
        <AppInput
          v-model="keyword"
          placeholder="搜索姓名 / 寝室 / 身份证后四位"
          size="sm"
          clearable
        />
      </label>
      <AppSegmented
        v-if="hasRoster"
        v-model="gender"
        :options="genderOptions"
        label="按性别筛选"
        class="roster-gender"
      />
      <div class="roster-actions">
        <AppButton
          size="sm"
          variant="ghost"
          :disabled="!visibleStudents.length"
          @click="selectAllVisible"
        >
          全选
        </AppButton>
        <AppButton
          size="sm"
          variant="ghost"
          :disabled="!visibleStudents.length"
          @click="invertVisible"
        >
          反选
        </AppButton>
        <AppButton
          size="sm"
          variant="ghost"
          :aria-pressed="onlySelected"
          :class="{ 'is-on': onlySelected }"
          @click="onlySelected = !onlySelected"
        >
          只看已选
        </AppButton>
        <AppButton size="sm" variant="ghost" :disabled="!selectedCount" @click="clearSelection">
          清空
        </AppButton>
      </div>
    </header>

    <AppCard v-if="!hasRoster" padding="none">
      <EmptyState
        :icon="Users"
        title="还没有学生"
        description="名单快选直接读学生档案；先在「学生档案」里导入或新增学生，这里就会出现全班名单。"
      />
    </AppCard>

    <div v-else class="roster-body">
      <section class="roster-main" aria-label="学生名单">
        <p class="roster-hint">
          <span v-if="onlySelected">只看已选 · {{ visibleStudents.length }} 人</span>
          <span v-else>共 {{ visibleStudents.length }} 人</span>
          <span class="roster-hint__tip">已选 {{ selectedCount }} 人 · 选择不会保存</span>
        </p>

        <div v-if="visibleStudents.length" class="pick-grid">
          <button
            v-for="student in visibleStudents"
            :key="student.id"
            type="button"
            class="pick-card"
            :class="{ 'is-selected': selectedIds.has(student.id) }"
            :aria-pressed="selectedIds.has(student.id)"
            @click="toggleSelected(student.id)"
          >
            <span class="pick-check" aria-hidden="true">
              <Check v-if="selectedIds.has(student.id)" :size="14" :stroke-width="3" />
            </span>
            <span class="pick-name">
              {{ student.name }}
              <span v-if="suffixById.get(student.id)" class="pick-suffix">
                （{{ suffixById.get(student.id) }}）
              </span>
              <span
                v-else-if="ambiguousIds.has(student.id)"
                class="pick-badge"
                title="同名且未填身份证后四位，请按寝室区分"
              >
                同名
              </span>
            </span>
            <span v-if="student.dormitory" class="pick-dorm">
              <Home :size="13" :stroke-width="2" aria-hidden="true" />
              {{ student.dormitory }}
            </span>
            <span v-else class="pick-dorm is-empty">寝室未分配</span>
          </button>
        </div>

        <AppCard v-else padding="none">
          <EmptyState
            :icon="Search"
            title="这个条件下没有学生"
            :description="
              onlySelected ? '还没有选中学生，先在上面的名单里点几个。' : '换个关键词或性别试试。'
            "
          >
            <AppButton size="sm" variant="secondary" @click="clearFilters">清除筛选条件</AppButton>
          </EmptyState>
        </AppCard>
      </section>

      <aside class="roster-side" aria-label="已选学生">
        <AppCard class="side-card">
          <div class="side-head">
            <div>
              <p class="side-count">{{ selectedCount }}<span> 人已选</span></p>
              <p class="side-sub">选择只在本次使用中有效</p>
            </div>
          </div>

          <div class="side-actions">
            <AppButton
              size="sm"
              variant="secondary"
              :disabled="!selectedCount"
              @click="copySelected"
            >
              <Copy :size="15" :stroke-width="2" aria-hidden="true" />
              复制文字
            </AppButton>
            <AppButton size="sm" variant="secondary" :disabled="!selectedCount" @click="exportTxt">
              <Download :size="15" :stroke-width="2" aria-hidden="true" />
              导出 TXT
            </AppButton>
            <AppButton size="sm" :disabled="!selectedCount" @click="exportXlsx">
              <Download :size="15" :stroke-width="2" aria-hidden="true" />
              导出 Excel
            </AppButton>
          </div>

          <ul v-if="selectedCount" class="side-list">
            <li v-for="student in selectedStudents" :key="student.id">
              <button
                type="button"
                class="side-chip"
                :title="`移除 ${student.name}`"
                @click="toggleSelected(student.id)"
              >
                <span>{{ chipLabelById.get(student.id) }}</span>
                <span class="side-chip__x" aria-hidden="true">×</span>
                <span class="sr-only">移除</span>
              </button>
            </li>
          </ul>
          <p v-else class="side-empty">点卡片把学生加进来。复制与导出都只针对已选的人。</p>
        </AppCard>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.roster-page {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
}

.roster-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

.roster-search {
  display: flex;
  flex: 1 1 240px;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  color: var(--color-text-tertiary);
}

.roster-gender {
  flex: 0 0 auto;
  width: 300px;
  max-width: 100%;
}

.roster-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

/* 「只看已选」是开关，按下时给个底色，别让它看起来像没生效 */
.roster-actions :deep(.is-on) {
  background: var(--color-primary-soft, rgba(47, 143, 131, 0.12));
  color: var(--color-primary);
}

.roster-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--spacing-lg);
  align-items: start;
}

@media (min-width: 1100px) {
  .roster-body {
    grid-template-columns: minmax(0, 1fr) 320px;
  }
}

.roster-main {
  min-width: 0;
}

.roster-hint {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: space-between;
  margin-bottom: var(--space-3);
  color: var(--color-text-secondary);
  font-size: var(--font-secondary);
}

.roster-hint__tip {
  color: var(--color-text-tertiary);
}

/* 桌面端要「充分利用宽度」：自动填充到 6 列，卡片不拉成一张巨牌 */
.pick-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: var(--space-2);
}

.pick-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
  min-height: 84px;
  padding: var(--space-3) var(--space-3) var(--space-3) 34px;
  background: var(--color-bg-white);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-xs);
  text-align: left;
  transition:
    border-color var(--transition-fast),
    background var(--transition-fast),
    transform var(--transition-fast);
}

.pick-card:hover {
  border-color: var(--color-border-strong);
}

.pick-card:active {
  transform: scale(0.99);
}

.pick-card.is-selected {
  background: var(--color-primary-soft, rgba(47, 143, 131, 0.1));
  border-color: var(--color-primary);
}

.pick-check {
  position: absolute;
  top: 12px;
  left: 12px;
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border: 1.5px solid var(--color-border-strong);
  border-radius: 5px;
  color: var(--color-text-inverse);
  background: var(--color-bg-white);
}

.pick-card.is-selected .pick-check {
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.pick-name {
  display: flex;
  align-items: baseline;
  gap: 2px;
  max-width: 100%;
  color: var(--color-text-primary);
  font-size: var(--font-content);
  font-weight: var(--font-weight-semibold);
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.pick-suffix {
  color: var(--color-text-secondary);
  font-size: var(--font-caption, 12px);
  font-weight: var(--font-weight-regular);
}

.pick-badge {
  flex: none;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: var(--radius-full);
  background: var(--color-danger-soft, rgba(194, 103, 106, 0.12));
  color: var(--color-danger, #c2676a);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  line-height: 16px;
}

.pick-dorm {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  color: var(--color-text-secondary);
  font-size: var(--font-caption, 12px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pick-dorm.is-empty {
  color: var(--color-text-tertiary);
}

.roster-side {
  position: sticky;
  top: var(--spacing-lg);
}

@media (max-width: 1099px) {
  /* 单栏时把已选与导出区提到卡片之前：「order」在 grid 布局里同样生效，
     不用绝对定位、不设固定高度，也不影响页面滚动（v3.9.3 修复 P2-1）。
     单栏里这块横着铺满整行会显得松散，所以限宽并把三个按钮并成一行。 */
  .roster-side {
    position: static;
    order: -1;
    width: 100%;
    max-width: 640px;
  }
}

.side-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.side-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.side-count {
  color: var(--color-text-primary);
  font-size: 28px;
  font-weight: var(--font-weight-semibold);
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.side-count span {
  margin-left: 4px;
  color: var(--color-text-secondary);
  font-size: var(--font-secondary);
  font-weight: var(--font-weight-regular);
}

.side-sub {
  margin-top: 6px;
  color: var(--color-text-tertiary);
  font-size: var(--font-caption, 12px);
}

.side-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

.side-actions > :last-child {
  grid-column: 1 / -1;
}

.side-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 320px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.side-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 4px 8px 4px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-bg-subtle);
  color: var(--color-text-primary);
  font-size: var(--font-caption, 12px);
  line-height: 1.5;
}

.side-chip:hover {
  border-color: var(--color-border-strong);
}

.side-chip__x {
  color: var(--color-text-tertiary);
  font-size: 14px;
  line-height: 1;
}

.side-empty {
  color: var(--color-text-tertiary);
  font-size: var(--font-caption, 12px);
  line-height: 1.6;
}

/* ---- P2-1 收尾：单栏时把三个按钮并成一行 ----
   这几条必须写在 `.side-actions` 基础规则**之后**：媒体查询本身不增加特异性，
   写在前面的同权重声明会被后面的基础规则盖掉（先写错过一次，实测仍是两列）。 */
@media (max-width: 1099px) {
  .side-actions {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin-top: 6px;
  }

  .side-actions > :last-child {
    grid-column: auto;
  }

  .side-list {
    max-height: 148px;
  }
}

/* 手机宽度：面板占满一行；三个按钮退回两列 + 主操作独占一行（390px 下三列会把
   「导出 Excel」压到截字，宁可多占一行也不让标签读不全） */
@media (max-width: 420px) {
  .roster-side {
    max-width: none;
  }

  .side-actions {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }

  .side-actions > :last-child {
    grid-column: 1 / -1;
  }
}
</style>
