import http from 'node:http'
import https from 'node:https'
import { URL } from 'node:url'
import { mockEsRequest } from './mock-cluster.js'

/**
 * 轻量 ES 传输层（自研，不引 @elastic/elasticsearch —— 03-架构 §3.1）。
 * 所有集群 HTTP 由主进程发出（PRD 非功能：渲染进程永不直连 ES）。
 *
 * cfg: { url, method?, path, body?, auth?: {type:'none'|'basic'|'apiKey', username?, password?, apiKey?},
 *        tls?: {mode:'default'|'ignoreUnauthorized'|'ca', caPem?}, timeoutMs? }
 * 返回 { status, costMs, data, text }
 */
export function esRequest(cfg) {
  // demo 模式：不发任何网络请求，内存模拟器应答（探活/采集/探针/控制台全链生效）
  if (cfg && cfg.demo) return mockEsRequest(cfg)
  // 连接配置是扁平形状（authType/username/password/apiKey/tlsMode/caPem，见 ipc.toConnCfg），
  // 兼容嵌套 auth/tls 形状——在此统一归一，否则 Basic/TLS 配置静默失效（表现为 401）
  const auth = cfg.auth || {
    type: cfg.authType || (cfg.apiKey ? 'apiKey' : 'none'),
    username: cfg.username,
    password: cfg.password,
    apiKey: cfg.apiKey
  }
  const tls = cfg.tls || { mode: cfg.tlsMode || 'default', caPem: cfg.caPem }
  const { url, method = 'GET', path = '/', body, timeoutMs = 10000 } = cfg
  return new Promise((resolve, reject) => {
    let base
    try {
      base = new URL(url)
    } catch {
      return reject(new Error('集群地址无效，应为 http(s)://host:port'))
    }
    const isHttps = base.protocol === 'https:'
    const mod = isHttps ? https : http
    const headers = { Accept: 'application/json' }
    if (auth.type === 'basic' && auth.username != null) {
      headers.Authorization = 'Basic ' + Buffer.from(`${auth.username}:${auth.password || ''}`).toString('base64')
    } else if (auth.type === 'apiKey' && auth.apiKey) {
      headers.Authorization = 'ApiKey ' + auth.apiKey
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'

    const options = {
      protocol: base.protocol,
      hostname: base.hostname,
      port: base.port || (isHttps ? 443 : 80),
      method,
      path: base.pathname.replace(/\/$/, '') + (path.startsWith('/') ? path : '/' + path),
      headers,
      timeout: timeoutMs
    }
    if (isHttps) {
      options.rejectUnauthorized = tls.mode !== 'ignoreUnauthorized'
      if (tls.mode === 'ca' && tls.caPem) options.ca = [tls.caPem]
    }

    const started = Date.now()
    const req = mod.request(options, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let data = null
        try { data = text ? JSON.parse(text) : null } catch { /* 非 JSON 响应保留 text */ }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, costMs: Date.now() - started, data, text })
      })
    })
    req.on('timeout', () => {
      req.destroy(new Error(`请求超时（${timeoutMs}ms）——集群无响应`))
    })
    req.on('error', (err) => {
      const code = err.code || ''
      if (code === 'ECONNREFUSED') reject(new Error('连接被拒绝——服务未启动或端口不对'))
      else if (code === 'EPROTO' || /WRONG_VERSION_NUMBER|SSL_ROUTINES/i.test(err.message))
        reject(new Error('HTTPS 握手失败——该端口大概率不是 HTTPS 服务，把地址改为 http:// 再试；若是 HTTPS 但证书自签，到「高级」里调整 TLS 校验'))
      else if (code.startsWith('HPE_')) reject(new Error('对端返回的不是 HTTP 协议——9300 这类传输端口不提供 REST API，请改用 9200'))
      else if (code === 'CERT_HAS_EXPIRED' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || /certificate/i.test(err.message))
        reject(new Error('TLS 证书校验失败——内网自签证书请在「高级」里选择忽略校验或上传 CA（' + err.message + '）'))
      else if (code === 'ENOTFOUND') reject(new Error('主机名无法解析——检查地址拼写'))
      else reject(err)
    })
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body))
    req.end()
  })
}

/** 主进程内直接探测一个集群（连接管理用），返回可读的错误信息或集群档案 */
export async function probeCluster(cfg) {
  const root = await esRequest({ ...cfg, method: 'GET', path: '/' })
  if (root.status !== 200) throw new Error(`探活失败：HTTP ${root.status}`)
  const version = root.data && root.data.version && root.data.version.number
  if (!version) throw new Error('响应不是 Elasticsearch（未找到 version 字段）')
  const major = parseInt(version.split('.')[0], 10)
  const health = await esRequest({ ...cfg, method: 'GET', path: '/_cluster/health' })
  if (health.status !== 200) throw new Error(`健康查询失败：HTTP ${health.status}`)
  return {
    clusterName: (health.data && health.data.cluster_name) || '(unknown)',
    // OpenSearch 的 health 不带 cluster_uuid（在根路径上），两处兜底
    clusterUuid: (root.data && root.data.cluster_uuid) || (health.data && health.data.cluster_uuid) || null,
    version,
    major,
    adapter: major >= 8 ? 'v8' : 'v7',
    status: (health.data && health.data.status) || 'unknown',
    health: health.data
  }
}
