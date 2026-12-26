# 技术文档目录

Teachshell 的桌面实现位于 [`desktop/`](../desktop/)，使用 Electron、Vue 3 和 TypeScript，支持 Apple Silicon Mac、Windows x64 和 Linux。[项目首页](../README.md)列出公开版下载，开发分支的功能和验证范围以源提交为准。

## 当前使用与开发

- [使用指南](usage.md) · [开发与构建](../desktop/README.md) · [源码导览](../desktop/README.md#源码导览) · [跨平台验证](electron/validation.md)
- [安装与管理插件](usage.md#插件操作) · [添加四格快捷入口](usage.md#添加插件设置快捷入口) · [工作台示例](electron/plugin-workbench.md)
- [独立 MIT 插件 SDK](../desktop/plugin-sdk/) · [包格式、签名和权限](electron/plugin-sdk.md) · [示例源码](../desktop/plugin-sdk/examples/)
- [许可证范围](../LICENSING.md) · [第三方声明](../THIRD_PARTY_NOTICES.md)
- [AI 助手](AI.md)、[MCP 接入](MCP.md)：正文为当前 Electron 指引，折叠部分是原生 Swift 历史说明。
- [文件监听诊断与回归](electron/filesystem-watch.md) · [上游增量与平台差异](electron/upstream-2026-11.md)
- [Swift 功能映射](electron/feature-map.md)、[JSON/文件兼容契约](electron/data-compatibility.md)：开头注明原生基线与现有实现，不把设计目标当成已验收功能。
- [课程与作业目录](electron/homework-migration.md)、[计划月/周/日](electron/schedule-workspace.md)、[界面与异步状态](electron/ui-sync-migration.md)、[原生交互与平台边界](electron/native-interactions-migration.md)。
- [教学网站与更多学校课表](electron/school-timetable-adapters.md)、[登录记忆](electron/login-session-migration.md)。Moodle 导入和网站巡检已移除，本地文件监听保留。
- [旧教学作业/DDL](electron/teaching-sync-migration.md)、[旧批量审核与版本](electron/teaching-batch-migration.md)、[旧网站巡检](electron/background-sync-migration.md)仅作历史记录。
- [课表解析器与授权](electron/nju-parser.md)。

## 历史报告与发布资料

- [0.5.0 更新说明](../desktop/release-notes/0.5.0.md) · [0.3.24 发布说明和便携版迁移](../desktop/release-notes/0.3.24.md) · [全部已收录的发布说明](../desktop/release-notes/) · [早期插件验证记录](electron/plugin-sdk-validation.md)
- 自 2026-12-07 起，原版 Swift 项目和 `example/` 已移出版本控制。常规测试使用仓库中的兼容性夹具，可选差分验证读取外部只读参考项目。
- Electron 阶段报告：[0.1.0](electron/validation-0.1.0.md)、[0.2.0](electron/validation-0.2.0.md)、[0.3.0](electron/validation-0.3.0.md)、[0.3.1](electron/validation-0.3.1.md)、[逐页布局](electron/page-layout-parity.md)、[周视图和外观](electron/appearance-week-parity.md)、[图标控件](electron/controls-parity.md)、[前后端审计](electron/detail-audit-0.3.6.md)。测试数和当时安装状态不改写为当前结果。
- Swift 历史：[验证归档](validation-history.md)、[网站早期方案](web-in-plan.md)、[网站实施记录](web-in-progress.md)。历史路径和步骤仅供研究，不能用来替换原生课屿或修改真实数据。
- 早期版本说明：[0.3.8](../desktop/release-notes/0.3.8.md)、[0.3.9](../desktop/release-notes/0.3.9.md)、[0.3.10](../desktop/release-notes/0.3.10.md)、[0.3.11](../desktop/release-notes/0.3.11.md)、[0.3.12](../desktop/release-notes/0.3.12.md)。保留历史发布记录；0.3.10 起停止 Intel Mac 分发，0.3.12 汇总输入响应及文件同步修复。

## 维护规则

测试结果注明日期、平台、命令和源提交；源码、打包程序、实际学校登录以及安装向导是不同验收范围。历史报告保留测试结果，当前状态集中在验证页，避免相互矛盾的“最新”计数。公开证据中的个人目录应脱敏，规则见[证据说明](electron/evidence/README.md)；本地代理工作约定不纳入版本控制。
