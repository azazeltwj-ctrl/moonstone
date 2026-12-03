import http from 'node:http'

/**
 * /metrics 只读端点（04-设计 §6 方案 C）：127.0.0.1 绑定，Prometheus 文本格式，
 * 供外部生态（Prometheus/Grafana）接入预留。端口占用时静默跳过（非核心链路）。
 */
let server = null
let snapshotFn = null

export function startMetricsServer(port = 9320, snapshotGetter) {
  snapshotFn = snapshotGetter
  server = http.createServer((req, res) => {
    if (req.url !== '/metrics') { res.writeHead(404).end(); return }
    const lines = []
    try {
      const snap = snapshotFn ? snapshotFn() : null
      if (snap) {
        if (snap.healthNum != null) {
          lines.push('# TYPE es_cluster_health_status gauge')
          lines.push(`es_cluster_health_status ${snap.healthNum}`)
          lines.push('# TYPE es_cluster_unassigned_primary gauge')
          lines.push(`es_cluster_unassigned_primary ${snap.unassignedPrimary || 0}`)
        }
        for (const n of snap.nodes || []) {
          const l = `{node="${n.name}"}`
          if (n.cpuPct != null) lines.push(`es_node_cpu_percent${l} ${n.cpuPct}`)
          if (n.heapPct != null) lines.push(`es_node_heap_percent${l} ${n.heapPct}`)
          if (n.diskPct != null) lines.push(`es_node_disk_percent${l} ${n.diskPct}`)
          if (n.nonHeapBytes != null) lines.push(`es_node_non_heap_bytes${l} ${n.nonHeapBytes}`)
          // M1 扩采集新键（与 metrics-registry.js 同步）
          if (n.rejectedWrite != null) lines.push(`es_node_threadpool_rejected_write${l} ${n.rejectedWrite}`)
          if (n.rejectedSearch != null) lines.push(`es_node_threadpool_rejected_search${l} ${n.rejectedSearch}`)
          if (n.rejectedMerge != null) lines.push(`es_node_threadpool_rejected_merge${l} ${n.rejectedMerge}`)
          if (n.queueWrite != null) lines.push(`es_node_threadpool_queue_write${l} ${n.queueWrite}`)
          if (n.breakerMaxPct != null) lines.push(`es_node_breaker_max_pct${l} ${n.breakerMaxPct}`)
          if (n.gcOldRatio != null) lines.push(`es_node_gc_old_ratio${l} ${n.gcOldRatio}`)
          if (n.gcYoungRatio != null) lines.push(`es_node_gc_young_ratio${l} ${n.gcYoungRatio}`)
        }
        if (snap.unassigned != null) lines.push(`es_cluster_shards_unassigned ${snap.unassigned}`)
        if (snap.rates) {
          if (snap.rates.qpsSearch != null) lines.push(`es_cluster_qps_search ${snap.rates.qpsSearch}`)
          if (snap.rates.qpsIndex != null) lines.push(`es_cluster_qps_index ${snap.rates.qpsIndex}`)
          if (snap.rates.merge != null) lines.push(`es_cluster_merge_time_s ${snap.rates.merge}`)
        }
      }
    } catch { /* 指标快照失败时返回已组装内容 */ }
    if (!lines.length) lines.push('# 无样本')
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' })
    res.end(lines.join('\n') + '\n')
  })
  server.on('error', (e) => console.warn('[metrics] /metrics 端点跳过：', e.code))
  server.listen(port, '127.0.0.1')
}

export function stopMetricsServer() {
  if (server) { server.close(); server = null }
}
