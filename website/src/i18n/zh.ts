/**
 * 中文文案（/zh/ 路由）。类型必须是 Dict（en 的形状）——保证中英内容等价。
 */
import type { Dict } from './index';

const zh: Dict = {
  meta: {
    title: 'Moonstone · 本地优先的 Elasticsearch 桌面运维台',
    description:
      '看见集群的每一次心跳，也握得住每一次改动。本地优先的 Elasticsearch 7/8/9 桌面运维台——健康、分片、索引、数据、告警与排障装进同一个应用，MIT 开源。',
  },
  nav: {
    links: [
      { label: '为什么换掉 cerebro', href: '#why' },
      { label: '功能', href: '#features' },
      { label: '快速开始', href: '#quickstart' },
      { label: 'FAQ', href: '#faq' },
    ],
    demo: { label: '在线体验', href: '/zh/demo/' },
    download: '下载',
    langOther: 'EN',
  },
  hero: {
    eyebrow: '本地优先 · MIT 开源 · ES 7 / 8 / 9',
    title: '看见集群的每一次心跳，也握得住每一次改动。',
    sub: 'Moonstone 是本地优先的 Elasticsearch 7/8/9 桌面运维台——集群健康、分片、索引、数据浏览、告警与排障，装进同一个轻量应用。比 Kibana 轻，比 cerebro 新。',
    ctaPrimary: '下载',
    ctaSecondary: '在线体验',
    ctaSecondaryHref: '/zh/demo/',
    chips: ['Windows 10 / 11', 'Alpha · v0.1.0', 'MIT 开源', 'ES 7 / 8 / 9'],
    shotCaption: '真实产品截图——集群总览',
  },
  why: {
    eyebrow: '为什么换掉 cerebro',
    title: 'cerebro 没等到的继任者。',
    lead: 'cerebro 承载了一代 ES 运维的记忆，然后停在了原地。如今的集群跑在 ES 8/9 上，隔着认证与 TLS，运维需要的不只是一页统计。Moonstone 是独立开发的现代继任者：一个开箱即说 ES 7/8/9 的桌面应用。',
    tableHead: ['能力', 'cerebro', 'Moonstone'],
    rows: [
      { f: 'ES 8/9 兼容', c: '停更于旧版本', cm: 'stale', m: '面向 8.x，按 9.x 语义适配', mm: 'yes' },
      { f: 'REST 控制台深度', c: '基础', cm: 'part', m: 'Dev Tools 级：补全、模板、多标签、历史', mm: 'yes' },
      { f: 'Discover 式数据浏览', c: '—', cm: 'no', m: 'mapping、友好查询语义、字段下钻', mm: 'yes' },
      { f: '本地指标与告警', c: '—', cm: 'no', m: 'SQLite 存储、阈值规则、Webhook 与 IM 推送', mm: 'yes' },
      { f: '快照管理', c: '—', cm: 'no', m: '仓库与快照常用运维', mm: 'yes' },
      { f: '多集群切换', c: '单集群', cm: 'part', m: '零清理切换，观测数据保留', mm: 'yes' },
      { f: '现代桌面体验', c: '界面陈旧', cm: 'stale', m: '深浅双主题，原生桌面质感', mm: 'yes' },
      { f: '持续维护与开源', c: '已停止维护', cm: 'stale', m: 'MIT，月度发布节奏', mm: 'yes' },
    ],
    footnote: 'Alpha 说明：REST 控制台与分片分配视图将在首个公开 Release 前升级到 Dev Tools 深度；告警模板与 IM 渠道同步推进。',
  },
  features: {
    eyebrow: '它有什么',
    title: '六件事，一个应用。',
    lead: '集群运维真正需要的一切，没有多余。不建仪表盘、不部署服务端、数据不出你的机器。',
    items: [
      { name: 'REST 控制台', desc: 'Dev Tools 级控制台：基于 API 结构与集群上下文自动补全、请求模板、多标签、请求历史——就在桌面。' },
      { name: '数据浏览', desc: 'Discover 式的索引与文档浏览。看懂 mapping，用友好的查询语义，下钻到每个字段。' },
      { name: '告警与观测', desc: '本地采集指标进 SQLite，阈值规则触发与恢复，推送 Webhook 与 IM 渠道，不依赖任何服务端。' },
      { name: '分片分配', desc: '每个分片在哪里、未分配为什么在等、恢复进行到哪——一张矩阵看清楚。' },
      { name: '本地优先与隐私', desc: '集群、凭据、指标都留在你的机器上。渲染进程不直接访问 Elasticsearch，凭据静态加密。' },
      { name: '多集群，零摩擦', desc: 'dev 与生产并存。切换集群不清空观测数据。' },
    ],
  },
  gallery: {
    eyebrow: '截图',
    title: '真实产品，不是概念稿。',
    lead: '来自实际运行的演示集群（深色主题）。浅色主题截图将随首个公开 Release 提供。',
    realPrefix: '真实产品截图 · ',
    shots: [
      { label: '集群总览', img: '/shots/dark-overview.png' },
      { label: '数据浏览', img: '/shots/dark-data.png' },
      { label: '索引管理', img: '/shots/dark-indices.png' },
      { label: '节点', img: '/shots/dark-nodes.png' },
      { label: '告警规则', img: '/shots/dark-alerts-rules.png' },
      { label: 'REST 控制台', img: '/shots/dark-console.png' },
    ],
    placeholderNote: '截图将随 Dev Tools 级控制台落地（S2）',
  },
  quick: {
    eyebrow: '快速开始',
    title: '三步，打开就是全貌。',
    lead: '不部署服务端、不装探针、不注册账号。',
    steps: [
      { t: '下载安装包', desc: 'Windows 10/11。安装包与便携 zip，零依赖。' },
      { t: '添加连接', desc: '集群地址、Basic Auth 或 API Key，HTTPS 支持自签 CA。' },
      { t: '打开就是全貌', desc: '健康、分片、索引、告警——一屏尽收。' },
    ],
  },
  pledge: {
    line: 'MIT 许可。免费、开源、无功能墙——你下载的就是我们一起构建的。',
    note: '后续可选的 Pro 只卖支持、签名发布与更新服务，永不开源功能收费。',
  },
  faq: {
    eyebrow: 'FAQ',
    title: '动手之前，常被问到的。',
    items: [
      { q: '和 cerebro 是什么关系？', a: 'Moonstone 是独立开发的现代继任者，不是 fork。cerebro 已停止维护、跟不上 ES 8/9；Moonstone 面向 ES 7/8/9，本地优先的桌面形态。' },
      { q: '数据会离开我的机器吗？', a: '不会。所有集群请求都由桌面应用自身发出；凭据经系统级能力静态加密。无云端、无遥测。' },
      { q: '支持哪些 Elasticsearch 版本？', a: '7.x（建议在 7.17 附近验证）、8.x 主线、9.x 按 8.x 语义适配；OpenSearch 2.x 已兼容（2.19 实测验证）。' },
      { q: '多集群支持到什么程度？', a: '面向同时管理 1-2 个集群：切换零清理、每个页面跟随当前集群。分组、批量等舰队式管理明确不在路线图上。' },
      { q: '真的免费吗？', a: 'MIT——无功能墙。后续可选的 Pro 只卖支持、签名发布与更新服务，永不开源功能收费。' },
      { q: 'SmartScreen 提示「未知发布者」？', a: 'Alpha 阶段安装包未购买代码签名证书（OV 签名在 Pro 路线图上）。点「更多信息 → 仍要运行」即可正常安装；建议安装前先核对 Release 页附带的 SHA256 校验值。' },
      { q: '只有 Windows？', a: 'Windows 优先。macOS 与 Linux 打包在跨平台里程碑的路线图上。' },
    ],
  },
  download: {
    eyebrow: '获取 Moonstone',
    title: '准备好了就出发。',
    status: 'v0.1.0-alpha.1 · Windows 10/11 x64 · 安装包 + 便携 zip · MIT 开源',
    getInstaller: '下载安装包',
    getZip: '下载便携版 zip',
    allReleases: '全部 Release',
    unsigned: 'Alpha 安装包未做代码签名：Windows SmartScreen 可能提示「未知发布者」，点「更多信息 → 仍要运行」即可；安装前建议核对 Release 页附带的 SHA256 校验值。',
    tryDemo: '或先在线体验——无需安装',
    tryDemoHref: '/zh/demo/',
  },
  footer: {
    tagline: '本地优先的 Elasticsearch 桌面运维台',
    rights: '© 2026 Moonstone contributors · MIT',
  },
};

export default zh;
