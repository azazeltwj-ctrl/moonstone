# Moonstone 开源前检查清单

> 目标：把当前本地产品工程整理成外部用户能理解、能构建、敢试用的 alpha 开源项目。

## 已完成

- [x] 产品主线收敛为本地优先的 Elasticsearch 桌面运维台。
- [x] AI Agent 和商业化方案已移出主线，历史材料仅保留在本地归档，不进入首轮公开提交。
- [x] 增加根 README、MIT License、安全说明和贡献指南。
- [x] 明确当前不做 AI、不做多用户平台、不承诺替代完整可观测体系。
- [x] 忽略本地日志、临时文件、备份、打包产物和个人 npm 镜像配置。
- [x] 将含历史测试集群信息的本地诊断脚本、探索性设计稿、视觉测试脚手架、历史战略归档和未发布截图素材排除出首轮公开提交。

## 发布前必须补齐

- [ ] 初始化干净 Git 仓库并做首次可审查提交。
- [ ] 确认最终 GitHub owner/repo，替换 `electron-builder.yml` 和 `src/main/updater.js` 中的占位地址。
- [ ] 增加最小自动化测试：
  - [ ] ES URL、认证头、TLS 选项和错误映射。
  - [ ] 连接配置加密和脱敏视图。
  - [ ] collector 指标差分与计数器回退。
  - [ ] 告警 pending/firing/resolved 状态机。
  - [ ] 危险操作参数和确认逻辑。
- [ ] 增加 GitHub Actions：安装、构建、测试和依赖审计。
- [ ] 提供 mock ES 或 demo 模式，不连接真实集群也能浏览主要页面。
- [ ] 补真实产品截图，替换官网中的手绘演示或明确标注为概念演示。
- [ ] 完成 Windows 代码签名，或在 Release 中明确未签名风险。
- [ ] 校验 NSIS 安装包、zip 包和自动更新链路。

## 兼容性验证

- [ ] Elasticsearch 7.17。
- [ ] Elasticsearch 8.x：HTTP、HTTPS、Basic Auth、API Key。
- [ ] Elasticsearch 9.x。
- [ ] 自签 CA 和忽略证书校验。
- [ ] 单节点与三节点测试集群。
- [ ] yellow/red、未分配分片、节点离线、长任务和磁盘高水位场景。
- [ ] OpenSearch 明确标记为 unsupported 或单独做 experimental。

## 工程整理

- [ ] 拆分超大 Vue 视图，抽取表格、详情抽屉、表单和 composable。
- [ ] 按领域拆分 IPC 注册：连接、集群、指标、告警、探针、设置、外发通知。
- [ ] 梳理本地 SQLite schema migration，覆盖老版本升级。
- [ ] 为所有破坏性 ES 操作补影响说明和操作历史。
- [ ] 增加运行时故障排查文档：数据目录、日志、数据库、重置连接、采集失败。
- [ ] 审阅官网文案，只保留已经实现并验证过的承诺。
