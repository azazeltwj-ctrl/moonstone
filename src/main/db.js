import Database from 'better-sqlite3'
import { join } from 'node:path'

/**
 * 时序存储（03-架构 §3.3 / 04-设计 §5.2）：
 * - 原始层 metric_samples：15s 粒度，保留 48h
 * - 归档层 metric_samples_1m：1min AVG，保留 7d；metric_samples_10m：10min AVG，保留 30d
 * - 查询按跨度路由：≤2h 原始 / ≤7d 1min / 更长 10min
 * - WAL + 每周期一个事务批量写入
 */
let db = null

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clusters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  name TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS metric_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cluster_id INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  scope TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT '',
  metric TEXT NOT NULL,
  value REAL
);
CREATE INDEX IF NOT EXISTS idx_ms_q ON metric_samples(cluster_id, metric, scope, scope_id, ts);
CREATE INDEX IF NOT EXISTS idx_ms_ts ON metric_samples(ts);
CREATE TABLE IF NOT EXISTS metric_samples_1m (
  cluster_id INTEGER NOT NULL, ts INTEGER NOT NULL, scope TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT '', metric TEXT NOT NULL, value REAL,
  PRIMARY KEY (cluster_id, metric, scope, scope_id, ts)
);
CREATE TABLE IF NOT EXISTS metric_samples_10m (
  cluster_id INTEGER NOT NULL, ts INTEGER NOT NULL, scope TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT '', metric TEXT NOT NULL, value REAL,
  PRIMARY KEY (cluster_id, metric, scope, scope_id, ts)
);
CREATE TABLE IF NOT EXISTS alert_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cluster_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  threshold REAL,
  for_cycles INTEGER NOT NULL DEFAULT 2,
  enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS alert_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cluster_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  state TEXT NOT NULL,             -- firing | resolved
  ts_start INTEGER NOT NULL,
  ts_end INTEGER,
  cycles INTEGER,
  detail TEXT                      -- 证据包 JSON
);
CREATE TABLE IF NOT EXISTS hot_thread_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cluster_id INTEGER NOT NULL,
  node TEXT NOT NULL,
  ts INTEGER NOT NULL,
  trigger TEXT NOT NULL,           -- auto | manual
  raw_text TEXT,
  parsed_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_hts_ts ON hot_thread_snapshots(ts);
CREATE TABLE IF NOT EXISTS task_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cluster_id INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  tasks_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_tsk_ts ON task_snapshots(ts);
CREATE TABLE IF NOT EXISTS outbound_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  channel_id TEXT,
  channel_name TEXT,
  state TEXT NOT NULL,             -- firing | resolved | test
  rule TEXT,
  ok INTEGER NOT NULL,
  error TEXT
);
`

export function openDb(userDataDir) {
  if (db) return db
  db = new Database(join(userDataDir, 'metrics.db'))
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.exec(SCHEMA)
  migrateAlertRules()
  return db
}

export function closeDb() {
  if (db) { db.close(); db = null }
}

/** 裸句柄（诊断脚本用；业务代码不要绕过封装直接写表） */
export function getDb() {
  return db
}

const insSample = () => db.prepare('INSERT INTO metric_samples (cluster_id, ts, scope, scope_id, metric, value) VALUES (@cluster_id, @ts, @scope, @scope_id, @metric, @value)')

/** 批量写入（单事务） */
export function insertSamples(rows) {
  if (!rows.length) return
  const tx = db.transaction((batch) => {
    const stmt = insSample()
    for (const r of batch) stmt.run(r)
  })
  tx(rows)
}

/** 按跨度路由的序列查询（带降级）：目标归档层尚无数据时逐级回退到更低层/原始层，
 *  有数据的部分照常画曲线，没有的部分留空。
 *  M3 两窗对比：toTs 可选上界——对比窗必须是有界窗口 [fromTs, toTs]，否则会把主窗数据一并捞入。 */
export function querySeries(clusterId, { scope, scopeId = '', metric }, spanMs, fromTs, toTs) {
  const tables = spanMs <= 2 * 3600e3 ? ['metric_samples']
    : spanMs <= 7 * 24 * 3600e3 ? ['metric_samples_1m', 'metric_samples']
    : ['metric_samples_10m', 'metric_samples_1m', 'metric_samples']
  const hasTo = Number.isFinite(Number(toTs))
  const stmt = (table) => db.prepare(
    `SELECT ts, value FROM ${table} WHERE cluster_id=? AND scope=? AND scope_id=? AND metric=? AND ts>=? ${hasTo ? 'AND ts<=?' : ''} ORDER BY ts ASC`)
  let fallback = []
  for (const table of tables) {
    const rows = hasTo
      ? stmt(table).all(clusterId, scope, scopeId, metric, fromTs, toTs)
      : stmt(table).all(clusterId, scope, scopeId, metric, fromTs)
    if (!rows.length) continue
    const covered = rows[rows.length - 1].ts - rows[0].ts
    // 覆盖达到跨度的 30%（或不足 30% 跨度时至少 10 个采样）才认为该层可用
    if (covered >= spanMs * 0.3 || rows.length >= 10) return { ts: rows.map((r) => r.ts), values: rows.map((r) => r.value) }
    fallback = rows
  }
  return { ts: fallback.map((r) => r.ts), values: fallback.map((r) => r.value) }
}

/** 批量序列查询（一次多指标，仪表盘用） */
export function querySeriesBatch(clusterId, defs, spanMs, fromTs, toTs) {
  return defs.map((d) => ({ ...d, ...querySeries(clusterId, d, spanMs, fromTs, toTs) }))
}

/** 最近一次写入时间（采集健康展示用） */
export function lastSampleTs(clusterId) {
  const r = db.prepare('SELECT MAX(ts) AS m FROM metric_samples WHERE cluster_id=?').get(clusterId)
  return r && r.m ? r.m : null
}

/** 写入速率最高的 N 个索引（近 spanMs 内平均 index_rate） */
export function topIndices(clusterId, spanMs, n = 5, fromTs, toTs) {
  // 与 querySeries 同思路：目标层无数据时回退原始层；toTs 可选上界（M3 对比窗）
  const table = spanMs <= 7 * 24 * 3600e3 ? 'metric_samples' : 'metric_samples_1m'
  const hasTo = Number.isFinite(Number(toTs))
  const q = (t) => db.prepare(
    `SELECT scope_id AS idx, AVG(value) AS rate FROM ${t}
     WHERE cluster_id=? AND scope='index' AND metric='index_rate' AND ts>=? ${hasTo ? 'AND ts<=?' : ''}
     GROUP BY scope_id ORDER BY rate DESC LIMIT ?`
  ).all(...(hasTo ? [clusterId, fromTs, toTs, n] : [clusterId, fromTs, n]))
  const rows = q(table)
  if (rows.length || table === 'metric_samples') return rows
  return q('metric_samples')
}

/** 切换集群时重置该观测位的全部数据：旧集群的事件/规则/时序样本/快照对新集群无意义，
 *  且单集群观测位（clusterId 固定）下新旧样本混写会让仪表盘串数据 */
/** 异步让出事件循环（resetClusterObservation 分批删除间隙调用，防主线程被大事务卡死 → AppHang） */
const yieldLoop = () => new Promise((r) => setImmediate(r))

/** 按 cluster_uuid 取稳定数据分区 id：多集群观测数据并存，切换零清理。
 *  替代旧"切换即清库"模型——那在 GB 级库上同步 DELETE 会阻塞主进程数分钟（AppHangB1）。 */
export function getOrCreateClusterId(uuid, name) {
  if (!uuid) return 1
  const hit = db.prepare('SELECT id FROM clusters WHERE uuid=?').get(uuid)
  if (hit) return hit.id
  try { db.prepare('INSERT INTO clusters (uuid, name, created_at) VALUES (?,?,?)').run(uuid, name || null, Date.now()) } catch { /* 唯一约束竞争，回落查询 */ }
  return db.prepare('SELECT id FROM clusters WHERE uuid=?').get(uuid).id
}

/** 集群身份切换：清空该集群全部观测数据（分批异步：历史库可达 GB 级，
 *  同步单事务 DELETE 会阻塞主进程事件循环数分钟——2026-11-19 AppHangB1 死机根因） */
export async function resetClusterObservation(clusterId) {
  const BATCH = 2000
  for (const t of ['alert_events', 'alert_rules', 'metric_samples', 'metric_samples_1m', 'metric_samples_10m', 'hot_thread_snapshots', 'task_snapshots']) {
    for (;;) {
      const info = db.prepare(`DELETE FROM ${t} WHERE rowid IN (SELECT rowid FROM ${t} WHERE cluster_id=? LIMIT ${BATCH})`).run(clusterId)
      if (info.changes < BATCH) break
      await yieldLoop()
    }
  }
  checkpointWal()
}

/**
 * 归档滚动（每小时调用）：原始→1m（48h 前）、1m→10m（7d 前）、清理（10m 保留 retentionDays，默认 30d）
 * 幂等：按桶主键 INSERT OR REPLACE，重复聚合无副作用
 */
export function rollupArchives(retentionDays = 30) {
  const now = Date.now()
  // 原始层保留 24h：node/cluster 双 scope × 最快 2s 采集节律下 48h 会累积千万行级
  // （2026-11-19 实测 48h=1611 万行/2.7GB，是连接切换同步大 DELETE 卡死 AppHang 的体积根源）
  const h48 = now - 24 * 3600e3
  const d7 = now - 7 * 24 * 3600e3
  const dKeep = now - Math.max(1, Math.round(Number(retentionDays) || 30)) * 24 * 3600e3
  const m1 = 60e3, m10 = 600e3
  db.transaction(() => {
    db.prepare(`INSERT OR REPLACE INTO metric_samples_1m (cluster_id, ts, scope, scope_id, metric, value)
      SELECT cluster_id, (ts/${m1})*${m1}, scope, scope_id, metric, AVG(value)
      FROM metric_samples WHERE ts < ? GROUP BY cluster_id, (ts/${m1})*${m1}, scope, scope_id, metric`).run(h48)
    db.prepare('DELETE FROM metric_samples WHERE ts < ?').run(h48)
    db.prepare(`INSERT OR REPLACE INTO metric_samples_10m (cluster_id, ts, scope, scope_id, metric, value)
      SELECT cluster_id, (ts/${m10})*${m10}, scope, scope_id, metric, AVG(value)
      FROM metric_samples_1m WHERE ts < ? GROUP BY cluster_id, (ts/${m10})*${m10}, scope, scope_id, metric`).run(d7)
    db.prepare('DELETE FROM metric_samples_1m WHERE ts < ?').run(d7)
    db.prepare('DELETE FROM metric_samples_10m WHERE ts < ?').run(dKeep)
    // 任务快照保留 48h（与原始指标对齐）：任务账本（probes.taskLedger）按快照差分重建，过期即失忆
    db.prepare('DELETE FROM task_snapshots WHERE ts < ?').run(h48)
    // 热点线程快照保留 7 天（raw_text 单份可达百 KB 级，无清理曾累积到 GB 级）
    db.prepare('DELETE FROM hot_thread_snapshots WHERE ts < ?').run(d7)
    // 外发记录保留 7 天
    db.prepare('DELETE FROM outbound_log WHERE ts < ?').run(d7)
  })()
  checkpointWal()
}

/** WAL 截断检查点（写后调用）：autocheckpoint 在持续读写下长期失败会让 WAL 膨胀到 GB 级
 *  （2026-11-19 实测 1.06GB WAL → 打开库要重建 wal-index 数分钟），随归档节律主动收 */
export function checkpointWal() {
  try { db.pragma('wal_checkpoint(TRUNCATE)') } catch { /* 忙时失败下轮再收 */ }
}

/* ═══ 告警事件 / 规则 / 快照（M4） ═══ */

/* M2：默认规则换注册表 key（type 即 metrics-registry.js 的 key；op 为比较运算符） */
const DEFAULT_RULES = [
  { type: 'health_status', op: '>=', threshold: 1, for_cycles: 2 },          // yellow/red 持续 2 周期（value: green=0/yellow=1/red=2）
  { type: 'heap_percent', op: '>', threshold: 85, for_cycles: 2 },
  { type: 'disk_percent', op: '>', threshold: 85, for_cycles: 2 },
  { type: 'shards_unassigned_primary', op: '>', threshold: 0, for_cycles: 1 }
]

/* 旧版规则 type → 注册表 key（M2 迁移映射；阈值/启停原样保留，求值语义等价） */
const LEGACY_TYPE_MAP = {
  health: { type: 'health_status', op: '>=' },
  node_heap: { type: 'heap_percent', op: '>' },
  node_disk: { type: 'disk_percent', op: '>' },
  unassigned_primary: { type: 'shards_unassigned_primary', op: '>' }
}

/** M2 迁移：alert_rules 补 op 列 + 旧 type 换注册表 key（幂等；openDb 时执行） */
export function migrateAlertRules() {
  try { db.prepare('ALTER TABLE alert_rules ADD COLUMN op TEXT').run() } catch { /* 列已存在 */ }
  const rows = db.prepare('SELECT id, type FROM alert_rules').all()
  const upd = db.prepare('UPDATE alert_rules SET type=?, op=? WHERE id=?')
  for (const r of rows) {
    const m = LEGACY_TYPE_MAP[r.type]
    if (m) upd.run(m.type, m.op, r.id)
  }
}

export function seedDefaultRules(clusterId) {
  const n = db.prepare('SELECT COUNT(*) AS c FROM alert_rules WHERE cluster_id=?').get(clusterId).c
  if (n > 0) return
  const ins = db.prepare('INSERT INTO alert_rules (cluster_id, type, op, threshold, for_cycles, enabled) VALUES (?,?,?,?,?,1)')
  db.transaction(() => { for (const r of DEFAULT_RULES) ins.run(clusterId, r.type, r.op, r.threshold, r.for_cycles) })()
}

export function listRules(clusterId) {
  return db.prepare('SELECT * FROM alert_rules WHERE cluster_id=? ORDER BY id').all(clusterId)
}

export function listAlertEvents(clusterId, limit = 50) {
  return db.prepare(
    `SELECT id, type, state, ts_start, ts_end, cycles, detail FROM alert_events
     WHERE cluster_id=? ORDER BY (state='firing') DESC, ts_start DESC LIMIT ?`
  ).all(clusterId, limit)
}

export function countFiring(clusterId) {
  return db.prepare("SELECT COUNT(*) AS c FROM alert_events WHERE cluster_id=? AND state='firing'").get(clusterId).c
}

export function getAlertEvent(clusterId, id) {
  return db.prepare('SELECT * FROM alert_events WHERE cluster_id=? AND id=?').get(clusterId, id)
}

export function insertAlertEvent(clusterId, ev) {
  const r = db.prepare(
    'INSERT INTO alert_events (cluster_id, type, state, ts_start, ts_end, cycles, detail) VALUES (?,?,?,?,?,?,?)'
  ).run(clusterId, ev.type, ev.state, ev.ts_start, ev.ts_end ?? null, ev.cycles ?? null, ev.detail ?? null)
  return r.lastInsertRowid
}

export function resolveAlertEvent(id, tsEnd) {
  db.prepare("UPDATE alert_events SET state='resolved', ts_end=? WHERE id=?").run(tsEnd, id)
}

export function setAlertRuleEnabled(ruleId, enabled) {
  db.prepare('UPDATE alert_rules SET enabled=? WHERE id=?').run(enabled ? 1 : 0, ruleId)
}

/** M2 规则编辑：新建（id 空）或按 id 更新；type 必须是注册表 key（调用方先经下拉选择） */
export function upsertAlertRule(clusterId, rule) {
  const type = String(rule.type || '').trim()
  if (!type) throw new Error('缺少指标 key')
  const op = ['>', '>=', '<', '<='].includes(rule.op) ? rule.op : '>'
  const threshold = Number(rule.threshold)
  if (!Number.isFinite(threshold)) throw new Error('阈值必须是数字')
  const forCycles = Math.max(1, Math.round(Number(rule.for_cycles) || 1))
  if (rule.id) {
    db.prepare('UPDATE alert_rules SET type=?, op=?, threshold=?, for_cycles=? WHERE id=? AND cluster_id=?')
      .run(type, op, threshold, forCycles, rule.id, clusterId)
    return rule.id
  }
  const r = db.prepare('INSERT INTO alert_rules (cluster_id, type, op, threshold, for_cycles, enabled) VALUES (?,?,?,?,?,1)')
    .run(clusterId, type, op, threshold, forCycles)
  return r.lastInsertRowid
}

export function deleteAlertRule(ruleId) {
  db.prepare('DELETE FROM alert_rules WHERE id=?').run(ruleId)
}

export function insertHotThreadSnapshot(clusterId, snap) {
  const r = db.prepare(
    'INSERT INTO hot_thread_snapshots (cluster_id, node, ts, trigger, raw_text, parsed_json) VALUES (?,?,?,?,?,?)'
  ).run(clusterId, snap.node, snap.ts, snap.trigger, snap.raw ?? null, snap.parsed ?? null)
  return r.lastInsertRowid
}

export function insertTaskSnapshot(clusterId, ts, tasksJson) {
  db.prepare('INSERT INTO task_snapshots (cluster_id, ts, tasks_json) VALUES (?,?,?)').run(clusterId, ts, tasksJson)
}

/** 任务快照序列（升序）：账本差分的原料（probes.taskLedger 消费） */
export function listTaskSnapshots(clusterId, sinceTs) {
  return db.prepare('SELECT ts, tasks_json FROM task_snapshots WHERE cluster_id=? AND ts>=? ORDER BY ts ASC').all(clusterId, sinceTs)
}

/* ═══ 告警外发记录 ═══ */

export function insertOutboundLog(row) {
  db.prepare('INSERT INTO outbound_log (ts, channel_id, channel_name, state, rule, ok, error) VALUES (?,?,?,?,?,?,?)')
    .run(row.ts, row.channel_id || '', row.channel_name || '', row.state || '', row.rule || '', row.ok ? 1 : 0, row.error || null)
}

export function listOutboundLog(limit = 5) {
  return db.prepare('SELECT ts, channel_name, state, rule, ok, error FROM outbound_log ORDER BY id DESC LIMIT ?').all(Math.max(1, Math.min(50, limit)))
}
