<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useUiStore } from '../stores/ui.js'
import { useClusterStore } from '../stores/cluster.js'
import { useDashboardStore } from '../stores/dashboard.js'
import WinControls from '../components/WinControls.vue'
import ClusterSwitcher from '../components/ClusterSwitcher.vue'
import OverviewView from './OverviewView.vue'
import IndicesView from './IndicesView.vue'
import ShardsView from './ShardsView.vue'
import TemplatesView from './TemplatesView.vue'
import ConsoleView from './ConsoleView.vue'
import SnapshotView from './SnapshotView.vue'
import CmdPalette from '../components/CmdPalette.vue'
import DashboardView from './DashboardView.vue'
import AlertsView from './AlertsView.vue'
import ConfigView from './ConfigView.vue'
import NodesView from './NodesView.vue'
import TasksView from './TasksView.vue'
import DataView from './DataView.vue'
import SettingsSheet from './SettingsSheet.vue'
import EasyIsland from '../components/EasyIsland.vue'
import { NotificationStack } from '../../../easyui/index.js'

const ui = useUiStore()
const cs = useClusterStore()
// 全局 toast → easyui NotificationStack 岛渲染（数据 props 进 / 关闭事件出，岛无状态）
const toastItems = computed(() => ui.toasts.map((t) => ({
  id: t.id,
  tone: t.kind === 'ok' || t.kind === 'err' || t.kind === 'warn' ? t.kind : 'info',
  title: t.message
})))
function dismissToast(id) { ui.dismissToast(id) }
const firingCount = ref(0)
// 角标实时刷新（主进程告警变化推送 + 每 30s 兜底）
function refreshFiring() {
  if (ui.connected) window.obsidian.alertsList().then((r) => { if (r.ok) firingCount.value = r.firing }).catch(() => {})
}
window.obsidian.onAlertChanged(() => { refreshFiring() })
setInterval(refreshFiring, 30000)

/* ── 运行中任务徽标（PRD F8）：只计运行超 5s 的长任务，30s 兜底轮询；点击跳任务页 ── */
const taskCount = ref(0)
function refreshTasks() {
  if (!ui.connected) { taskCount.value = 0; return }
  window.obsidian.tasksList().then((r) => {
    if (r.ok) taskCount.value = (r.tasks || []).filter((t) => t.runningMs > 5000).length
  }).catch(() => {})
}
const taskTimer = setInterval(refreshTasks, 30000)
watch(() => ui.connected, (on) => { if (on) refreshTasks(); else taskCount.value = 0 })
onMounted(() => { if (ui.connected) refreshTasks() })
onBeforeUnmount(() => { clearInterval(taskTimer) })

/* ── 侧栏收起（v9）：悬浮左上角 logo 显现切换钮；状态持久化（'1' 显式判断，防 || 吞 0） ── */
const railCollapsed = ref(localStorage.getItem('ob-rail') === '1')
function toggleRail() {
  railCollapsed.value = !railCollapsed.value
  localStorage.setItem('ob-rail', railCollapsed.value ? '1' : '0')
}

/* ── 顶栏集群档案 chips（v9：总览单行档案条上移至此） ── */
const luceneVer = computed(() => (cs.rootInfo && cs.rootInfo.version ? cs.rootInfo.version.lucene_version : null))
const buildDate = computed(() => (cs.rootInfo && cs.rootInfo.version && cs.rootInfo.version.build_date ? cs.rootInfo.version.build_date.slice(0, 10) : null))
const uuidShort = computed(() => (cs.health && cs.health.cluster_uuid ? cs.health.cluster_uuid.slice(0, 8) + '…' : null))
const uuidFull = computed(() => (cs.health && cs.health.cluster_uuid) || '')

// 调试/冒烟通道：本机单用户工具，store 不含凭据；生产打包同样暴露（README 注明）
window.__stores = { ui, cluster: cs, dashboard: useDashboardStore() }
const settingsOpen = ref(false)
const cmdOpen = ref(false)
function onGlobalKey(e) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { cmdOpen.value = !cmdOpen.value; e.preventDefault() }
}
onMounted(() => window.addEventListener('keydown', onGlobalKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKey))
const activeView = computed({
  get: () => ui.activeView,
  set: (v) => { ui.activeView = v }
})

const navItems = [
  { id: 'overview', label: '总览', icon: 'i-activity', disabled: false },
  { id: 'indices', label: '索引', icon: 'i-layers', disabled: false },
  { id: 'shards', label: '分片', icon: 'i-hard', disabled: false },
  { id: 'data', label: '数据', icon: 'i-db', disabled: false },
  { id: 'templates', label: '模板', icon: 'i-tag', disabled: false },
  { id: 'nodes', label: '节点', icon: 'i-server', disabled: false },
  { id: 'tasks', label: '任务', icon: 'i-list', disabled: false },
  { id: 'dashboard', label: '仪表盘', icon: 'i-gauge', disabled: false },
  { id: 'alerts', label: '告警', icon: 'i-bell', disabled: false, badge: () => firingCount.value },
  { id: 'config', label: '配置', icon: 'i-settings', disabled: false },
  { id: 'console', label: '控制台', icon: 'i-terminal', disabled: false },
  { id: 'snapshots', label: '快照', icon: 'i-archive', disabled: false }
]

function nav(item) {
  if (item.disabled) return
  activeView.value = item.id
}

watch(() => ui.connected, (on) => { on ? cs.start() : cs.stop() })
onMounted(() => {
  // URL hash 定位视图（评审/冒烟用）：#reconnect&v=indices
  const m = location.hash.match(/[?&]v=(\w+)/)
  if (m && navItems.some((x) => x.id === m[1] && !x.disabled)) activeView.value = m[1]
  if (ui.connected) cs.start()
})
onBeforeUnmount(() => cs.stop())

const lastTsText = () => (cs.lastTs ? cs.lastTs.toLocaleTimeString('zh-CN', { hour12: false }) : '—')
</script>

<template>
  <div class="shell" :class="{ rail: railCollapsed }">
    <CmdPalette v-if="cmdOpen" @close="cmdOpen = false" />
    <div class="topbar drag">
      <div class="logo">
        <button type="button" class="brandslot" :title="railCollapsed ? '展开侧边栏' : '收起侧边栏'" :aria-label="railCollapsed ? '展开侧边栏' : '收起侧边栏'" @click="toggleRail">
          <span class="face face-brand">
            <!-- 石中月（H2 主标 · 主题自适应）：颜色走 --ms-* 变量，明暗主题自动切换（base.css 定义） -->
            <svg viewBox="0 0 96 96" aria-hidden="true">
              <defs>
                <radialGradient id="sv-stone" cx="36%" cy="28%" r="92%">
                  <stop offset="0" style="stop-color: var(--ms-disc-a)"/>
                  <stop offset="0.48" style="stop-color: var(--ms-disc-b)"/>
                  <stop offset="1" style="stop-color: var(--ms-disc-c)"/>
                </radialGradient>
              </defs>
              <circle cx="48" cy="48" r="34" fill="url(#sv-stone)"/>
              <circle cx="48" cy="48" r="33.5" fill="none" stroke="var(--ms-edge)" stroke-width="0.9"/>
              <path d="M81.9 50.6 A34 34 0 1 0 50.6 81.9 A29 29 0 1 1 81.9 50.6 Z" fill="var(--ms-moon)"/>
            </svg>
          </span>
          <span class="face face-toggle">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <rect x="1.8" y="2.6" width="12.4" height="10.8" rx="2.2"/>
              <rect class="cell-l" x="3.1" y="4" width="4.4" height="8" rx="1.1" fill="currentColor" stroke="none"/>
              <rect class="cell-r" x="8.5" y="4" width="4.4" height="8" rx="1.1" fill="currentColor" stroke="none"/>
            </svg>
          </span>
        </button>
      </div>
      <div class="ident">
        <ClusterSwitcher />
        <span style="color:var(--fg3)">·</span>
        <span class="host">{{ ui.conn ? ui.conn.url : '' }}</span>
        <span v-if="ui.conn && ui.conn.adapter" class="v">{{ ui.conn.adapter }}</span>
        <span v-if="luceneVer" class="v">Lucene {{ luceneVer }}</span>
        <span v-if="buildDate" class="v">构建 {{ buildDate }}</span>
        <span v-if="uuidShort" class="v mono" :title="uuidFull">UUID {{ uuidShort }}</span>
      </div>
      <span class="sp"></span>
      <button type="button" class="btn xs" @click="ui.disconnect()">断开连接</button>
      <button type="button" class="ico-btn" aria-label="设置" title="设置" @click="settingsOpen = true">
        <svg><use href="#i-settings"/></svg>
      </button>
      <WinControls />
    </div>

    <div class="shell-body">
      <aside class="sidebar">
        <nav class="nav">
          <button
            v-for="item in navItems" :key="item.id"
            type="button" class="navbtn"
            :class="{active: activeView === item.id}"
            :disabled="item.disabled" :aria-label="item.label" :title="railCollapsed ? item.label : (item.milestone || null)"
            @click="nav(item)"
          >
            <svg><use :href="'#'+item.icon"/></svg><span class="lbl">{{ item.label }}</span><span v-if="item.badge && item.badge()" class="bdg">{{ item.badge() }}</span>
          </button>
        </nav>
        <div style="flex:1"></div>
      </aside>

      <div class="content">
        <OverviewView v-if="activeView === 'overview'" />
        <IndicesView v-else-if="activeView === 'indices'" />
        <ShardsView v-else-if="activeView === 'shards'" />
        <DataView v-else-if="activeView === 'data'" />
        <TemplatesView v-else-if="activeView === 'templates'" />
        <NodesView v-else-if="activeView === 'nodes'" />
        <TasksView v-else-if="activeView === 'tasks'" />
        <DashboardView v-else-if="activeView === 'dashboard'" />
        <AlertsView v-else-if="activeView === 'alerts'" />
        <ConfigView v-else-if="activeView === 'config'" />
        <ConsoleView v-else-if="activeView === 'console'" />
        <SnapshotView v-else-if="activeView === 'snapshots'" />
      </div>
    </div>

    <div class="statusbar">
      <span class="beat" aria-hidden="true"></span>
      <span>采集 15s</span>
      <span class="tnum">上次 {{ lastTsText() }}</span>
      <span v-if="cs.lastError" class="alert" :title="cs.lastError">刷新出错</span>
      <button v-if="taskCount > 0" type="button" class="tsk-badge" title="运行中任务" @click="activeView = 'tasks'">
        任务 <b class="tnum">{{ taskCount }}</b>
      </button>
      <span class="right">{{ ui.conn ? ui.conn.url : '' }}</span>
    </div>

    <Teleport to="body">
      <div class="global-toasts">
        <EasyIsland :component="NotificationStack" :island-props="{ items: toastItems, onDismiss: dismissToast }" />
      </div>
    </Teleport>

    <SettingsSheet :open="settingsOpen" @close="settingsOpen = false" />
  </div>
</template>

<style scoped>
.tsk-badge{display:inline-flex; align-items:center; gap:5px; border:1px solid var(--border); border-radius:8px;
  background:var(--raised); color:var(--fg2); font-size:11px; padding:2px 9px; cursor:pointer; transition:border-color 150ms, color 150ms}
.tsk-badge:hover{border-color:var(--accent); color:var(--accent)}
.tsk-badge b{color:var(--accent); font-family:var(--mono); font-weight:700}
</style>
