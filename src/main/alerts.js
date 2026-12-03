import { listRules as _listRules, listAlertEvents as _listAlertEvents, insertAlertEvent as _insertAlertEvent, resolveAlertEvent as _resolveAlertEvent } from './db.js'
import { findMetric } from './metrics-registry.js'
import { autoCaptureIfNeeded } from './probes.js'
import { pushAlertChanged, trayNotify } from './notifier.js'
import { dispatchAlert } from './outbound.js'

let alertWindow = null
export function setAlertWindow(win) { alertWindow = win }

/* 存储可注入（告警引擎纯逻辑断言用；生产用真实 db.js） */
let api = { listRules: _listRules, listAlertEvents: _listAlertEvents, insertAlertEvent: _insertAlertEvent, resolveAlertEvent: _resolveAlertEvent }
export function initEngine(custom) { if (custom) api = { ...api, ...custom } }

/**
 * 告警引擎（04-设计 §3）：每采集周期对启用规则求值，for_cycles 去抖；
 * firing 自动生成证据包（04 §3）；条件消失 → resolved；数据中断挂起不误报（§3.4）。
 * M2 注册表化：rule.type = metrics-registry.js 的指标 key；取值/op/缺省阈值全由注册表驱动，
 * 旧 type（health/node_heap/…）已在 db 层迁移为注册表 key（LEGACY_TYPE_MAP）。
 */
const RULE_TEXT = {
  health: '集群健康异常（yellow/red）',
  node_heap: '节点堆内存过高',
  node_disk: '节点磁盘水位过高',
  unassigned_primary: '存在未分配的主分片'
}

let rulesCache = []
const cycles = {}       // { ruleId: { count, firingId } }
let suspended = false
let engineCid = null    // 当前求值所属集群分区（reloadRules 绑定）：事件必须落对分区

export function reloadRules(clusterId) {
  engineCid = clusterId
  rulesCache = api.listRules(clusterId)
  // 对账：进程重启后内存 cycles.firingId 丢失，DB 里未归档的 FIRING 事件会变成孤儿
  //（条件消失后没人 resolve，green 也不恢复）——重载时绑回对应规则的周期，等下轮 evaluate 正常 resolve
  let changed = false
  try {
    const open = (api.listAlertEvents(clusterId, 200) || []).filter((e) => e.state === 'firing')
    for (const rule of rulesCache) {
      const c = cycles[rule.id] || (cycles[rule.id] = { count: 0, firingId: null })
      if (c.firingId) continue
      const ev = open.find((e) => e.type === rule.type)
      if (ev) c.firingId = ev.id
    }
    // 兜底：DB 里仍 FIRING 但已无对应【启用中】规则（规则被删除/停用后 evaluate 不再遍历它，
    // 没人 resolve 会永久 FIRING——用户删规则后告警横幅不消失即此因），直接归档
    const enabledTypes = new Set(rulesCache.filter((r) => r.enabled).map((r) => r.type))
    for (const ev of open) {
      if (!enabledTypes.has(ev.type)) {
        api.resolveAlertEvent(ev.id, Date.now())
        changed = true
        trayNotify(`告警恢复：${ruleText(ev.type)}`, '规则已被删除或停用', 'info')
      }
    }
    // 清掉已删规则的脏周期（规则没了，内存计数/firingId 不再有意义）
    for (const k of Object.keys(cycles)) {
      if (!rulesCache.some((r) => String(r.id) === String(k))) delete cycles[k]
    }
  } catch { /* 对账失败不阻塞规则加载 */ }
  if (changed) pushAlertChanged()
}

function ruleText(type) {
  return RULE_TEXT[type] || (findMetric(type) || {}).label || type
}

/** 外发出口：渠道不可达、免打扰等情况全部在 outbound 内兜底，不影响告警主链路 */
function outbound(ev) {
  try { dispatchAlert({ ruleName: ruleText(ev.type), state: ev.state, summary: ev.summary, at: ev.at }) } catch { /* 外发不阻塞 */ }
}

/** 指标 key → 当前样本取值（cluster=聚合值；node 类=跨节点 any 语义 ⇒ 取 max；无数据返回 null） */
export function metricValueFromSample(key, sample) {
  const nodes = sample.nodes || []
  const maxOf = (pick) => nodes.reduce((m, n) => { const v = pick(n); return v == null ? m : (m == null || v > m ? v : m) }, null)
  const sumOf = (pick) => nodes.reduce((s, n) => { const v = pick(n); return v == null ? s : s + v }, null)
  const rates = sample.rates || {}
  switch (key) {
    case 'health_status': {
      return sample.health ? ({ green: 0, yellow: 1, red: 2 }[sample.health.status] ?? 0) : 0
    }
    case 'shards_unassigned': return sample.unassigned ?? 0
    case 'shards_unassigned_primary': return sample.unassignedPrimary ?? 0
    case 'qps_search': return rates.qpsSearch ?? null
    case 'qps_index': return rates.qpsIndex ?? null
    case 'latency_query_ms': return rates.latQ ?? null
    case 'latency_index_ms': return rates.latI ?? null
    case 'merge_time_s': return rates.merge ?? null
    case 'refresh_time_s': return rates.refresh ?? null
    case 'flush_time_s': return rates.flush ?? null
    case 'cpu_percent': return maxOf((n) => n.cpuPct)
    case 'heap_percent': return maxOf((n) => n.heapPct)
    case 'disk_percent': return maxOf((n) => n.diskPct)
    case 'breaker_max_pct': return maxOf((n) => n.breakerMaxPct)
    case 'gc_old_ratio': return maxOf((n) => n.gcOldRatio)
    case 'gc_young_ratio': return maxOf((n) => n.gcYoungRatio)
    case 'threadpool_rejected_search': return sumOf((n) => n.rejectedSearch)
    case 'threadpool_rejected_write': return sumOf((n) => n.rejectedWrite)
    case 'threadpool_rejected_merge': return sumOf((n) => n.rejectedMerge)
    case 'threadpool_queue_search': return sumOf((n) => n.queueSearch)
    case 'threadpool_queue_write': return sumOf((n) => n.queueWrite)
    case 'threadpool_queue_merge': return sumOf((n) => n.queueMerge)
    default: return null
  }
}

function cmp(v, op, t) {
  if (op === '>=') return v >= t
  if (op === '<') return v < t
  if (op === '<=') return v <= t
  return v > t
}

/** 注册表驱动求值：无数据（null）不算命中也不清周期计数（等下个周期） */
function evalCondition(rule, sample) {
  const metric = findMetric(rule.type)
  if (!metric) return false   // 未知 key（旧库漏迁移等）不误报
  const v = metricValueFromSample(rule.type, sample)
  if (v == null) return false
  const op = rule.op || (metric.alert && metric.alert.op) || '>'
  const threshold = Number.isFinite(Number(rule.threshold)) ? Number(rule.threshold) : (metric.alert && metric.alert.threshold)
  if (!Number.isFinite(threshold)) return false
  return cmp(v, op, threshold)
}

/** 证据包（04 §3）：firing 时自动生成，随事件持久化；reasons=异常原因分析 */
function buildEvidence(rule, sample) {
  const hot = [...(sample.nodes || [])].sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0))[0] || null
  return {
    rule: ruleText(rule.type),
    threshold: rule.threshold,
    at: new Date().toISOString(),
    health: sample.health ? sample.health.status : null,
    unassignedPrimary: sample.unassignedPrimary,
    reasons: sample.reasons || [],
    cpu: hot ? { node: hot.name, pct: hot.cpuPct } : null,
    threadPools: {
      qpsSearch: sample.rates.qpsSearch,
      qpsIndex: sample.rates.qpsIndex,
      mergeTimeS: sample.rates.merge,
      refreshTimeS: sample.rates.refresh,
      flushTimeS: sample.rates.flush
    },
    nodes: (sample.nodes || []).map((n) => ({ name: n.name, cpu: n.cpuPct, heap: n.heapPct, disk: n.diskPct })),
    topWriters: Object.entries(sample.idxRates || {})
      .sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([idx, rate]) => ({ index: idx, rate }))
  }
}

export function evaluate(sample) {
  if (suspended) return   // 数据中断挂起：不清周期、不误报恢复
  if (engineCid == null) return   // 未绑定集群分区不求值：避免事件误落首个集群分区
  for (const rule of rulesCache.filter((r) => r.enabled)) {
    const c = cycles[rule.id] || (cycles[rule.id] = { count: 0, firingId: null })
    const hit = evalCondition(rule, sample)
    if (hit) {
      c.count += 1
      if (c.count >= rule.for_cycles && !c.firingId) {
        const detail = buildEvidence(rule, sample)
        const id = api.insertAlertEvent(engineCid, {
          type: rule.type, state: 'firing',
          ts_start: Date.now(), cycles: c.count,
          detail: JSON.stringify(detail)
        })
        c.firingId = id
        trayNotify(`告警触发：${ruleText(rule.type)}`, `${detailText(rule.type, sample, detail)}`, 'warning')
        pushAlertChanged()
        outbound({ type: rule.type, state: 'firing', summary: detailText(rule.type, sample, detail), at: new Date().toLocaleString('zh-CN', { hour12: false }) })
        // CPU 过热自动抓取热点（04 §4.2，probes 内部限流 5min/节点）
        if ((rule.type === 'health_status' || rule.type === 'health') && sample.nodes) {
          for (const n of sample.nodes) autoCaptureIfNeeded(n.name, n.cpuPct)
        }
      }
    } else if (c.firingId) {
      api.resolveAlertEvent(c.firingId, Date.now())
      trayNotify(`告警恢复：${ruleText(rule.type)}`, '指标已回到正常区间', 'info')
      outbound({ type: rule.type, state: 'resolved', at: new Date().toLocaleString('zh-CN', { hour12: false }) })
      c.count = 0
      c.firingId = null
      pushAlertChanged()
    } else {
      c.count = 0
    }
  }
}

export function onSampleError() {
  // 数据中断：连续失败挂起评估（保留现场），恢复后重新起算
  suspended = true
}

export function onSampleOk() {
  if (!suspended) return
  // 采集恢复：解除挂起，去抖计数重新起算；firingId 保留——
  // 挂起前已 FIRING 的告警等条件消失后由 evaluate 正常 resolve（否则永久 FIRING）
  suspended = false
  for (const c of Object.values(cycles)) c.count = 0
}

export function resetEngine(clusterId) {
  reloadRules(clusterId)
  for (const k of Object.keys(cycles)) delete cycles[k]
  suspended = false
}

function detailText(type, sample, detail) {
  if (type === 'health' || type === 'health_status') return `当前 ${String(detail.health).toUpperCase()}`
  if (type === 'unassigned_primary' || type === 'shards_unassigned_primary') return `${detail.unassignedPrimary} 个主分片未分配`
  if (type === 'node_heap' || type === 'heap_percent') {
    const hot = (detail.nodes || []).sort((a, b) => (b.heap || 0) - (a.heap || 0))[0]
    return hot ? `${hot.name} heap ${hot.heap}%` : ''
  }
  if (type === 'node_disk' || type === 'disk_percent') {
    const hot = (detail.nodes || []).sort((a, b) => (b.disk || 0) - (a.disk || 0))[0]
    return hot ? `${hot.name} disk ${hot.disk}%` : ''
  }
  const metric = findMetric(type)
  const v = metricValueFromSample(type, sample)
  return metric && v != null ? `${metric.label} 当前 ${v}${metric.unit || ''}` : ''
}
