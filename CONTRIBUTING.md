# Contributing

感谢关注 Moonstone。当前项目仍在 alpha 阶段，贡献可以先从问题反馈、文档纠正、兼容性验证和小范围缺陷修复开始。

## 反馈 Issue

提交问题时请包含：

- Moonstone 版本。
- Windows 版本。
- Elasticsearch 版本。
- 认证方式：无认证、Basic Auth 或 API Key。
- TLS 形态：HTTP、可信 HTTPS、自签 CA 或忽略证书校验。
- 复现步骤和期望结果。
- 脱敏后的日志或截图。

不要提交密码、API Key、证书、真实集群地址或业务数据。

## 开发约定

- 业务视图使用 Vue 3 和 Pinia。
- `src/easyui` 中的 React 组件只作为交互组件岛，不把业务主视图迁移到 React。
- Electron 主进程负责 ES 请求、SQLite、系统能力和 IPC 白名单。
- preload 只暴露受控 API，不放开通用 Node 能力。
- 新增 ES 操作时同时考虑错误提示、取消/超时、权限风险和界面确认。
- 新增指标时说明数据来源、采样口径、差分方式和告警含义。

## Pull Request

建议保持 PR 小而聚焦：

1. 一个 PR 只解决一个问题。
2. 说明手动验证步骤。
3. 不要夹带大规模格式化或无关重构。
4. 不要提交本地日志、打包产物、备份或临时脚本。
5. 涉及危险操作时，在 PR 描述中明确影响面。

自动化测试体系补齐前，至少运行：

```powershell
npm run build
```

## 文档

当前产品文档放在 `docs/`。已经放弃或暂缓的方向放入 `docs/archive/`，避免把历史探索误读成当前承诺。
