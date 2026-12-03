import { defineStore } from 'pinia'

/**
 * 集群数据层（M2）：15s 轮询四类 API + 差分引擎 + 会话时序缓冲。
 * - 差分：completed/total 类累计值 Δ/Δt 得速率；计数回退（重启）丢弃该周期（04-设计 §5.1）
 * - 会话时序：内存环形缓冲（480 点 ≈ 2h@15s），M3 接 SQLite 持久时序后切换数据源
 * - 视图数据全经主进程代理（渲染层不持凭据）
 */
const HIST_MAX = 480
const POLL_MS = 15000

function pickNodeStats(nodes) {
  // _nodes/stats/os,jvm,fs → [{ id, name, ip, cpuPct, heapPct, diskPct, load1m, heapUsedBytes, heapMaxBytes, nonHeapBytes }]
  // ES 字段偶尔缺失（OSHI 失效/部分响应），undefined 进 Math.round 会变 NaN——NaN 传给 ECharts 会炸 DataDiffer
  const safeRound = (v) => (Number.isFinite(v) ? Math.round(v) : null)
  const raw = nodes && nodes.nodes ? Object.values(nodes.nodes) : []
  return raw.map((n) => {
    const diskTotal = n.fs && n.fs.total ? n.fs.total.total_in_bytes : 0
    const diskFree = n.fs && n.fs.total ? n.fs.total.available_in_bytes : 0
    const la = n.os && n.os.cpu && n.os.cpu.load_average
    return {
      id: n.id,
      name: n.name,
      ip: n.ip || (n.http && n.http.bound_address && n.http.bound_address[0]) || null,
      // ES 低负载时 os.cpu.percent 可能报 -1（未计算），按无数据处理
      cpuPct: n.os && n.os.cpu ? safeRound(n.os.cpu.percent >= 0 ? n.os.cpu.percent : null) : null,
      heapPct: n.jvm && n.jvm.mem ? safeRound(n.jvm.mem.heap_used_percent) : null,
      diskPct: diskTotal ? safeRound((1 - diskFree / diskTotal) * 100) : null,
      // 负载仅 Linux 有；Windows 上 load_average 缺失 → null
      load1m: la && la['1m'] != null ? Math.round(la['1m'] * 100) / 100 : null,
      heapUsedBytes: n.jvm && n.jvm.mem ? n.jvm.mem.heap_used_in_bytes : null,
      heapMaxBytes: n.jvm && n.jvm.mem ? n.jvm.mem.heap_max_in_bytes : null,
      nonHeapBytes: n.jvm && n.jvm.mem ? n.jvm.mem.non_heap_used_in_bytes : null,
      // 堆外无固定上限（JVM 动态分配），用已提交（committed）做环形分母
      nonHeapCommittedBytes: n.jvm && n.jvm.mem ? n.jvm.mem.non_heap_committed_in_bytes : null,
      // 磁盘可用/总量（fs 段缺失时 diskTotal=0 视为无数据）
      diskAvailBytes: diskTotal ? diskFree : null,
      diskTotalBytes: diskTotal || null
    }
  }).sort((a, b) => (b.cpuPct || 0) - (a.cpuPct || 0))
}

/** 索引基础名（分组折叠启发式）：去掉末段日期/版本号 */
export function baseName(index) {
  return index.replace(/[._-](\d{4}[._-]\d{2}[._-]\d{2}|\d{8}|\d{6}|\d{2}|\d{4}|v\d+|\d+)$/, '') || index
}

export const useClusterStore = defineStore('cluster', {
  state: () => ({
    health: null,
    rootInfo: null,
    nodes: [],            // pickNodeStats 结果
    indices: [],          // _cat/indices 行
    shards: [],           // _cat/shards 行
    aliases: [],          // _cat/aliases 行（别名维度聚合用）
    qps: { search: 0, index: 0, ready: false },
    nodeSeries: {},                             // 每节点会话时序 { [name]: { cpu, heap, disk, nonHeap } }
    resInterval: (() => { try { const raw = localStorage.getItem('ob-res-interval'); if (raw === '0') return 0; return Number(raw) || 10000 } catch { return 10000 } })(),   // 节点资源独立采集间隔（关/2/5/10/30s，0=关闭轮询仅手动刷新）
    resTimer: null,
    nodesTs: null,
    lastTs: null,     // 最近一次 UI 轮询成功时刻（底部状态栏显示用）
    lastError: '',
    polling: false,
    clusterSeq: 0,        // 连接会话序号：每次 start()（连接/切集群/重连）+1，页面 watch 它重载本页数据
    collapsedGroups: {},  // { baseName: true }
    _prevTotals: null,
    _timer: null,
    _inflight: false
  }),

  getters: {
    nodeList: (s) => s.nodes,
    /** 矩阵列：按名称排序的节点 + 未分配伪列 */
    matrixNodes: (s) => {
      const names = [...new Set(s.shards.filter((x) => x.node).map((x) => x.node))].sort()
      return names.map((n) => {
        const st = s.nodes.find((x) => x.name === n)
        return { name: n, cpuPct: st ? st.cpuPct : null, heapPct: st ? st.heapPct : null, diskPct: st ? st.diskPct : null }
      })
    },
    unassignedShards: (s) => s.shards.filter((x) => x.state === 'UNASSIGNED'),
    /** 矩阵行：按基础名分组，组内按名称排序 */
    matrixGroups: (s) => {
      const groups = new Map()
      for (const sh of s.shards) {
        const base = baseName(sh.index)
        if (!groups.has(base)) groups.set(base, new Map())
        const g = groups.get(base)
        if (!g.has(sh.index)) g.set(sh.index, [])
        g.get(sh.index).push(sh)
      }
      return [...groups.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([base, byIndex]) => ({
          base,
          count: byIndex.size,
          indices: [...byIndex.entries()]
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([index, cells]) => ({ index, cells: cells.map((c) => ({ ...c, base })) }))
        }))
    },
    /** 索引列表（_cat/indices → 视图行）；system=系统索引（点号开头，索引页默认隐藏） */
    indexRows: (s) => s.indices.map((i) => ({
      index: i.index,
      system: i.index.startsWith('.'),
      health: i.health,
      status: i.status,
      pri: Number(i.pri || 0),
      rep: Number(i.rep || 0),
      docs: i['docs.count'] != null ? Number(i['docs.count']) : null,
      size: i['store.size'] || '—',
      created: i['creation.date'] ? Number(i['creation.date.string'] || i['creation.date']) : null
    }))
  },

  actions: {
    async refreshNodes() {
      /** 节点资源：拉主进程 collector 快照（节点采集由主进程独立 timer 驱动，频率经 IPC 设置） */
      const r = await window.obsidian.nodesLatest()
      if (!r.ok) return
      this.nodes = r.nodes
      this.nodesTs = r.ts
      for (const n of this.nodes) {
        const s = this.nodeSeries[n.name] || (this.nodeSeries[n.name] = { cpu: [], heap: [], disk: [], nonHeap: [], ts: [] })
        // 快照时间与上次相同（高频拉取）则不重复 push
        if (s.ts.length && s.ts[s.ts.length - 1] === r.ts) continue
        s.cpu.push(n.cpuPct); s.heap.push(n.heapPct); s.disk.push(n.diskPct); s.nonHeap.push(n.nonHeapBytes)
        s.ts.push(r.ts)
        for (const k of ['cpu', 'heap', 'disk', 'nonHeap', 'ts']) if (s[k].length > HIST_MAX) s[k].shift()
      }
    },

    startRes() {
      if (this.resTimer) clearInterval(this.resTimer)
      if (!this.resInterval) return   // 0=关闭自动采集（仅手动刷新），防 setInterval(0) 风暴
      this.refreshNodes()
      window.obsidian.nodesSetInterval(this.resInterval)   // 采集频率同步到主进程
      this.resTimer = setInterval(() => {
        if (document.visibilityState === 'visible') this.refreshNodes()
      }, this.resInterval)
    },
    stopRes() {
      if (this.resTimer) clearInterval(this.resTimer)
      this.resTimer = null
    },
    setResInterval(ms) {
      this.resInterval = ms
      try { localStorage.setItem('ob-res-interval', String(ms)) } catch { /* 无痕环境忽略 */ }
      window.obsidian.nodesSetInterval(ms)   // 采集频率主进程生效
      if (this.polling) this.startRes()   // 换频率即重启独立采集
    },

    async refresh() {
      if (this._inflight) return
      this._inflight = true
      try {
        await this.refreshNodes()
        const [h, cat, shards, cstats, root, aliases] = await Promise.all([
          window.obsidian.esRequest({ method: 'GET', path: '/_cluster/health' }),
          // expand_wildcards=all：含隐藏索引（ES9 默认通配展开不匹配系统索引，cerebro 口径=cluster state 全量）
          window.obsidian.esRequest({ method: 'GET', path: '/_cat/indices?format=json&h=health,status,index,pri,rep,docs.count,store.size,creation.date&expand_wildcards=all' }),
          window.obsidian.esRequest({ method: 'GET', path: '/_cat/shards?format=json&h=index,shard,prirep,state,store,node,unassigned.reason' }),
          window.obsidian.esRequest({ method: 'GET', path: '/_nodes/stats/indices' }),
          window.obsidian.esRequest({ method: 'GET', path: '/' }),
          window.obsidian.esRequest({ method: 'GET', path: '/_cat/aliases?format=json' })
        ])
        if (!h.ok) throw new Error(h.error || ('HTTP ' + h.status))
        this.health = h.data
        if (root.ok) this.rootInfo = root.data
        if (cat.ok) this.indices = cat.data || []
        if (shards.ok) this.shards = shards.data || []
        this.aliases = aliases.ok && Array.isArray(aliases.data) ? aliases.data : []

        // 差分 → 集群 QPS（全节点 query/indexing 累计计数）
        if (cstats.ok && cstats.data && cstats.data.nodes) {
          let q = 0, ix = 0
          for (const n of Object.values(cstats.data.nodes)) {
            const ind = n.indices || {}
            q += ind.query ? (ind.query.total || 0) : 0
            ix += ind.indexing ? (ind.indexing.total || 0) : 0
          }
          const now = Date.now()
          const prev = this._prevTotals
          if (prev && now > prev.ts) {
            const dts = (now - prev.ts) / 1000
            if (q >= prev.query && ix >= prev.indexing) {   // 回退（重启）则丢弃该周期
              this.qps = {
                search: Math.max(0, Math.round(((q - prev.query) / dts) * 10) / 10),
                index: Math.max(0, Math.round(((ix - prev.indexing) / dts) * 10) / 10),
                ready: true
              }
            }
            this._prevTotals = { ts: now, query: q, indexing: ix }
          } else if (!prev) {
            this._prevTotals = { ts: now, query: q, indexing: ix }
          }
        }

        // 每节点会话时序（总览/节点页堆外趋势消费）
        const nowTs = Date.now()
        for (const n of this.nodes) {
          const s = this.nodeSeries[n.name] || (this.nodeSeries[n.name] = { cpu: [], heap: [], disk: [], nonHeap: [], ts: [] })
          s.cpu.push(n.cpuPct); s.heap.push(n.heapPct); s.disk.push(n.diskPct); s.nonHeap.push(n.nonHeapBytes)
          s.ts.push(nowTs)
          for (const k of ['cpu', 'heap', 'disk', 'nonHeap', 'ts']) if (s[k].length > HIST_MAX) s[k].shift()
        }
        this.lastTs = new Date()
        this.lastError = ''
      } catch (err) {
        this.lastError = err.message
      } finally {
        this._inflight = false
      }
    },

    start() {
      if (this.polling) return
      this.polling = true
      this.clusterSeq++
      this.refresh()
      this.startRes()
      if (this._timer) clearInterval(this._timer)
      // 总览 UI 轮询固定 15s（与主采集周期一致；页面隐藏时暂停省资源）
      this._timer = setInterval(() => {
        if (document.visibilityState === 'visible') this.refresh()
      }, 15000)
    },

    stop() {
      this.polling = false
      if (this._timer) clearInterval(this._timer)
      this._timer = null
      this.stopRes()
      this._prevTotals = null
      this.nodeSeries = {}
      this.qps = { search: 0, index: 0, ready: false }
      this.health = null
      this.indices = []
      this.shards = []
      this.nodes = []
    },

    toggleGroup(base) {
      this.collapsedGroups[base] = !this.collapsedGroups[base]
    },

    /** 未分配分片 allocation explain */
    async explainShard(sh) {
      const primary = sh.prirep === 'p'
      return window.obsidian.esRequest({
        method: 'POST',
        path: '/_cluster/allocation/explain',
        body: { index: sh.index, shard: Number(sh.shard), primary }
      })
    },

    /** 重试所有失败分配（危险操作，调用方负责确认） */
    async rerouteRetryFailed() {
      return window.obsidian.esRequest({ method: 'POST', path: '/_cluster/reroute?retry_failed=true', body: {} })
    }
  }
})

