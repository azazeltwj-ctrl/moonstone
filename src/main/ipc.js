import { ipcMain, app } from 'electron'
import { esRequest, probeCluster } from './es/client.js'
import { createAdapter } from './es/adapter.js'
import { dataFieldCaps, dataSearch, listSysIndices } from './es/data.js'
import { upsertConnection, listConnectionsView, restoreConnectionById, clearLastConnection, lastConnectionView, restoreFullConnection, bookUpdate } from './connections.js'
import { startCollector, stopCollector, collectorStatus, startNodesCollector, setNodesInterval, getLatestNodes } from './collector.js'
import { querySeriesBatch, querySeries, topIndices, listAlertEvents, getAlertEvent, countFiring, listRules, setAlertRuleEnabled, seedDefaultRules, upsertAlertRule, deleteAlertRule, listOutboundLog, getOrCreateClusterId } from './db.js'
import { METRICS } from './metrics-registry.js'
import { getClusterSettings, saveClusterSettings, pendingTasks, drainNode, undrainNode } from './cluster-settings.js'
import { setProbeConn, captureHotThreads, listTasks, cancelTask, analyzeNode, nodePlugins, listPlugins, analyzeAt, taskLedger } from './probes.js'
import { reloadRules } from './alerts.js'
import { getSettings, setSettings, dbSizeBytes } from './settings.js'
import { listChannelsView, saveChannel, deleteChannel, testChannel } from './outbound.js'
import { applyTrayBehavior } from './tray.js'
import { checkUpdate, downloadUpdate, installUpdate, openReleases } from './updater.js'

export function getProbeConn() { return currentConn }

/**
 * IPC 白名单（PRD 安全：渲染进程不持凭据、不直连 ES）。
 * 当前连接配置只存在于主进程内存 currentConn；渲染端每次 es:request 只给 method/path/body。
 */
let currentConn = null // { url, authType, username, password, apiKey, tlsMode, caPem, info, adapter, cid }
let currentCid = null  // 当前集群的数据分区 id（clusters 表按 uuid 分配，多集群并存）

/** 连接整体硬超时：探活自带 10s，此处兜底整条 establish 链路，渲染端 spinner 永不无限转 */
const CONNECT_TIMEOUT = 15000
const withTimeout = (p) => Promise.race([
  p,
  new Promise((_, rej) => setTimeout(() => rej(new Error(`连接超时（${CONNECT_TIMEOUT / 1000}s）——网络或端口无响应，请检查后重试`)), CONNECT_TIMEOUT))
])

/** 当前集群分区 id（未连接时兜底 1，查询类 IPC 只在已连接后有意义） */
const curCid = () => currentCid ?? 1

function toConnCfg(form) {
  return {
    url: (form.url || '').trim(),
    // authType 归一：连接页历史值是 'basic'，弹窗表单提交过 'password'——统一为 esRequest 识别的 'basic'
    authType: form.authType === 'password' ? 'basic' : (form.authType || 'none'),
    username: form.username,
    password: form.password,
    apiKey: form.apiKey,
    tlsMode: form.tlsMode || 'default',
    caPem: form.caPem
  }
}

function assertUrl(cfg) {
  if (!/^https?:\/\//i.test(cfg.url)) throw new Error('集群地址需要以 http:// 或 https:// 开头')
}

async function establish(cfg) {
  assertUrl(cfg)
  const info = await probeCluster(cfg)
  // 多集群分区：uuid → 稳定 cluster_id，各集群观测数据并存、切换零清理。
  // 旧模型（uuid 变更即清空该 id 全部观测数据再重采）在 GB 级库上同步 DELETE 会阻塞主进程数分钟
  // → AppHangB1 死机（2026-11-19）；分批异步版本仍会让"连接" spinner 挂数分钟，故彻底废弃。
  const cid = getOrCreateClusterId(info.clusterUuid, info.clusterName)
  currentCid = cid
  currentConn = { ...cfg, info, adapter: createAdapter(info.major), cid }
  startCollector(cid, cfg)   // M3：连接成功即启动采集（采集器写本集群分区）
  if (!listRules(cid).length) seedDefaultRules(cid)   // 该集群首次接入时给默认规则
  reloadRules(cid)           // M4：加载该集群的告警规则
  setProbeConn(cfg, cid)     // M4：探针与连接同源（cid 一并下发，观测表读写挂当前分区）
  return { clusterName: info.clusterName, version: info.version, adapter: info.adapter, status: info.status, clusterUuid: info.clusterUuid, demo: Boolean(cfg.demo) }
}

export function registerIpc() {
  // 测试连接：只验证，不落盘、不改变当前连接
  ipcMain.handle('obsidian:conn:test', async (_e, form) => {
    try {
      const cfg = toConnCfg(form)
      assertUrl(cfg)
      const info = await probeCluster(cfg)
      return { ok: true, data: { clusterName: info.clusterName, version: info.version, status: info.status } }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })

  // 连接：验证 + 记入最近连接簿（url+username 去重置顶，凭据加密落盘）+ 设为当前连接
  ipcMain.handle('obsidian:conn:connect', async (_e, form) => {
    try {
      const cfg = toConnCfg(form)
      const data = await withTimeout(establish(cfg))
      upsertConnection(cfg, data)
      return { ok: true, data }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })

  // 一键重连（最近一条）：用已落盘（解密后）的凭据
  ipcMain.handle('obsidian:conn:reconnect', async () => {
    try {
      const cfg = restoreFullConnection()
      if (!cfg) return { ok: false, error: '没有已保存的连接' }
      const data = await withTimeout(establish(cfg))
      upsertConnection(cfg, data)
      return { ok: true, data }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })

  // 最近连接簿（连接页取最近 3 个不同集群展示；脱敏视图，凭据不出主进程）
  ipcMain.handle('obsidian:conn:list', () => {
    try { return { ok: true, entries: listConnectionsView() } }
    catch (err) { return { ok: false, error: err.message } }
  })

  // 按条目一键重连：解密该条凭据 → establish（成功后置顶刷新）
  ipcMain.handle('obsidian:conn:reconnectEntry', async (_e, id) => {
    try {
      const cfg = restoreConnectionById(id)
      if (!cfg) return { ok: false, error: '该连接记录不存在' }
      const data = await withTimeout(establish(cfg))
      upsertConnection(cfg, data)
      return { ok: true, data }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })

  // 集群簿管理：改名/删除条目，不影响当前连接
  ipcMain.handle('obsidian:conn:bookUpdate', (_e, { id, patch }) => {
    try { return { ok: true, entries: bookUpdate(id, patch || {}) } }
    catch (err) { return { ok: false, error: err.message } }
  })

  // 条目健康探测：只验证不切连接（切换器健康点用），凭据不出主进程
  ipcMain.handle('obsidian:conn:probeEntry', async (_e, id) => {
    try {
      const cfg = restoreConnectionById(id)
      if (!cfg) return { ok: false, error: '该连接记录不存在' }
      const info = await probeCluster(cfg)
      return { ok: true, data: { status: info.status, clusterName: info.clusterName, version: info.version } }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })

  ipcMain.handle('obsidian:conn:last', () => lastConnectionView())
  ipcMain.handle('obsidian:conn:disconnect', () => { currentConn = null; currentCid = null; stopCollector(); return { ok: true } })
  ipcMain.handle('obsidian:conn:clear-saved', () => { clearLastConnection(); return { ok: true } })

  /* M3：时序查询（仪表盘）；M3 两窗对比：显式传 fromTs/toTs = 有界对比窗（主窗默认开到现在） */
  ipcMain.handle('obsidian:metrics:history', (_e, { defs, spanMs, fromTs, toTs }) => {
    try {
      const explicit = Number.isFinite(Number(fromTs))
      const ft = explicit ? Number(fromTs) : Date.now() - spanMs
      const tt = explicit && Number.isFinite(Number(toTs)) ? Number(toTs) : undefined
      return { ok: true, series: querySeriesBatch(curCid(), defs || [], spanMs, ft, tt) }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })
  ipcMain.handle('obsidian:metrics:topIndices', (_e, { spanMs, n, fromTs, toTs }) => {
    try {
      const explicit = Number.isFinite(Number(fromTs))
      const ft = explicit ? Number(fromTs) : Date.now() - spanMs
      const tt = explicit && Number.isFinite(Number(toTs)) ? Number(toTs) : undefined
      const tops = topIndices(curCid(), spanMs, n || 5, ft, tt)
      const series = tops.map((t) => ({
        idx: t.idx,
        ...querySeries(curCid(), { scope: 'index', scopeId: t.idx, metric: 'index_rate' }, spanMs, ft, tt)
      }))
      return { ok: true, series }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })
  ipcMain.handle('obsidian:collector:status', () => collectorStatus())
  // C2 集群设置/摘除/Pending tasks（管理闭环；conn 传当前连接，未连接报错）
  ipcMain.handle('obsidian:cluster:settings', async () => {
    try {
      if (!currentConn) throw new Error('未连接集群')
      return { ok: true, data: await getClusterSettings(currentConn) }
    } catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:cluster:settingsSave', async (_e, entries) => {
    try {
      if (!currentConn) throw new Error('未连接集群')
      const res = await saveClusterSettings(currentConn, entries)
      return { ok: true, ...res }
    } catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:cluster:pendingTasks', async () => {
    try {
      if (!currentConn) throw new Error('未连接集群')
      return { ok: true, tasks: await pendingTasks(currentConn) }
    } catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:cluster:drain', async (_e, { node, throttle }) => {
    try {
      if (!currentConn) throw new Error('未连接集群')
      const res = await drainNode(currentConn, node, !!throttle)
      return { ok: true, ...res }
    } catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:cluster:undrain', async (_e, { node }) => {
    try {
      if (!currentConn) throw new Error('未连接集群')
      const res = await undrainNode(currentConn, node)
      return { ok: true, ...res }
    } catch (err) { return { ok: false, error: err.message } }
  })
  // 指标注册表：规则编辑下拉/图表阈值/钻取映射全消费这里
  ipcMain.handle('obsidian:metrics:registry', () => ({ ok: true, metrics: METRICS }))
  ipcMain.handle('obsidian:nodes:setInterval', (_e, ms) => { setNodesInterval(ms); return { ok: true } })
  ipcMain.handle('obsidian:nodes:latest', () => {
    const { nodes, ts } = getLatestNodes()
    return { ok: true, nodes, ts }
  })
  /* M4：节点深度指标（GC/线程池/断路器/HTTP/IO/段）——打开详情时现拉全量 _nodes/stats */
  ipcMain.handle('obsidian:nodes:deep', async (_e, nodeName) => {
    try {
      const r = await esRequest({ ...currentConn, method: 'GET', path: '/_nodes/stats/jvm,os,fs,thread_pool,breaker,http,indices,process' })
      if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
      const entry = Object.values(r.data.nodes || {}).find((n) => n.name === nodeName)
      if (!entry) throw new Error('未找到节点 ' + nodeName)
      const jvm = entry.jvm || {}
      const mem = jvm.mem || {}
      const gc = jvm.gc || {}
      const collectors = Object.entries(gc.collectors || {}).map(([k, v]) => ({ name: k, count: v.collection_count, timeMs: v.collection_time_in_millis }))
      const tps = Object.entries(entry.thread_pool || {})
        .filter(([k]) => ['write', 'search', 'get', 'merge', 'refresh', 'flush', 'generic', 'management'].includes(k))
        .map(([k, v]) => ({ name: k, active: v.active, queue: v.queue, rejected: v.rejected, completed: v.completed }))
      const breakers = Object.entries(entry.breaker || {}).map(([k, v]) => ({ name: k, sizeBytes: v.estimated_size_in_bytes, limitBytes: v.limit_size_in_bytes, pct: v.overhead != null && v.limit_size_in_bytes ? Math.round((v.estimated_size_in_bytes / v.limit_size_in_bytes) * 1000) / 10 : null }))
      const segs = entry.indices && entry.indices.segments ? entry.indices.segments : {}
      return {
        ok: true,
        data: {
          jvm: { heapUsed: mem.heap_used_in_bytes, heapMax: mem.heap_max_in_bytes, nonHeap: mem.non_heap_used_in_bytes },
          gc: collectors,
          threadPools: tps,
          breakers,
          http: entry.http ? { currentOpen: entry.http.current_open, totalOpened: entry.http.total_opened } : null,
          io: entry.fs && entry.fs.io ? entry.fs.io : null,
          segments: { count: segs.count, memoryBytes: segs.memory_in_bytes },
          docs: entry.indices && entry.indices.docs ? { count: entry.indices.docs.count, deleted: entry.indices.docs.deleted } : null,
          store: entry.indices && entry.indices.store ? entry.indices.store.size_in_bytes : null
        }
      }
    } catch (err) { return { ok: false, error: err.message } }
  })

  /* M4：告警中心与运行时探针 */
  ipcMain.handle('obsidian:alerts:list', () => {
    try { return { ok: true, events: listAlertEvents(curCid()), firing: countFiring(curCid()) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:alerts:detail', (_e, id) => {
    try {
      const ev = getAlertEvent(curCid(), id)
      return { ok: !!ev, data: ev ? { ...ev, detail: ev.detail ? JSON.parse(ev.detail) : null } : null }
    } catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:alerts:rules', () => ({ ok: true, rules: listRules(curCid()) }))
  ipcMain.handle('obsidian:alerts:ruleToggle', (_e, { id, enabled }) => {
    try { setAlertRuleEnabled(id, enabled); return { ok: true } }
    catch (err) { return { ok: false, error: err.message } }
  })
  // M2 规则编辑：保存（新建/更新）与删除；改完同步刷新求值器缓存
  ipcMain.handle('obsidian:alerts:ruleSave', (_e, rule) => {
    try {
      const id = upsertAlertRule(curCid(), rule)
      reloadRules(curCid())
      return { ok: true, id }
    } catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:alerts:ruleDelete', (_e, id) => {
    try { deleteAlertRule(id); reloadRules(curCid()); return { ok: true } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:probes:hotThreads', async (_e, node, opts) => {
    try { return { ok: true, data: await captureHotThreads(node || '*', 'manual', opts || {}) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:nodes:analyze', async (_e, nodeName) => {
    try { return { ok: true, data: await analyzeNode(nodeName) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  // M4 分析此刻：nodes 由 collector 快照传入（probes 不反依赖 collector），node 空=集群面板发起→focus 取 CPU 最高节点
  ipcMain.handle('obsidian:nodes:analyzeAt', async (_e, payload) => {
    try { return { ok: true, data: await analyzeAt(payload || {}, getLatestNodes().nodes || []) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:probes:tasks', async () => {
    try { return { ok: true, tasks: await listTasks() } }
    catch (err) { return { ok: false, error: err.message } }
  })
  // 任务账本（PRD F8）：task_snapshots 差分重建「什么时间执行了什么」——本地记账，ES 原生无任务历史
  ipcMain.handle('obsidian:probes:taskLedger', (_e, spanMs) => {
    try { return { ok: true, ...taskLedger(Number(spanMs) || 24 * 3600e3) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:probes:plugins', async (_e, nodeName) => {
    try { return { ok: true, data: await nodePlugins(nodeName) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:probes:pluginsAll', async () => {
    try { return { ok: true, data: await listPlugins() } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:probes:cancelTask', async (_e, taskId) => {
    try { await cancelTask(taskId); return { ok: true } }
    catch (err) { return { ok: false, error: err.message } }
  })

  // 通用 ES 代理（M2+ 的数据面）：凭据留在主进程
  ipcMain.handle('obsidian:es:request', async (_e, { method, path, body, timeoutMs }) => {
    if (!currentConn) return { ok: false, error: '未连接集群' }
    try {
      // 版本兼容：expand_wildcards 查询参数 ES8+ 才进 _cat 系列（v7.6 报 unrecognized parameter 400，
      // 索引列表整页空——2026-11-19 yonbip v7.6.2 实测）。低版本自动剥除：v7 的 _cat/indices 默认
      // 就返回非隐藏索引（.kibana 等系统索引在 v7 非 hidden，照常返回），前端「系统索引开关」本地过滤不受影响。
      let p = path
      if ((currentConn.info?.major || 0) < 8 && p.includes('expand_wildcards=')) {
        const qi = p.indexOf('?')
        if (qi >= 0) {
          const qs = new URLSearchParams(p.slice(qi + 1))
          qs.delete('expand_wildcards')
          p = p.slice(0, qi + 1) + qs.toString()
        }
      }
      // 渲染侧可传 timeoutMs（重建索引/清空文档等长任务），缺省 30s
      const res = await esRequest({ ...currentConn, method: method || 'GET', path: p, body, timeoutMs: Number(timeoutMs) || 30000 })
      return { ok: res.status >= 200 && res.status < 300, status: res.status, costMs: res.costMs, data: res.data, text: res.text }
    } catch (err) {
      return { ok: false, error: err.message }
    }
  })

  /* ── 数据查询：只读 field_caps/search，凭据不出主进程 ── */
  ipcMain.handle('obsidian:data:sysIndices', async () => {
    if (!currentConn) return { ok: false, error: '未连接集群' }
    try { return { ok: true, entries: await listSysIndices(currentConn) } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:data:mapping', async (_e, index) => {
    if (!currentConn) return { ok: false, error: '未连接集群' }
    try { return await dataFieldCaps(currentConn, index) }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:data:search', async (_e, req) => {
    if (!currentConn) return { ok: false, error: '未连接集群' }
    try { return await dataSearch(currentConn, req) }
    catch (err) { return { ok: false, error: err.message, badRequest: Boolean(err.badRequest) } }
  })

  /* ── 应用设置：托盘行为变更即时生效 ── */
  ipcMain.handle('obsidian:settings:get', () => ({ ok: true, settings: getSettings(), dbSize: dbSizeBytes() }))
  ipcMain.handle('obsidian:settings:set', (_e, patch) => {
    try {
      const settings = setSettings(patch)
      if (patch && 'trayClick' in patch) applyTrayBehavior()
      return { ok: true, settings }
    } catch (err) { return { ok: false, error: err.message } }
  })

  /* ── 告警外发渠道：凭据加密落盘，列表只回脱敏视图 ── */
  ipcMain.handle('obsidian:outbound:list', () => ({ ok: true, channels: listChannelsView() }))
  ipcMain.handle('obsidian:outbound:save', (_e, ch) => {
    try { return { ok: true, id: saveChannel(ch), channels: listChannelsView() } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:outbound:delete', (_e, id) => {
    try { deleteChannel(id); return { ok: true, channels: listChannelsView() } }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:outbound:test', async (_e, ch) => {
    try { return await testChannel(ch) }
    catch (err) { return { ok: false, error: err.message } }
  })
  ipcMain.handle('obsidian:outbound:log', () => ({ ok: true, rows: listOutboundLog(5) }))
  ipcMain.handle('obsidian:app:info', () => ({ ok: true, version: app.getVersion(), electron: process.versions.electron, platform: process.platform }))
  ipcMain.handle('obsidian:app:checkUpdate', async () => checkUpdate())
  ipcMain.handle('obsidian:app:downloadUpdate', async () => downloadUpdate())
  ipcMain.handle('obsidian:app:installUpdate', () => installUpdate())
  ipcMain.handle('obsidian:app:openReleases', () => openReleases())
}

export function getCurrentConn() {
  return currentConn
}
