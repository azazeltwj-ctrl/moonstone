/**
 * 指标注册表：
 * 指标 key 的唯一权威来源——仪表盘、节点页、告警、钻取、Prometheus 端点全部消费这里，
 * 禁止在任何第二处再写一份 key 表（历史上"告警与图表两张皮"就是缺这一层的后果）。
 *
 * 字段约定：
 * - scope: 'cluster' 集群一条线（scope_id=''）｜'node' 每节点一条线（scope_id=节点名）｜'both' 双落
 *   （线程池/断路器类：node scope 供节点页与钻取，cluster scope 供仪表盘聚合面）
 * - kind: gauge=即时值｜counter-diff=累计计数器按采集周期差分（次/周期）｜rate=差分速率｜avg=窗口均值
 * - alert: M2 告警求值器注册表化时的默认阈值（本表即规则编辑下拉的数据源）
 */
export const TP_POOLS = ['search', 'write', 'merge']   // 重点池：饱和/拒绝信号的先导来源

const poolMetrics = (kind, unit, zh, alert) => TP_POOLS.map((pool) => ({
  key: `threadpool_${kind}_${pool}`,
  scope: 'both',
  label: `${pool} ${zh}`,
  unit,
  kind,
  pool,
  alert
}))

export const METRICS = [
  /* ── 集群 · 服务面（RED：Rate / Errors / Duration / Saturation） ── */
  { key: 'qps_search', scope: 'cluster', label: 'Search Rate（查询速率）', unit: 'ops/s', kind: 'rate' },
  { key: 'qps_index', scope: 'cluster', label: 'Indexing Rate（写入速率）', unit: 'ops/s', kind: 'rate' },
  { key: 'latency_query_ms', scope: 'cluster', label: 'Query Latency（查询延迟·窗口均值）', unit: 'ms', kind: 'avg' },
  { key: 'latency_index_ms', scope: 'cluster', label: 'Index Latency（写入延迟·窗口均值）', unit: 'ms', kind: 'avg' },
  ...poolMetrics('rejected', '次/周期', 'Rejected（线程池拒绝）', { op: '>', threshold: 0, forCycles: 1 }),
  { key: 'shards_unassigned', scope: 'cluster', label: 'Unassigned Shards（未分配分片）', unit: '个', kind: 'gauge' },
  { key: 'shards_unassigned_primary', scope: 'cluster', label: 'Unassigned Primaries（未分配主分片）', unit: '个', kind: 'gauge', alert: { op: '>', threshold: 0, forCycles: 1 } },
  { key: 'threadpool_queue_write', scope: 'both', label: 'write Queue（写入队列积压）', unit: '个', kind: 'gauge' },
  { key: 'threadpool_queue_search', scope: 'both', label: 'search Queue（查询队列积压）', unit: '个', kind: 'gauge' },
  { key: 'threadpool_queue_merge', scope: 'both', label: 'merge Queue（合并队列积压）', unit: '个', kind: 'gauge' },

  /* ── 资源面（USE：Utilization / Saturation / Errors） ── */
  { key: 'cpu_percent', scope: 'node', label: 'CPU（节点 CPU）', unit: '%', kind: 'gauge', alert: { op: '>', threshold: 90, forCycles: 2 } },
  { key: 'heap_percent', scope: 'node', label: 'Heap（堆内存使用率）', unit: '%', kind: 'gauge', alert: { op: '>', threshold: 85, forCycles: 2 } },
  { key: 'disk_percent', scope: 'node', label: 'Disk（磁盘使用率）', unit: '%', kind: 'gauge', alert: { op: '>', threshold: 85, forCycles: 1 } },
  { key: 'non_heap_bytes', scope: 'node', label: 'Non-Heap（堆外内存）', unit: 'bytes', kind: 'gauge' },
  { key: 'breaker_max_pct', scope: 'both', label: 'Breaker Max（断路器最大占比）', unit: '%', kind: 'gauge', alert: { op: '>', threshold: 80, forCycles: 2 } },
  { key: 'gc_old_ratio', scope: 'node', label: 'Old GC Pause（老年代停顿占比）', unit: '%', kind: 'gauge', remark: 'ΔGC耗时/采集墙钟，占比持续走高是堆压力先导' },
  { key: 'gc_young_ratio', scope: 'node', label: 'Young GC Pause（年轻代停顿占比）', unit: '%', kind: 'gauge' },

  /* ── 归因印证（既有） ── */
  { key: 'merge_time_s', scope: 'cluster', label: 'Merge Time（合并耗时）', unit: 's/s', kind: 'rate' },
  { key: 'refresh_time_s', scope: 'cluster', label: 'Refresh Time（刷新耗时）', unit: 's/s', kind: 'rate' },
  { key: 'flush_time_s', scope: 'cluster', label: 'Flush Time（落盘耗时）', unit: 's/s', kind: 'rate' },
  { key: 'health_status', scope: 'cluster', label: 'Health（集群健康 0绿/1黄/2红）', unit: '', kind: 'gauge', alert: { op: '>=', threshold: 1, forCycles: 2 } }
]

export function findMetric(key) {
  return METRICS.find((m) => m.key === key) || null
}
