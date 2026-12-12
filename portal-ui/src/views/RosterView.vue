<script setup lang="ts">
/**
 * 导出 HTML 的「名单快选」页（v3.9.3，替换掉已删除的课程表）。
 *
 * 功能取自参考页《名单快选.html》：搜索 / 性别筛选 / 点选 / 全选 / 反选 / 只看已选 /
 * 清空（可撤销）/ 已选 chips 单项移除 / 复制文字（失败转手动复制）/ TXT / Excel
 * （名单 + 分男女）/ 编辑名单 / 导入 TXT·CSV / 导入 TeacherDesk 备份 JSON / 恢复导出名单。
 *
 * 与参考页的关键差异（本次需求要求）：
 * - **名单来自导出时的真实快照**，不是示例学生，也没有「恢复默认的 6 人」；
 * - **不写 localStorage**：名单编辑只在本次打开期间有效，刷新即回到快照，
 *   选择状态同理（需求 4.5）；
 * - 卡片只显示姓名 / 重名时的身份证后四位 / 寝室。
 */
import { computed, nextTick, ref } from 'vue'
import { portalData } from '../data'
import Icon from '../components/Icon.vue'
import { buildXlsxBytes } from '../utils/xlsx'
import {
  COPY_TIMEOUT_MS,
  copyText as writeClipboard,
  legacyCopy,
  type CopyPorts,
  type CopyResult,
  type LegacyCopyDom,
} from '../utils/clipboard'
import {
  assignIds,
  buildNameCounts,
  buildChipLabels,
  buildTxt,
  disambiguatorOf,
  fileBase,
  genderCounts,
  genderSheet,
  isAmbiguous,
  nameSheet,
  parseRoster,
  rosterFromBackup,
  rosterToText,
  rowsFromSnapshot,
  visibleRows,
  type GenderFilter,
  type RosterRow,
} from '../utils/rosterCore'

/** 导出时嵌入的在读学生快照 —— 「恢复导出名单」恢复的就是这一份 */
const snapshotRows = rowsFromSnapshot(portalData.students)

const roster = ref<RosterRow[]>(snapshotRows.map((row) => ({ ...row })))
const selected = ref<ReadonlySet<string>>(new Set())
const keyword = ref('')
const gender = ref<GenderFilter>('all')
const onlySelected = ref(false)

const nameCounts = computed(() => buildNameCounts(roster.value))

const view = computed(() => ({
  keyword: keyword.value,
  gender: gender.value,
  onlySelected: onlySelected.value,
  selected: selected.value,
}))

const visible = computed(() => visibleRows(roster.value, view.value))
const counts = computed(() => genderCounts(roster.value))
const selectedRows = computed(() => roster.value.filter((row) => selected.value.has(row.id)))

const genderChips: ReadonlyArray<{ value: GenderFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: '男', label: '男生' },
  { value: '女', label: '女生' },
]

function countOf(value: GenderFilter): number {
  if (value === 'all') return counts.value.all
  return value === '男' ? counts.value.male : counts.value.female
}

function toggle(id: string): void {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
  vibrate()
}

function vibrate(): void {
  try {
    navigator.vibrate?.(6)
  } catch {
    /* 部分浏览器不支持：忽略 */
  }
}

function selectAllVisible(): void {
  const next = new Set(selected.value)
  for (const row of visible.value) next.add(row.id)
  selected.value = next
}

function invertVisible(): void {
  const next = new Set(selected.value)
  for (const row of visible.value) {
    if (next.has(row.id)) next.delete(row.id)
    else next.add(row.id)
  }
  selected.value = next
}

/** 清空三个筛选条件（搜索 / 性别 / 只看已选），不清选择 */
function resetFilters(): void {
  keyword.value = ''
  gender.value = 'all'
  onlySelected.value = false
}

function clearSelection(): void {
  if (!selected.value.size) return
  const snapshot = selected.value
  selected.value = new Set()
  showToast('已清空所选', {
    label: '撤销',
    onClick: () => {
      selected.value = snapshot
    },
  })
}

/* ---------------- 提示 ---------------- */

const toast = ref({ visible: false, message: '', action: '' })
let toastTimer: number | undefined
let toastAction: (() => void) | null = null

function showToast(message: string, action?: { label: string; onClick: () => void }): void {
  toast.value = { visible: true, message, action: action?.label ?? '' }
  toastAction = action?.onClick ?? null
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(
    () => {
      toast.value = { ...toast.value, visible: false }
      toastAction = null
    },
    action ? 6000 : 2600,
  )
}

function runToastAction(): void {
  const handler = toastAction
  toast.value = { ...toast.value, visible: false }
  toastAction = null
  window.clearTimeout(toastTimer)
  handler?.()
}

/* ---------------- 复制 / 下载 ---------------- */

/** 把 `document` 收窄成 `legacyCopy` 需要的那几样；真实库由适配层兜住，调用点不写断言 */
const browserDom: LegacyCopyDom<HTMLTextAreaElement> = {
  createElement: () => document.createElement('textarea'),
  body: {
    appendChild: (node) => document.body.appendChild(node),
    removeChild: (node) => document.body.removeChild(node),
  },
  execCommand: (command) => document.execCommand(command),
}

/**
 * 现拼注入点。
 *
 * 判断顺序值得留意：`navigator.clipboard` 与 `isSecureContext` 都是**同步**读的，
 * 所以「没有 API 就走 execCommand」那条路仍在这次点击的调用栈里——手机上手势没失效。
 */
function copyPorts(): CopyPorts {
  const api = navigator.clipboard
  const usable = !!api && typeof api.writeText === 'function' && window.isSecureContext
  if (usable) {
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

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  window.setTimeout(() => {
    document.body.removeChild(anchor)
    URL.revokeObjectURL(url)
  }, 4000)
}

const selectionNames = (): string[] => selectedRows.value.map((row) => row.name)

const manualCopyText = ref('')
const manualCopyOpen = ref(false)
const manualCopyArea = ref<HTMLTextAreaElement | null>(null)

/**
 * 每次点「复制文字」+1。**只有最后一次点击能改界面**：前一次的结果迟到回来时
 * 序号已经过期，直接丢弃——否则连点两下会看到「失败窗刚开又被成功提示盖掉」。
 */
let copySeq = 0

/** 打开手动复制窗并尽量自动选中。选不中也无妨：文字还在，长按就能手动选 */
async function openManualCopy(text: string, message: string): Promise<void> {
  manualCopyText.value = text
  manualCopyOpen.value = true
  showToast(message)
  await nextTick()
  try {
    manualCopyArea.value?.focus()
    manualCopyArea.value?.select()
  } catch {
    // 老 WebView 上 focus / select 可能抛错；不抛给调用方，也不改「已打开」这个事实
  }
}

/** 关窗顺手清掉临时文案：下次打开不会闪一眼上一批人 */
function closeManualCopy(): void {
  manualCopyOpen.value = false
  manualCopyText.value = ''
}

async function onCopy(): Promise<void> {
  if (!selected.value.size) return showToast('先点几个学生再复制')
  const seq = ++copySeq
  const count = selected.value.size
  const text = buildTxt(selectionNames())

  let result: CopyResult
  try {
    result = await writeClipboard(text, copyPorts())
  } catch {
    // 决策模块本身不该抛；真抛了也按失败走，绝不让界面停在「点了没反应」
    result = { status: 'failed', reason: 'threw' }
  }
  if (seq !== copySeq) return

  if (result.status === 'copied') {
    showToast(`已复制 ${count} 人`)
    return
  }
  if (result.status === 'unverified') {
    // execCommand 只说「命令执行了」，剪贴板有没有内容校验不了 —— 请教师粘贴确认，
    // 并留一个「手动复制」的出口，粘出来是空的还能立刻自救
    showToast('复制命令已执行，请粘贴确认', {
      label: '手动复制',
      onClick: () => {
        void openManualCopy(text, '长按文字全选后复制')
      },
    })
    return
  }
  await openManualCopy(
    text,
    result.reason === 'timeout' ? '复制没有响应，请长按文字复制' : '自动复制失败，请长按文字复制',
  )
}

function onExportTxt(): void {
  if (!selected.value.size) return showToast('先点几个学生再导出')
  const blob = new Blob(['\ufeff' + buildTxt(selectionNames())], {
    type: 'text/plain;charset=utf-8',
  })
  downloadBlob(`${fileBase(selected.value.size)}.txt`, blob)
  showToast(`已导出 ${selected.value.size} 人的 TXT`)
}

function onExportXlsx(): void {
  if (!selected.value.size) return showToast('先点几个学生再导出')
  try {
    const bytes = buildXlsxBytes([nameSheet(selectedRows.value), genderSheet(selectedRows.value)])
    const blob = new Blob([bytes as unknown as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    downloadBlob(`${fileBase(selected.value.size)}.xlsx`, blob)
    showToast('已导出 Excel（名单 / 分男女）')
  } catch (error) {
    showToast(`生成 Excel 失败：${error instanceof Error ? error.message : '未知错误'}`)
  }
}

/* ---------------- 编辑名单 ---------------- */

const rosterOpen = ref(false)
const rosterText = ref('')
const rosterStatus = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
let pendingRows: RosterRow[] | null = null

function decapitalizeFile(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    try {
      return new TextDecoder('gbk').decode(buffer)
    } catch {
      return new TextDecoder('utf-8').decode(buffer)
    }
  }
}

function refreshRosterStatus(): void {
  const rows = parseRoster(rosterText.value)
  if (!rows.length) {
    rosterStatus.value = '还认不出人名，一行写一个试试'
    return
  }
  const duplicates = Object.values(buildNameCounts(rows)).reduce(
    (sum, count) => sum + (count > 1 ? count : 0),
    0,
  )
  rosterStatus.value = `识别到 ${rows.length} 人${
    duplicates ? ` · 其中 ${duplicates} 人同名（优先显示身份证后四位）` : ''
  }`
}

async function openRoster(): Promise<void> {
  pendingRows = null
  rosterText.value = rosterToText(roster.value)
  refreshRosterStatus()
  rosterOpen.value = true
  await nextTick()
}

function saveRoster(): void {
  const rows = pendingRows ?? parseRoster(rosterText.value)
  if (!rows.length) {
    showToast('至少要有一个名字')
    return
  }
  const next = assignIds(rows, roster.value)
  const valid = new Set(next.map((row) => row.id))
  const before = selected.value.size
  roster.value = next
  selected.value = new Set([...selected.value].filter((id) => valid.has(id)))
  rosterOpen.value = false
  pendingRows = null
  keyword.value = ''
  onlySelected.value = false
  const removed = before - selected.value.size
  showToast(
    removed > 0
      ? `名单已更新为 ${next.length} 人，${removed} 名已选学生不在新名单里`
      : `名单已更新为 ${next.length} 人`,
  )
}

function resetRoster(): void {
  pendingRows = null
  rosterText.value = rosterToText(snapshotRows)
  refreshRosterStatus()
  showToast(`已填入导出名单的 ${snapshotRows.length} 人，点「保存」生效`)
}

function pickFile(): void {
  fileInput.value?.click()
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  const reader = new FileReader()
  reader.onload = () => {
    const text = decapitalizeFile(reader.result as ArrayBuffer)
    const backup = rosterFromBackup(text)
    if (backup) {
      if (!backup.rows.length) {
        pendingRows = null
        rosterStatus.value = '这份备份里没有在读学生'
        showToast('备份里没有在读学生')
        return
      }
      pendingRows = assignIds(backup.rows, roster.value)
      rosterText.value = rosterToText(pendingRows)
      rosterStatus.value =
        `已从 TeacherDesk 备份读取 ${backup.rows.length} 名在读学生` +
        (backup.skipped ? `（跳过 ${backup.skipped} 条已退档 / 无效记录）` : '')
      showToast(`已读取备份里的 ${backup.rows.length} 人，点「保存」生效`)
      return
    }
    if (/\.json$/i.test(file.name)) {
      rosterStatus.value = '这不是 TeacherDesk 的备份 JSON'
      showToast('这不是 TeacherDesk 的备份 JSON')
      return
    }
    pendingRows = null
    rosterText.value = text
    refreshRosterStatus()
    showToast(`已读取 ${file.name}，检查后点「保存」`)
  }
  reader.onerror = () => showToast('这个文件读不了，试试另存为 CSV / TXT')
  reader.readAsArrayBuffer(file)
}

/** 已选 chip 文案：重名有尾号用尾号，缺尾号退回「姓名 · 寝室」 */
/** 已选项文案按「这一批已选」重算：同名同尾号时补寝室 / 序号（buildChipLabels） */
const chipLabels = computed(() => buildChipLabels(selectedRows.value, nameCounts.value))

/** 文本框改动即作废「刚从备份读出来的那份」（它带尾号，只对原文本有效） */
function onRosterInput(): void {
  pendingRows = null
  refreshRosterStatus()
}
</script>

<template>
  <div class="page roster">
    <header class="topbar">
      <div class="topbar-text">
        <h1>名单快选</h1>
        <p class="muted">
          共 {{ counts.all }} 人<template v-if="selected.size">
            · 已选 {{ selected.size }} 人</template
          >
        </p>
      </div>
      <button type="button" class="edit-btn" @click="openRoster">编辑名单</button>
    </header>

    <div class="search-box">
      <Icon name="search" :size="18" />
      <input
        v-model="keyword"
        type="search"
        placeholder="搜索姓名 / 寝室 / 身份证后四位"
        aria-label="搜索学生"
        enterkeyhint="search"
        autocomplete="off"
      />
      <button
        v-if="keyword"
        type="button"
        class="clear"
        aria-label="清空搜索"
        @click="keyword = ''"
      >
        <Icon name="close" :size="16" />
      </button>
    </div>

    <div class="chips" role="group" aria-label="性别筛选">
      <button
        v-for="chip in genderChips"
        :key="chip.value"
        type="button"
        class="chip"
        :class="{ 'is-active': gender === chip.value }"
        :aria-pressed="gender === chip.value"
        @click="gender = chip.value"
      >
        {{ chip.label }}<span class="chip-count">{{ countOf(chip.value) }}</span>
      </button>
    </div>

    <div class="list-head">
      <span class="muted">
        {{ onlySelected ? `只看已选 · ${visible.length} 人` : `共 ${visible.length} 人` }}
      </span>
      <div class="quick">
        <button
          type="button"
          class="quick-btn"
          :disabled="!visible.length"
          @click="selectAllVisible"
        >
          全选
        </button>
        <button type="button" class="quick-btn" :disabled="!visible.length" @click="invertVisible">
          反选
        </button>
        <button
          type="button"
          class="quick-btn"
          :class="{ 'is-on': onlySelected }"
          :aria-pressed="onlySelected"
          @click="onlySelected = !onlySelected"
        >
          只看已选
        </button>
        <button
          type="button"
          class="quick-btn danger"
          :disabled="!selected.size"
          @click="clearSelection"
        >
          清空
        </button>
      </div>
    </div>

    <div v-if="visible.length" class="grid" aria-label="学生名单">
      <button
        v-for="row in visible"
        :key="row.id"
        type="button"
        class="stu"
        :class="{ 'is-selected': selected.has(row.id) }"
        :aria-pressed="selected.has(row.id)"
        @click="toggle(row.id)"
      >
        <span class="tick" aria-hidden="true">
          <Icon v-if="selected.has(row.id)" name="check" :size="13" />
        </span>
        <span class="nm">
          <span class="nm-text">{{ row.name }}</span>
          <span v-if="disambiguatorOf(row, nameCounts)" class="disamb">
            （{{ disambiguatorOf(row, nameCounts) }}）
          </span>
          <span
            v-else-if="isAmbiguous(row, nameCounts)"
            class="amb"
            title="同名且未填身份证后四位，请按寝室区分"
            >同名</span
          >
        </span>
        <span v-if="row.dorm" class="meta">
          <Icon name="home" :size="13" />
          <span class="dorm">{{ row.dorm }}</span>
        </span>
        <span v-else class="meta is-empty">寝室未分配</span>
      </button>
    </div>

    <div v-else class="empty card">
      <Icon name="users" :size="26" />
      <p>
        {{ roster.length ? (onlySelected ? '还没有选中学生' : '没有匹配的学生') : '还没有名单' }}
      </p>
      <button v-if="roster.length" type="button" class="empty-btn" @click="resetFilters">
        清除筛选
      </button>
      <button v-else type="button" class="empty-btn" @click="openRoster">编辑名单</button>
    </div>

    <p class="footnote">名单来自导出时的班级数据 · 选择只保留在本次打开期间，刷新即清空。</p>

    <!-- 底部操作栏（在底部导航之上，避开 iOS 安全区） -->
    <div v-if="selected.size" class="dock">
      <div class="dock-chips">
        <button
          v-for="row in selectedRows"
          :key="row.id"
          type="button"
          class="sel-chip"
          :title="`移除 ${row.name}`"
          @click="toggle(row.id)"
        >
          <span>{{ chipLabels[row.id] }}</span>
          <b aria-hidden="true">×</b>
          <span class="sr-only">移除</span>
        </button>
      </div>
      <div class="dock-row">
        <div class="count">
          <b>{{ selected.size }}</b
          ><span>人已选</span>
        </div>
        <button type="button" class="btn secondary" @click="onCopy">复制文字</button>
        <button type="button" class="btn secondary" @click="onExportTxt">导出 TXT</button>
        <button type="button" class="btn primary" @click="onExportXlsx">导出 Excel</button>
      </div>
    </div>

    <!-- 编辑名单 -->
    <div v-if="rosterOpen" class="overlay" @click.self="rosterOpen = false">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="编辑名单">
        <div class="sheet-head">
          <h2>编辑名单</h2>
          <button type="button" class="icon-btn" aria-label="关闭" @click="rosterOpen = false">
            <Icon name="close" :size="18" />
          </button>
        </div>
        <p class="hint">
          一行一人，<b>首行表头请保留</b>：<code>姓名,性别,寝室,身份证后四位</code><br />
          后几项可省略；逗号、空格、Tab 都行，性别写「男 / 女」。<br />
          没有表头时只认姓名 / 性别 / 寝室——学号、编号等数字不会被当成身份证后四位。
        </p>
        <textarea
          v-model="rosterText"
          class="roster-text"
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
          placeholder="旦增卓玛,女,女生2栋113,3287"
          @input="onRosterInput"
        ></textarea>
        <p class="sheet-status">{{ rosterStatus }}</p>
        <div class="sheet-links">
          <button type="button" class="quiet" @click="pickFile">导入文件</button>
          <button type="button" class="quiet" @click="resetRoster">恢复导出名单</button>
        </div>
        <div class="sheet-actions">
          <button type="button" class="btn ghost" @click="rosterOpen = false">取消</button>
          <button type="button" class="btn primary" @click="saveRoster">保存</button>
        </div>
        <input
          ref="fileInput"
          type="file"
          accept=".txt,.csv,.json,text/plain,text/csv,application/json"
          hidden
          @change="onFileChange"
        />
      </div>
    </div>

    <!-- 复制失败 / 结果未知时的兜底：文字已自动选中，选不中也能长按手动选 -->
    <div v-if="manualCopyOpen" class="overlay" @click.self="closeManualCopy">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="手动复制">
        <div class="sheet-head">
          <h2>手动复制</h2>
          <button type="button" class="icon-btn" aria-label="关闭" @click="closeManualCopy">
            <Icon name="close" :size="18" />
          </button>
        </div>
        <p class="hint">长按下面的文字 → 全选 → 点系统菜单里的「拷贝 / 复制」。</p>
        <textarea
          ref="manualCopyArea"
          v-model="manualCopyText"
          class="roster-text is-readonly"
          readonly
        ></textarea>
        <div class="sheet-actions">
          <button type="button" class="btn primary" @click="closeManualCopy">关闭</button>
        </div>
      </div>
    </div>

    <div v-if="toast.visible" class="toast" role="status" aria-live="polite">
      <span>{{ toast.message }}</span>
      <button v-if="toast.action" type="button" @click="runToastAction">{{ toast.action }}</button>
    </div>
  </div>
</template>

<style scoped>
.roster {
  padding-bottom: calc(var(--nav-height) + var(--safe-bottom) + 180px);
}

.topbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.topbar h1 {
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.topbar p {
  margin-top: 4px;
  font-size: 12px;
}

.edit-btn {
  flex: none;
  min-height: 38px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--bg-card);
  color: var(--primary);
  font-size: 13px;
  font-weight: 500;
}

.search-box {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 46px;
  margin-top: var(--space-4);
  padding: 0 var(--space-3);
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  color: var(--text-sub);
}

.search-box:focus-within {
  border-color: var(--primary-ring);
}

.search-box input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  font-size: 15px;
}

.search-box input::placeholder {
  color: var(--text-sub);
}

.search-box .clear {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 50%;
  background: var(--bg-subtle);
  color: var(--text-sub);
}

.chips {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-3);
}

.chip {
  flex: 1;
  min-height: 40px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--bg-card);
  color: var(--text-sub);
  font-size: 13px;
  font-weight: 500;
}

.chip.is-active {
  background: var(--primary-soft);
  border-color: var(--primary-ring);
  color: var(--primary);
}

.chip-count {
  margin-left: 5px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}

.list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin: var(--space-4) 0 var(--space-3);
  font-size: 12px;
}

.quick {
  display: flex;
  gap: 2px;
}

.quick-btn {
  min-height: 32px;
  padding: 0 9px;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--text-sub);
  font-size: 12px;
  font-weight: 500;
}

.quick-btn.is-on {
  background: var(--primary-soft);
  color: var(--primary);
}

.quick-btn.danger {
  color: var(--danger, #c2676a);
}

.quick-btn:disabled {
  opacity: 0.4;
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}

.stu {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  min-width: 0;
  min-height: 78px;
  padding: 12px 12px 12px 32px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-xs, 0 1px 2px rgba(16, 24, 32, 0.03));
  text-align: left;
  transition:
    border-color 150ms ease,
    background 150ms ease,
    transform 150ms ease;
}

.stu:active {
  transform: scale(0.985);
}

.stu.is-selected {
  background: var(--primary-soft);
  border-color: var(--primary-ring);
}

.tick {
  position: absolute;
  top: 11px;
  left: 11px;
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border: 1.5px solid var(--border-strong);
  border-radius: 5px;
  color: var(--text-inverse);
}

.stu.is-selected .tick {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

.nm {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 1px;
  max-width: 100%;
  color: var(--text-main);
  font-size: 16px;
  font-weight: 600;
  line-height: 1.25;
}

/* 姓名整块不拆字：360px 窄屏上宁可让「（3287）」落到第二行，也不要把姓名断成两半 */
.nm-text,
.disamb {
  white-space: nowrap;
}

.disamb {
  color: var(--text-sub);
  font-size: 11px;
  font-weight: 400;
}

.amb {
  flex: none;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: rgba(194, 103, 106, 0.14);
  color: var(--danger, #c2676a);
  font-size: 10px;
  font-weight: 500;
  line-height: 15px;
}

.meta {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  color: var(--text-sub);
  font-size: 12px;
}

.meta.is-empty {
  opacity: 0.7;
}

.dorm {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: var(--space-10) var(--space-4);
  color: var(--primary);
  text-align: center;
}

.empty p {
  color: var(--text-main);
  font-size: 14px;
  font-weight: 600;
}

.empty-btn {
  min-height: 44px;
  padding: 0 var(--space-4);
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 13px;
  font-weight: 500;
}

.footnote {
  margin-top: var(--space-5);
  color: var(--text-sub);
  font-size: 11px;
  line-height: 1.6;
}

/* 底部操作栏：压住底部导航之上，避开 Home 指示条 */
.dock {
  position: fixed;
  z-index: 40;
  left: 0;
  right: 0;
  bottom: calc(var(--nav-height) + var(--safe-bottom));
  padding: 10px var(--space-4) 10px;
  background: var(--dock-bg, rgba(255, 255, 255, 0.96));
  backdrop-filter: saturate(180%) blur(16px);
  -webkit-backdrop-filter: saturate(180%) blur(16px);
  border-top: 1px solid var(--border);
}

@media (min-width: 768px) {
  .dock {
    left: 50%;
    right: auto;
    transform: translateX(-50%);
    width: min(720px, 100%);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    bottom: calc(var(--nav-height) + var(--safe-bottom) + 20px);
  }
}

.dock-chips {
  display: flex;
  gap: 6px;
  padding-bottom: 10px;
  overflow-x: auto;
  scrollbar-width: none;
}

.dock-chips::-webkit-scrollbar {
  display: none;
}

.sel-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 60vw;
  padding: 5px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--bg-subtle);
  color: var(--text-main);
  font-size: 12px;
}

.sel-chip b {
  color: var(--text-sub);
  font-size: 13px;
  font-weight: 500;
}

.dock-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.count {
  display: flex;
  flex: none;
  align-items: baseline;
  gap: 2px;
  color: var(--text-sub);
  font-size: 10px;
  line-height: 1.1;
  white-space: nowrap;
}

.count b {
  color: var(--text-main);
  font-size: 18px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

/* 三个按钮要在 390px 宽度里并排放下：12px 字号 + 8px 内边距，长标签也不换行 */
.btn {
  min-height: 44px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.btn.secondary {
  flex: 1 1 0;
  background: var(--bg-subtle);
  border-color: var(--border);
  color: var(--text-main);
}

.btn.primary {
  flex: 1.15 1 0;
  background: var(--primary);
  color: #fff;
}

.btn.ghost {
  flex: 1;
  background: transparent;
  border-color: var(--border);
  color: var(--text-sub);
}

/* 弹层 */
.overlay {
  position: fixed;
  z-index: 300;
  inset: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(16, 24, 32, 0.34);
}

.sheet {
  width: 100%;
  max-height: 88vh;
  overflow-y: auto;
  padding: var(--space-3) var(--space-5) calc(var(--space-6) + var(--safe-bottom));
  background: var(--bg-card);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  box-shadow: var(--shadow-pop);
}

@media (min-width: 768px) {
  .overlay {
    align-items: center;
    padding: var(--space-6);
  }

  .sheet {
    max-width: 520px;
    border-radius: var(--radius-lg);
    padding-bottom: var(--space-6);
  }
}

.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.sheet-head h2 {
  font-size: 18px;
  font-weight: 600;
}

.icon-btn {
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: var(--bg-subtle);
  color: var(--text-sub);
}

.hint {
  margin-top: var(--space-3);
  color: var(--text-sub);
  font-size: 12px;
  line-height: 1.7;
}

.hint code {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--bg-subtle);
  font-size: 11px;
}

.roster-text {
  width: 100%;
  min-height: 160px;
  margin-top: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg-page);
  color: var(--text-main);
  font-family: var(--font-sans);
  font-size: 13px;
  line-height: 1.7;
  resize: vertical;
}

.roster-text:focus {
  outline: none;
  border-color: var(--primary-ring);
}

.roster-text.is-readonly {
  background: var(--bg-subtle);
}

.sheet-status {
  min-height: 18px;
  margin-top: 8px;
  color: var(--text-sub);
  font-size: 12px;
}

.sheet-links {
  display: flex;
  gap: var(--space-4);
  margin-top: var(--space-3);
}

.quiet {
  min-height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--primary);
  font-size: 13px;
  font-weight: 500;
}

.sheet-actions {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-4);
}

.toast {
  position: fixed;
  z-index: 400;
  left: 50%;
  bottom: calc(var(--nav-height) + var(--safe-bottom) + 150px);
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: var(--space-3);
  max-width: min(88vw, 420px);
  padding: 10px 14px;
  background: rgba(16, 24, 32, 0.92);
  border-radius: var(--radius-pill);
  color: #f4f6f7;
  font-size: 13px;
  box-shadow: var(--shadow-pop);
}

.toast button {
  border: 0;
  background: transparent;
  color: var(--primary);
  font-size: 13px;
  font-weight: 600;
}

@media (min-width: 700px) {
  .grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
