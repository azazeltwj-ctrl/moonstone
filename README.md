# Moonstone

> Local-first Elasticsearch desktop console for cluster inspection, index operations, metrics, alerts, and troubleshooting.

Moonstone 是一个本地优先的 Elasticsearch 桌面运维台。它把集群总览、索引操作、数据浏览、REST 控制台、节点与任务诊断、本地时序指标、告警和快照管理放在一个 Windows 桌面应用中。

当前版本是 **alpha**：核心路径面向日常内网运维和测试集群验证，不建议在没有备份和变更评审的情况下直接对生产集群执行破坏性操作。

## 适合的场景

- 替代老旧 cerebro，获得更现代的 ES 7/8/9 管理界面。
- 在个人 Windows 机器上连接内网集群，统一处理认证、TLS 和自签证书。
- 查看集群健康、节点、分片、索引、任务和快照。
- 通过 REST 控制台执行 Elasticsearch API 请求。
- 使用本地 SQLite 保存短期指标趋势、告警事件和排障快照，不依赖服务端插件或外部时序平台。
- 在 CPU、heap、磁盘、未分配分片等异常发生时，结合节点、索引、hot threads 和任务信息进行下钻分析。

## 当前能力

- 集群连接：无认证、Basic Auth、API Key、HTTP/HTTPS、自签 CA、忽略证书校验。
- 集群总览：健康状态、节点、索引、分片、文档数和存储概览。
- 索引管理：列表筛选、常用 settings、别名以及 open/close/refresh/flush/forcemerge/delete 等操作。
- 数据浏览：mapping 查看与基础查询。
- 节点与任务：节点详情、插件、drain/undrain、`_tasks`、长任务取消和 hot threads 探针。
- 本地观测：定时采集、SQLite 持久化、趋势查询、1 分钟/10 分钟降采样。
- 告警：内置规则、告警状态、恢复通知、应用内提示和托盘通知。
- 外发通知：Webhook/IM 渠道配置与发送记录。
- REST 控制台：请求由 Electron 主进程代理，自动携带本地保存的认证信息。
- 快照：repository 和 snapshot 的查看及常用管理操作。

## 明确不做

- 不做 Kibana Discover、Dashboard 或业务数据可视化分析。
- 不内置自动化决策执行或自治运维能力，危险操作由用户显式确认。
- 不提供多人访问、RBAC 或服务端审计体系。
- 不承诺替代完整 Prometheus/Grafana/ELK 可观测平台。
- OpenSearch 当前不是主线兼容目标。

## 安全模型

- 渲染进程不直接访问 Elasticsearch，所有集群 HTTP 请求都由 Electron 主进程发出。
- 保存的密码、API Key 和 CA 内容优先使用 Electron `safeStorage` 加密；系统能力不可用时才会降级并给出明文警告。
- 连接信息保存在本机应用数据目录，不会上传到 Moonstone 的云端服务。
- 删除索引等不可逆操作需要显式确认。即便如此，也请先在测试集群验证，并确保生产集群有快照和变更审批。

更多说明见 [SECURITY.md](SECURITY.md)。

## 兼容性

| 项目 | 当前状态 |
| --- | --- |
| Elasticsearch 7.x | 设计支持，建议至少使用 7.17 附近版本验证 |
| Elasticsearch 8.x | 主线支持，覆盖认证与 TLS 场景 |
| Elasticsearch 9.x | 按 8.x API 语义适配，已用本地 9.x 场景验证 |
| Windows 10/11 | 当前打包目标 |
| macOS/Linux | 暂未作为发布目标 |
| OpenSearch | 未验证，不承诺兼容 |

## 开发

环境要求：

- Node.js 20 或更新版本
- Windows 10/11
- 可访问的 Elasticsearch 7.x/8.x/9.x 测试集群

常用命令：

```powershell
npm install
npm run dev
npm run build
npm run dist:win
```

原生模块 `better-sqlite3` 如遇 Electron ABI 问题，可执行：

```powershell
npx electron-rebuild -f -w better-sqlite3
```

## 项目结构

```text
src/
  main/          # Electron 主进程：连接、采集、IPC、SQLite、告警、探针、更新
  preload/       # contextBridge 白名单 API
  renderer/      # Vue 3 + Pinia + ECharts + CodeMirror
  easyui/        # React 交互组件岛
docs/            # 当前产品文档
website/         # 静态产品介绍页
build/           # 打包品牌资源
```

## 文档

- [产品需求文档](docs/01-产品需求文档PRD.md)
- [技术架构文档](docs/03-技术架构文档.md)
- [监控机制设计](docs/04-监控机制设计文档.md)
- [开源前检查清单](docs/open-source-checklist.md)
- [贡献指南](CONTRIBUTING.md)

历史 AI、Agent、商业化和阶段性开发计划不随 alpha 仓库公开发布，也不代表当前产品计划。

## 状态与风险

Moonstone 仍处于 alpha 阶段。当前主要依赖本地构建、手动回归和测试集群验证；自动化测试、公开 Release、代码签名、自动更新通道和完整兼容矩阵仍在补齐中。

如果这个项目对你有帮助，欢迎通过 issue 反馈真实版本、认证方式、TLS 形态和问题现象。

## License

MIT
