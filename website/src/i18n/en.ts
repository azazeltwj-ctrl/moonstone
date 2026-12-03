/**
 * 英文文案（根路由）。此对象的形状（Dict）是全站文案的类型基准，
 * zh.ts 必须与其严格同构——保证中英内容等价。
 */
const en = {
  meta: {
    title: 'Moonstone · Local-first Elasticsearch desktop console',
    description:
      'See every heartbeat of your cluster. A local-first desktop console for Elasticsearch 7/8/9 — health, shards, indexes, data, alerts and troubleshooting in one app. MIT open source.',
  },
  nav: {
    links: [
      { label: 'Why cerebro?', href: '#why' },
      { label: 'Features', href: '#features' },
      { label: 'Quick start', href: '#quickstart' },
      { label: 'FAQ', href: '#faq' },
    ],
    demo: { label: 'Live Demo', href: '/demo/' },
    download: 'Download',
    langOther: '中文',
  },
  hero: {
    eyebrow: 'Local-first · MIT open source · ES 7 / 8 / 9',
    title: 'See every heartbeat of your cluster. Hold every change with care.',
    sub: 'Moonstone is a local-first desktop console for Elasticsearch 7/8/9 — cluster health, shards, indexes, data browsing, alerts and troubleshooting in one lightweight app. Lighter than Kibana, more modern than cerebro.',
    ctaPrimary: 'Download',
    ctaSecondary: 'Try the live demo',
    ctaSecondaryHref: '/demo/',
    chips: ['Windows 10 / 11', 'Alpha · v0.1.0', 'MIT open source', 'ES 7 / 8 / 9'],
    shotCaption: 'Real product screenshot — cluster overview (Chinese UI)',
  },
  why: {
    eyebrow: 'Why move off cerebro',
    title: 'The successor cerebro never got.',
    lead: 'cerebro carried a generation of Elasticsearch operations — and stopped keeping up. Modern clusters run ES 8 and 9 behind authentication and TLS, and operators need more than a page of stats. Moonstone is an independent, modern successor: a desktop app that speaks ES 7/8/9 out of the box.',
    tableHead: ['Capability', 'cerebro', 'Moonstone'],
    rows: [
      { f: 'ES 8 / 9 compatibility', c: 'Archived, stuck on old versions', cm: 'stale', m: 'Built for 8.x, adapted to 9.x', mm: 'yes' },
      { f: 'REST console depth', c: 'Basic', cm: 'part', m: 'Dev Tools-grade: autocomplete, templates, tabs, history', mm: 'yes' },
      { f: 'Discover-style data browsing', c: '—', cm: 'no', m: 'Mappings, friendly query DSL, field drill-down', mm: 'yes' },
      { f: 'Local metrics & alerts', c: '—', cm: 'no', m: 'SQLite storage, threshold rules, webhook & IM push', mm: 'yes' },
      { f: 'Snapshot management', c: '—', cm: 'no', m: 'Repositories and snapshots with common operations', mm: 'yes' },
      { f: 'Multi-cluster switching', c: 'Single cluster', cm: 'part', m: 'Zero-cleanup switching, observation data kept', mm: 'yes' },
      { f: 'Modern desktop UX', c: 'Aged web UI', cm: 'stale', m: 'Dark & light themes, native desktop feel', mm: 'yes' },
      { f: 'Maintained & open source', c: 'No longer maintained', cm: 'stale', m: 'MIT, monthly release rhythm', mm: 'yes' },
    ],
    footnote:
      'Alpha note: the REST console and shard-allocation view are being upgraded to Dev-Tools depth before the first public release; alert templates and IM channels are on the same track.',
  },
  features: {
    eyebrow: 'What’s inside',
    title: 'Six things, one app.',
    lead: 'Everything cluster operations actually needs — nothing it doesn’t. No dashboards to build, no server to deploy, no data leaving your machine.',
    items: [
      { name: 'REST console', desc: 'A Dev Tools-grade console: autocomplete over API structure and your cluster, request templates, tabs and request history — right on your desktop.' },
      { name: 'Data browsing', desc: 'Discover-style browsing for indexes and documents. Understand mappings, query with a friendly DSL, drill into every field.' },
      { name: 'Alerts & observation', desc: 'Local metrics collected into SQLite, threshold rules with firing and recovery, push to webhooks and IM channels. No server required.' },
      { name: 'Shard allocation', desc: 'See where every shard lives, why unassigned shards wait and how recovery moves — one clear matrix.' },
      { name: 'Local-first & private', desc: 'Clusters, credentials and metrics stay on your machine. The renderer never talks to Elasticsearch directly; secrets are encrypted at rest.' },
      { name: 'Multi-cluster, zero friction', desc: 'Keep dev and prod side by side. Switching clusters never clears your observation data.' },
    ],
  },
  gallery: {
    eyebrow: 'Screenshots',
    title: 'The real thing, not a mockup.',
    lead: 'Captured from the running app in dark theme (Chinese UI). Light-theme captures ship with the first public release.',
    realPrefix: 'Real product screenshot · ',
    shots: [
      { label: 'Cluster overview', img: '/shots/dark-overview.png' },
      { label: 'Data browsing', img: '/shots/dark-data.png' },
      { label: 'Indexes', img: '/shots/dark-indices.png' },
      { label: 'Nodes', img: '/shots/dark-nodes.png' },
      { label: 'Alert rules', img: '/shots/dark-alerts-rules.png' },
      { label: 'REST console', img: '/shots/dark-console.png' },
    ],
    placeholderNote: 'Capture lands with the Dev Tools-grade console (S2)',
  },
  quick: {
    eyebrow: 'Quick start',
    title: 'Three steps to the full picture.',
    lead: 'No server to deploy, no agent to install, no account to create.',
    steps: [
      { t: 'Download the installer', desc: 'Windows 10/11. Installer and portable zip, zero dependencies.' },
      { t: 'Add a connection', desc: 'Cluster URL, Basic Auth or API Key, HTTPS with self-signed CA support.' },
      { t: 'See the whole cluster', desc: 'Health, shards, indexes, alerts — the full picture in one view.' },
    ],
  },
  pledge: {
    line: 'MIT licensed. Free, open source, no feature paywalls — the app you download is the app we build together.',
    note: 'Optional Pro later sells support, signed releases and update services — never features.',
  },
  faq: {
    eyebrow: 'FAQ',
    title: 'Before you start.',
    items: [
      { q: 'What’s the relationship with cerebro?', a: 'Moonstone is an independently developed modern successor, not a fork. cerebro is no longer maintained and hasn’t kept up with ES 8/9; Moonstone targets ES 7/8/9 as a local-first desktop app.' },
      { q: 'Does my data leave the machine?', a: 'No. All cluster traffic is issued by the desktop app itself; credentials are encrypted at rest with OS-level storage. No cloud, no telemetry.' },
      { q: 'Which Elasticsearch versions are supported?', a: '7.x (validated around 7.17), 8.x as the mainline, 9.x adapted with 8.x semantics. OpenSearch is not a compatibility target for now.' },
      { q: 'How far does multi-cluster go?', a: 'Designed for operating 1–2 clusters at a time: zero-cleanup switching, every page follows the active cluster. Fleet-style management (grouping, batch ops) is explicitly out of the roadmap.' },
      { q: 'Is it really free?', a: 'MIT — no feature gates. The optional Pro tier later will sell support, signed releases and update services, never features.' },
      { q: 'SmartScreen warns about an unknown publisher?', a: 'Alpha builds are not code-signed yet (an OV certificate is on the Pro roadmap). Click "More info → Run anyway" to install; we recommend verifying the SHA256 checksums attached to the Release page first.' },
      { q: 'Windows only?', a: 'Windows first. macOS and Linux builds are on the roadmap for the cross-platform milestone.' },
    ],
  },
  download: {
    eyebrow: 'Get Moonstone',
    title: 'Ready when you are.',
    status: 'v0.1.0-alpha.1 · Windows 10/11 x64 · installer + portable zip · MIT open source',
    getInstaller: 'Download installer',
    getZip: 'Download portable .zip',
    allReleases: 'All releases',
    unsigned: 'Alpha installers are not code-signed yet: Windows SmartScreen may warn about an unknown publisher — click "More info → Run anyway". Verify the SHA256 checksums attached to the Release page before installing.',
    tryDemo: 'Or take the live demo first — no install needed',
    tryDemoHref: '/demo/',
  },
  footer: {
    tagline: 'Local-first Elasticsearch desktop console',
    rights: '© 2026 Moonstone contributors · MIT',
  },
};

export default en;
