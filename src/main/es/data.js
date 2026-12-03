import { esRequest } from './client.js'

/**
 * 数据查询：Discover 式索引浏览的两个只读口。
 * - fieldCaps：GET /{index}/_field_caps?fields=* —— 一把拿全字段+类型（Discover 同款方案）
 * - search：POST /{index}/_search —— 主进程构造 query_string/from/size/sort/_source，
 *   from+size ≤ 10000（ES 默认上限），结果纯透传不落库；索引名经白名单字符校验防路径注入。
 * 字段类型映射：数值/日期/布尔/keyword 族/文本；Top5 聚合走 search 的 aggs 透传口（仍只读 POST _search）。
 */

const NUM_TYPES = new Set(['long', 'integer', 'short', 'byte', 'double', 'float', 'half_float', 'scaled_float', 'unsigned_long'])
const DATE_TYPES = new Set(['date', 'date_nanos'])
const BOOL_TYPES = new Set(['boolean'])
const TEXT_TYPES = new Set(['text', 'annotated_text', 'match_only_text'])
// 日期字段自动识别优先序（命中即用，否则取第一个 date 字段）
const PREFERRED_DATE = ['@timestamp', 'timestamp', 'time', '@ingested', 'ts']

function kindOf(type) {
  if (NUM_TYPES.has(type)) return 'num'
  if (DATE_TYPES.has(type)) return 'date'
  if (BOOL_TYPES.has(type)) return 'bool'
  if (TEXT_TYPES.has(type)) return 'text'
  return 'kw'   // keyword/ip/version/constant_keyword 等按可排序文本处理
}

const GROUP = { num: '数值', text: '文本', date: '日期', bool: '布尔', kw: '文本' }

const OK_NAME = /^[A-Za-z0-9_.@*-]+$/
const OK_FIELD = /^[A-Za-z0-9_.@]+$/

function reason(res, fallback) {
  const err = res.data && res.data.error
  if (typeof err === 'string') return err
  if (err && err.reason) return err.reason
  if (err && err.type) return `${err.type}: ${err.reason || ''}`
  return fallback
}

/**
 * 查询语义 v3（2026-11-20 用户简化定稿：仅两类查询）：
 * - 语义查询：`字段:值`=包含（text=分词包含 ∪ .keyword 子字段整值子串；keyword=真子串通配；
 *   数值/日期/布尔=match），`字段::值`=完全等于（text 走 .keyword 子字段；其余 term）。
 *   操作符 `and` / `or`（and 优先于 or）；裸词不再支持——直接报语法错，不猜全字段。
 * - DSL 查询：渲染端模式下拉选择（req.mode='dsl'）→ 整段 JSON 作为原生 ES query（≤8KB，
 *   省略外层 {} 自动补全）。`?` 与 `sql:` 前缀退役；语义模式输入 `{…}` 直接报错引导切模式。
 * 字段类型由渲染端随请求传 kinds={字段: ES类型}：类型感知构造子句，
 * 避免 wildcard/term 打在数值·日期字段上导致整查 400；嵌套字段条件自动包 nested query
 * （嵌套子文档必须 nested query 才能命中；同一 and 组内同根条件收进单个 nested——AND 落在同一嵌套文档内）。
 */
function clauseKind(kinds, f) {
  return (kinds && kinds[f]) ? kindOf(String(kinds[f])) : null
}

/** 字段的最近 nested 祖先路径；无则 null（object 子字段不需要包裹，直接点路径可查） */
function nestedRoot(kinds, f) {
  if (!kinds || typeof kinds !== 'object') return null
  let cur = f
  for (;;) {
    const d = cur.lastIndexOf('.')
    if (d <= 0) return null
    cur = cur.slice(0, d)
    if (String(kinds[cur]) === 'nested') return cur
  }
}

function containsClause(f, v, kind) {
  if (kind === 'text') {
    // 文本：分词包含 ∪ .keyword 子字段整值子串（子字段缺失=零命中，不抛错）
    return { bool: { minimum_should_match: 1, should: [
      { match: { [f]: v } },
      { wildcard: { [`${f}.keyword`]: { value: `*${v}*` } } }
    ] } }
  }
  if (kind === 'kw') return { wildcard: { [f]: { value: `*${v}*` } } }  // keyword：真子串包含
  return { match: { [f]: v } }  // 数值/日期/布尔/未知字段：match 兜底（任何类型都不抛错）
}

function exactClause(f, v, kind) {
  if (kind === 'text') {
    // 文本：.keyword 整值等于 ∪ 词元恰好等于（term 打 text 不抛错，只是难命中）
    return { bool: { minimum_should_match: 1, should: [
      { term: { [`${f}.keyword`]: v } },
      { term: { [f]: v } }
    ] } }
  }
  return { term: { [f]: v } }  // keyword/数值/日期/布尔/未知：term 精确
}

const TERM_RE = /^([\w.@]+)(::|:)(.+)$/

function parseTerm(t, kinds) {
  const m = TERM_RE.exec(t)
  const f = m && m[1]
  if (!f || !OK_FIELD.test(f)) {
    throw new Error(`条件「${t}」不合语法：语义查询仅支持 字段:值（包含）/ 字段::值（等于）/ and / or；原生 DSL 请以 { 开头`)
  }
  const v = m[3].replace(/^"(.*)"$/, '$1')
  const kind = clauseKind(kinds, f)
  const q = m[2] === '::' ? exactClause(f, v, kind) : containsClause(f, v, kind)
  const root = nestedRoot(kinds, f)
  return root ? { __nested: root, q } : { q }
}

/** and 组装配：同嵌套根条件收进单个 nested query（AND 语义落在同一嵌套文档内），其余平铺 */
function wrapGroup(terms) {
  const out = []
  const slots = new Map()
  for (const t of terms) {
    if (!t.__nested) { out.push(t.q); continue }
    if (!slots.has(t.__nested)) { const s = { __slot: true, root: t.__nested, arr: [] }; slots.set(t.__nested, s); out.push(s) }
    slots.get(t.__nested).arr.push(t.q)
  }
  return out.map((x) => (x.__slot
    ? { nested: { path: x.root, query: x.arr.length === 1 ? x.arr[0] : { bool: { must: x.arr } } } }
    : x))
}

/** DSL 分支：整段 JSON 作为 query；省略外层 {} 时自动补全解析（宽容格式，不猜语义） */
function parseDsl(s) {
  let dsl
  try { dsl = JSON.parse(s) } catch (e) {
    try { dsl = JSON.parse('{' + s + '}') } catch { throw new Error(`DSL 解析失败：${e.message}`) }
  }
  if (!dsl || typeof dsl !== 'object' || Array.isArray(dsl)) throw new Error('DSL 必须是 JSON 对象（query 主体），如 {"term":{"_id":"1"}}')
  if (JSON.stringify(dsl).length > 8192) throw new Error('DSL 超过 8KB 上限')
  return dsl
}

export function buildQuery(q, kinds = {}, mode = 'semantic') {
  const s = String(q || '').trim()
  if (!s) return { match_all: {} }
  if (mode === 'dsl') return parseDsl(s)
  if (s.startsWith('{')) throw new Error('「{…}」是 DSL 语法——请把查询模式切换为 DSL 查询')
  // or 分组、组内 and（and 优先于 or，SQL 惯例）
  const parts = s.split(/\s+or\s+/i)
    .map((g) => g.split(/\s+and\s+/i).map((t) => parseTerm(t.trim(), kinds)))
    .map(wrapGroup)
    .filter((arr) => arr.length)
  if (!parts.length) return { match_all: {} }
  const single = (arr) => (arr.length === 1 ? arr[0] : { bool: { must: arr } })
  return parts.length === 1 ? single(parts[0]) : { bool: { should: parts.map(single), minimum_should_match: 1 } }
}

/** 字段清单 + 自动识别的时间字段（无日期字段索引 → dateField=null，前端降级为纯列表） */
export async function dataFieldCaps(conn, index) {
  const name = String(index || '').trim()
  if (!name || !OK_NAME.test(name)) throw new Error('索引名不合法')
  const res = await esRequest({ ...conn, method: 'GET', path: `/${encodeURIComponent(name)}/_field_caps?fields=*` })
  if (res.status >= 300) throw new Error(reason(res, `field_caps ${res.status}`))
  const fields = (res.data && res.data.fields) || {}
  // ES field_caps 语义：fields[k] 是 { type → cap } 映射（同名跨索引不同类型时多键），
  // type 必须从各 cap 里取——直接读 caps.type 恒为 undefined，曾导致全部字段徽标显示 keyword。
  // 浏览语义治理（Kibana Discover 口径）：
  // 1) 元字段白名单：只留 _id/_index（_source/_routing/_version/_seq_no/_field_names/_ignored/_feature/
  //    _data_stream_timestamp/_doc_count 等 TSDB/data-stream 元字段对浏览均无意义，黑名单永远列不全）
  // 2) text 多字段子行（xxx.keyword）并入父字段展示为 sub（text ≈ keyword），不单独占行
  const META_KEEP = new Set(['_id', '_index'])
  const CONTAINER = new Set(['nested', 'object'])
  const list = []
  const byName = new Map()
  for (const [f, caps] of Object.entries(fields)) {
    if (!OK_FIELD.test(f)) continue
    const types = [...new Set(Object.values(caps).map((c) => String((c && c.type) || '?')))]
    if (f.startsWith('_')) {
      if (META_KEEP.has(f)) list.push({ f, ty: types[0], g: 'meta', agg: false })
      continue
    }
    const it = { f, ty: types[0], g: GROUP[kindOf(types[0])] || '文本', agg: Object.values(caps).every((c) => c.aggregatable !== false) }
    list.push(it)
    byName.set(f, it)
  }
  // 子字段归位（2026-11-20 嵌套树化）：
  // - 最近已收录祖先为 nested/object 容器 → 挂进容器 kids（渲染端可展开、可查询下级）
  // - 最近祖先为叶子类型（text 的 .keyword 等多字段）→ 合并 sub 徽标（text≈keyword 口径不变）
  // - 无已收录祖先 → 独立叶子（点路径直存文档，如 http.status 而 http 未映射）
  const subTy = new Map()
  for (const it of list) {
    const d = it.f.lastIndexOf('.')
    if (d <= 0) continue
    let cur = it.f.slice(0, d)
    let anc = null
    for (;;) {
      anc = byName.get(cur)
      if (anc) break
      const d2 = cur.lastIndexOf('.')
      if (d2 <= 0) break
      cur = cur.slice(0, d2)
    }
    if (!anc) continue
    if (CONTAINER.has(anc.ty)) {
      if (!anc.kids) anc.kids = []
      anc.kids.push(it)
      it.__kid = true
    } else {
      subTy.set(anc.f, it.ty)
    }
  }
  const top = list.filter((it) => !it.__kid)
  for (const it of top) if (subTy.has(it.f)) it.sub = subTy.get(it.f)
  // 日期字段置顶（Discover 惯例），其余字母序（子字段随容器，不占顶层；嵌套日期不做时间字段候选——直方图需 nested aggs）
  top.sort((a, b) => (a.g === '日期' ? 0 : 1) - (b.g === '日期' ? 0 : 1) || a.f.localeCompare(b.f))
  const dates = top.filter((x) => kindOf(x.ty) === 'date')
  const dateField = PREFERRED_DATE.map((p) => dates.find((d) => d.f === p)).find(Boolean) || dates[0] || null
  return { ok: true, index: name, fields: top, dateField: dateField ? dateField.f : null }
}

/** 系统索引清单（含 hidden）：v7 的 _cat/indices 不返回 hidden 索引且不支持 expand_wildcards 参数，
 *  改用 _cluster/health?level=indices（status）+ _stats（docs）拼装，v7/v9 通用。只返回点号开头的系统索引。 */
export async function listSysIndices(conn) {
  const h = await esRequest({ ...conn, method: 'GET', path: '/_cluster/health?level=indices&filter_path=indices' })
  if (h.status >= 300) throw new Error(reason(h, `health ${h.status}`))
  const st = await esRequest({ ...conn, method: 'GET', path: '/_stats?filter_path=indices.*.total.docs.count' })
  const docsMap = (st.data && st.data.indices) || {}
  const out = []
  for (const [idx, info] of Object.entries((h.data && h.data.indices) || {})) {
    if (!idx.startsWith('.')) continue
    const d = docsMap[idx] && docsMap[idx].total && docsMap[idx].total.docs ? docsMap[idx].total.docs.count : 0
    out.push({ index: idx, health: info.status || '—', 'docs.count': String(d) })
  }
  out.sort((a, b) => a.index.localeCompare(b.index))
  return out
}

/**
 * 统一查询：命中分页 + 命中直方图（date_histogram）一次拿到；
 * req.aggs 为字段浮层（Top5/统计）的只读透传口（size 强制 0，JSON ≤ 8KB）。
 */
export async function dataSearch(conn, req = {}) {
  const name = String(req.index || '').trim()
  if (!name || !OK_NAME.test(name)) throw new Error('索引名不合法')
  const size = req.aggOnly ? 0 : Math.max(1, Math.min(200, Math.round(Number(req.size) || 50)))
  const from = Math.max(0, Math.round(Number(req.from) || 0))
  if (from + size > 10000) throw new Error('from+size 超过 10000 上限，请收窄时间范围或返回前页')

  const must = []
  const q = String(req.query || '').trim()
  if (q) must.push(buildQuery(q, req.kinds, req.mode))
  const filter = []
  const chips = Array.isArray(req.filters) ? req.filters.slice(0, 20) : []
  for (const c of chips) {
    const f = String((c && c.f) || '').trim()
    const v = String((c && c.v) ?? '')
    if (!f || !v || !OK_FIELD.test(f)) continue
    const root = nestedRoot(req.kinds, f)
    const q = { match: { [f]: v } }
    filter.push(root ? { nested: { path: root, query: q } } : q)
  }
  const range = (req.range && typeof req.range === 'object') ? req.range : null
  const dateField = OK_FIELD.test(String(req.dateField || '')) ? String(req.dateField) : null
  if (range && dateField) {
    const r = {}
    const gte = Number(range.gte), lte = Number(range.lte)
    if (Number.isFinite(gte)) r.gte = gte
    if (Number.isFinite(lte)) r.lte = lte
    if (Object.keys(r).length) filter.push({ range: { [dateField]: { ...r, format: 'epoch_millis' } } })
  }

  let query = { match_all: {} }
  if (must.length || filter.length) {
    query = { bool: {} }
    if (must.length) query.bool.must = must
    if (filter.length) query.bool.filter = filter
  }
  const body = { from, size, track_total_hits: true, query }

  const sort = (req.sort && typeof req.sort === 'object') || null
  const sortF = sort ? String(req.sort.f || '').trim() : ''
  if (sortF && OK_FIELD.test(sortF)) {
    body.sort = [{ [sortF]: { order: Number(req.sort.dir) < 0 ? 'desc' : 'asc' } }]
  }

  const interval = String(req.interval || '').trim()
  if (dateField && range && /^[0-9]+[smhd]$/.test(interval)) {
    const gte = Number(range.gte), lte = Number(range.lte)
    body.aggs = {
      h: {
        date_histogram: { field: dateField, fixed_interval: interval, min_doc_count: 0 },
        ...(Number.isFinite(gte) && Number.isFinite(lte) ? { extended_bounds: { min: gte, max: lte } } : {})
      }
    }
  }
  if (req.aggs && typeof req.aggs === 'object' && !Array.isArray(req.aggs)) {
    try {
      const s = JSON.stringify(req.aggs)
      if (s.length <= 8192) { body.aggs = JSON.parse(s); if (req.aggOnly) body.size = 0 }
    } catch { /* 非法 aggs 忽略 */ }
  }

  const res = await esRequest({ ...conn, method: 'POST', path: `/${encodeURIComponent(name)}/_search`, body })
  if (res.status >= 300) {
    const e = new Error(reason(res, `search ${res.status}`))
    e.badRequest = res.status < 500
    throw e
  }
  const d = res.data || {}
  const hits = d.hits || {}
  const total = typeof hits.total === 'object' ? (hits.total.value || 0) : (hits.total || 0)
  return {
    ok: true,
    total,
    took: Number.isFinite(d.took) ? d.took : null,
    hits: (hits.hits || []).map((h) => ({ _id: h._id, _index: h._index, _score: h._score, _source: h._source || {} })),
    buckets: (((d.aggregations || {}).h || {}).buckets || [])
      .map((b) => ({ t: Number(b.key), c: Number(b.doc_count) }))
      .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c)),
    // 字段浮层（Top5/统计）的原始聚合结果；仅 aggs 透传时非空
    aggs: req.aggs ? (d.aggregations || null) : null
  }
}
