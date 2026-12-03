import { defineStore } from 'pinia'

/** 仪表盘数据（M3）：按时间跨度从主进程 SQLite 拉历史序列 */
export const SPANS = [
  { id: '1h', label: '1h', ms: 3600e3 },
  { id: '6h', label: '6h', ms: 6 * 3600e3 },
  { id: '24h', label: '24h', ms: 24 * 3600e3 },
  { id: '7d', label: '7d', ms: 7 * 24 * 3600e3 }
]

export const useDashboardStore = defineStore('dashboard', {
  state: () => ({
    span: '1h',
    loading: false,
    error: '',
    cluster: {},      // { qps_search: {ts,values}, ... }
    nodes: {},        // { 'node-1': { cpu: {ts,values}, heap: {...} } }
    nodeNames: [],
    topIdx: [],       // [{ idx, ts, values }]
    /* M3 两窗对比：对比窗 = 主窗左移同宽；cmpOn 持久化在 localStorage（ob-dash-cmp） */
    cmpOn: (() => { try { return localStorage.getItem('ob-dash-cmp') === '1' } catch { return false } })(),
    clusterCmp: {},
    nodesCmp: {},
    topPrev: []
  }),
  getters: {
    spanMs: (s) => (SPANS.find((x) => x.id === s.span) || SPANS[0]).ms
  },
  actions: {
    setCompare(on) {
      if (this.cmpOn === on) return
      this.cmpOn = on
      try { localStorage.setItem('ob-dash-cmp', on ? '1' : '0') } catch {}
      this.load()
    },
    async load() {
      this.loading = true
      this.error = ''
      try {
        const spanMs = this.spanMs
        const defs = [
          { key: 'qps_search', scope: 'cluster', scopeId: '', metric: 'qps_search' },
          { key: 'qps_index', scope: 'cluster', scopeId: '', metric: 'qps_index' },
          { key: 'latency_query_ms', scope: 'cluster', scopeId: '', metric: 'latency_query_ms' },
          { key: 'latency_index_ms', scope: 'cluster', scopeId: '', metric: 'latency_index_ms' },
          { key: 'merge_time_s', scope: 'cluster', scopeId: '', metric: 'merge_time_s' },
          { key: 'refresh_time_s', scope: 'cluster', scopeId: '', metric: 'refresh_time_s' },
          { key: 'flush_time_s', scope: 'cluster', scopeId: '', metric: 'flush_time_s' },
          { key: 'health_status', scope: 'cluster', scopeId: '', metric: 'health_status' },
          // M1 八面板新序列（集群 scope 聚合线；服务行 Rejected/Shards&Queue + 资源行 Breaker）
          { key: 'tp_rej_write', scope: 'cluster', scopeId: '', metric: 'threadpool_rejected_write' },
          { key: 'tp_rej_search', scope: 'cluster', scopeId: '', metric: 'threadpool_rejected_search' },
          { key: 'tp_rej_merge', scope: 'cluster', scopeId: '', metric: 'threadpool_rejected_merge' },
          { key: 'shards_unassigned', scope: 'cluster', scopeId: '', metric: 'shards_unassigned' },
          { key: 'tp_queue_write', scope: 'cluster', scopeId: '', metric: 'threadpool_queue_write' },
          { key: 'breaker_max_pct', scope: 'cluster', scopeId: '', metric: 'breaker_max_pct' }
        ]
        // 节点清单：从一次节点实时快照拿名字（collector 每 10s 刷新）
        const nodesRes = await window.obsidian.esRequest({ method: 'GET', path: '/_nodes/stats/os,jvm,fs' })
        const names = nodesRes.ok && nodesRes.data && nodesRes.data.nodes
          ? Object.values(nodesRes.data.nodes).map((n) => n.name) : []
        for (const nm of names) {
          defs.push({ key: `node:${nm}:cpu`, scope: 'node', scopeId: nm, metric: 'cpu_percent' })
          defs.push({ key: `node:${nm}:heap`, scope: 'node', scopeId: nm, metric: 'heap_percent' })
        }
        const r = await window.obsidian.metricsHistory({ defs, spanMs })
        if (!r.ok) throw new Error(r.error)
        this.cluster = {}
        this.nodes = {}
        for (const s of r.series) {
          if (s.scope === 'node') {
            const nm = s.scopeId
            if (!this.nodes[nm]) this.nodes[nm] = {}
            this.nodes[nm][s.metric] = { ts: s.ts, values: s.values }
          } else {
            this.cluster[s.metric] = { ts: s.ts, values: s.values }
          }
        }
        this.nodeNames = names
        const top = await window.obsidian.metricsTopIndices({ spanMs, n: 5 })
        this.topIdx = top.ok ? top.series : []

        /* M3：对比窗 = 主窗左移同宽的【有界窗口】[now-2span, now-span]（querySeries 无上界会把主窗捞进来） */
        if (this.cmpOn) {
          const fromTs = Date.now() - 2 * spanMs
          const toTs = Date.now() - spanMs
          const rc = await window.obsidian.metricsHistory({ defs, spanMs, fromTs, toTs })
          this.clusterCmp = {}
          this.nodesCmp = {}
          if (rc.ok) {
            for (const s of rc.series) {
              if (s.scope === 'node') {
                if (!this.nodesCmp[s.scopeId]) this.nodesCmp[s.scopeId] = {}
                this.nodesCmp[s.scopeId][s.metric] = { ts: s.ts, values: s.values }
              } else {
                this.clusterCmp[s.metric] = { ts: s.ts, values: s.values }
              }
            }
          }
          const tp = await window.obsidian.metricsTopIndices({ spanMs, n: 5, fromTs, toTs })
          this.topPrev = tp.ok ? tp.series : []
        } else {
          this.clusterCmp = {}
          this.nodesCmp = {}
          this.topPrev = []
        }
      } catch (err) {
        this.error = err.message
      } finally {
        this.loading = false
      }
    }
  }
})
