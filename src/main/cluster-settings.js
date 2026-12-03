import { esRequest } from './es/client.js'

/**
 * 集群设置读写：
 * - 白名单：只开放动态设置（水位线/恢复并发），静态设置只读展示（ES 不通过 API 暴露 yml 全量，诚实边界）
 * - 生效值优先级：persistent > transient > defaults（include_defaults+flat_settings 一次取齐）
 * - 节点摘除 = persistent allocation.exclude._name 追加/移除（可逆），可联动调大恢复限速
 */
const WHITELIST = [
  { key: 'cluster.routing.allocation.disk.watermark.low', label: '低水位线（low）', desc: '磁盘用量低于此值才继续分配分片', group: 'watermark' },
  { key: 'cluster.routing.allocation.disk.watermark.high', label: '高水位线（high）', desc: '超过此值开始把分片迁往其他节点', group: 'watermark' },
  { key: 'cluster.routing.allocation.disk.watermark.flood_stage', label: '洪水位（flood_stage）', desc: '超过此值索引被加只读块——建议与告警联动', group: 'watermark' },
  { key: 'cluster.routing.allocation.cluster_concurrent_rebalance', label: '并发再平衡数', desc: '集群分片再平衡的并发度', group: 'recovery' },
  { key: 'indices.recovery.max_bytes_per_sec', label: '恢复限速', desc: '分片恢复限速——节点摘除前可临时调大', group: 'recovery' }
]
const EXCLUDE_KEY = 'cluster.routing.allocation.exclude._name'

function req(conn, method, path, body) {
  return esRequest({ ...conn, method, path, body, timeoutMs: 15000 })
}

export async function getClusterSettings(conn) {
  const r = await req(conn, 'GET', '/_cluster/settings?include_defaults=true&flat_settings=true')
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const d = r.data || {}
  const flat = { ...(d.defaults || {}), ...(d.transient || {}), ...(d.persistent || {}) }
  const fields = WHITELIST.map((w) => ({
    ...w,
    value: flat[w.key] != null ? String(flat[w.key]) : null,
    overridden: (d.persistent || {})[w.key] != null
  }))
  // 静态只读：cluster.name 从根路径取（ES9 的 _nodes/info 不再暴露 settings——实测）
  const root = await req(conn, 'GET', '/')
  const cname = root.ok && root.data ? (root.data.cluster_name ?? null) : null
  const statics = [{ key: 'cluster.name', label: '集群名（elasticsearch.yml）', value: cname }]
  return {
    fields,
    statics,
    excludeName: flat[EXCLUDE_KEY] != null ? String(flat[EXCLUDE_KEY]) : '',
    flat,
    rawAt: Date.now()
  }
}

function setDeep(obj, dotted, value) {
  const parts = dotted.split('.')
  let o = obj
  for (let i = 0; i < parts.length - 1; i++) {
    if (typeof o[parts[i]] !== 'object' || o[parts[i]] === null) o[parts[i]] = {}
    o = o[parts[i]]
  }
  o[parts[parts.length - 1]] = value
}

/** 保存：entries 仅接受白名单 key；PUT persistent（点号 key 转嵌套）。
 *  ES9 水位线约束（实测）：改 low/high/flood_stage 百分比必须连带同名 max_headroom 原值，
 *  否则整组 illegal_value（high max_headroom 会被视为重置 -1 与 low 冲突）。 */
export async function saveClusterSettings(conn, entries) {
  const flatResp = await req(conn, 'GET', '/_cluster/settings?include_defaults=true&flat_settings=true')
  if (!flatResp.ok) throw new Error(flatResp.error || ('HTTP ' + flatResp.status))
  const d = flatResp.data || {}
  const flat = { ...(d.defaults || {}), ...(d.transient || {}), ...(d.persistent || {}) }
  const persistent = {}
  for (const e of entries || []) {
    const key = e.key
    if (!WHITELIST.some((w) => w.key === key)) throw new Error('非白名单字段：' + key)
    if (e.value == null || String(e.value).trim() === '') throw new Error(key + ' 的值不能为空')
    setDeep(persistent, key, String(e.value).trim())
    // 水位线三键：连带 max_headroom 当前生效值（保持 ES9 一致性约束）。
    // companion 必须以含点叶子键平铺在 watermark 层（{high:'90%','high.max_headroom':'150GB'}）——
    // 若走 setDeep('...high.max_headroom') 会把 high 字符串覆盖成对象，ES 静默忽略该键（acknowledged 但不生效，实测）
    const m = key.match(/^(cluster\.routing\.allocation\.disk\.watermark\.(?:low|high|flood_stage))$/)
    if (m && flat[key + '.max_headroom'] != null) {
      const parts = m[1].split('.')
      let o = persistent
      for (const p of parts.slice(0, -1)) { if (typeof o[p] !== 'object' || o[p] === null) o[p] = {}; o = o[p] }
      o[parts[parts.length - 1] + '.max_headroom'] = String(flat[key + '.max_headroom'])
    }
  }
  if (!Object.keys(persistent).length) throw new Error('没有需要保存的修改')
  const r = await req(conn, 'PUT', '/_cluster/settings', JSON.stringify({ persistent }))
  if (!r.ok) {
    const reason = r.data && r.data.error && r.data.error.reason ? r.data.error.reason : (r.error || ('HTTP ' + r.status))
    throw new Error(reason)
  }
  return { acknowledged: !r.data || r.data.acknowledged !== false }
}

export async function pendingTasks(conn) {
  const r = await req(conn, 'GET', '/_cluster/pending_tasks')
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  const list = Array.isArray(r.data) ? r.data : ((r.data && r.data.tasks) || [])
  return list.map((t) => ({
    insertOrder: t.insert_order ?? null,
    priority: t.priority ?? null,
    source: t.source ?? '',
    queueMs: t.time_in_queue_millis ?? null,
    executingNode: t.executing_node ?? null
  }))
}

async function readExcludeList(conn) {
  const s = await getClusterSettings(conn)
  return (s.excludeName || '').split(',').map((x) => x.trim()).filter(Boolean)
}

/** 摘除节点：exclude._name 追加（幂等）；可选联动调大恢复限速 */
export async function drainNode(conn, nodeName, throttle) {
  const list = await readExcludeList(conn)
  if (!list.includes(nodeName)) list.push(nodeName)
  const persistent = { [EXCLUDE_KEY]: list.join(',') }
  if (throttle) persistent['indices.recovery.max_bytes_per_sec'] = '80mb'
  const r = await req(conn, 'PUT', '/_cluster/settings', JSON.stringify({ persistent }))
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  return { excluded: list.join(','), throttle: !!throttle }
}

/** 取消摘除：从 exclude 列表移除；列表清空时置 null 删除该设置（恢复默认调度） */
export async function undrainNode(conn, nodeName) {
  const list = (await readExcludeList(conn)).filter((x) => x !== nodeName)
  const r = await req(conn, 'PUT', '/_cluster/settings', JSON.stringify({
    persistent: { [EXCLUDE_KEY]: list.length ? list.join(',') : null }
  }))
  if (!r.ok) throw new Error(r.error || ('HTTP ' + r.status))
  return { excluded: list.join(',') }
}
