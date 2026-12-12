<div align="center">
  <img src="desktop/build-assets/icon.png" width="96" height="96" alt="Teachshell 图标 / app icon">
  <h1>Teachshell</h1>
  <p><strong>课件、课表和 DDL，都有位置。</strong></p>
  <p>A local workspace for course materials, timetables and deadlines.</p>
  <p>
    <a href="https://github.com/itsuki689/Teachshell/releases/latest"><strong>下载 / Download</strong></a> ·
    <a href="#english">English</a> ·
    <a href="docs/usage.md">使用指南</a> ·
    <a href="docs/usage.md#插件操作">插件管理</a> ·
    <a href="desktop/plugin-sdk/">Plugin SDK</a>
  </p>
</div>

Teachshell 是一款本地课程资料与学习计划管理应用。按课程整理文件，把课表、作业截止时间和课外活动放进同一个日历；离线管理无需注册 Teachshell 账户。

![Teachshell 周计划：课程、学习安排与课外活动同屏展示](docs/images/week.png)

*真实应用截图，使用虚构课程与模拟资料。/ Actual application screenshots with fictional demo data.*

## 下载 / Download

当前公开版本 **[v0.3.24](https://github.com/itsuki689/Teachshell/releases/tag/v0.3.24)** · [最新 Release / Latest release](https://github.com/itsuki689/Teachshell/releases/latest) · [更新说明 / Release notes](desktop/release-notes/0.3.24.md)

| 平台 / Platform | 下载 / Download | 使用方式 / Usage |
| --- | --- | --- |
| macOS · Apple Silicon | [DMG](https://github.com/itsuki689/Teachshell/releases/download/v0.3.24/Teachshell-0.3.24-mac-arm64.dmg) · [ZIP](https://github.com/itsuki689/Teachshell/releases/download/v0.3.24/Teachshell-0.3.24-mac-arm64.zip) | M 系列 Mac，拖入 Applications / Drag the app into Applications |
| Windows · x64 | [安装版 / Installer](https://github.com/itsuki689/Teachshell/releases/download/v0.3.24/Teachshell-0.3.24-win-x64.exe) | 安装后运行 / Install and run |
| Windows · x64 | **[便携版 / Portable](https://github.com/itsuki689/Teachshell/releases/download/v0.3.24/Teachshell-0.3.24-win-x64-portable.exe)** | 无需安装，双击运行 / Run without installation |
| Linux | [从源码构建 / Build from source](desktop/README.md#构建) | 当前 Release 未提供 Linux 分发包 / No Linux binary in this release |

便携版的设置和默认资料库保存在 EXE 旁的 `TeachshellData`，移动时请一起携带。[迁移与更新说明](desktop/README.md#windows-便携版)。Portable settings and the default library live in `TeachshellData` beside the EXE; move them together.

macOS 当前使用 ad-hoc 签名、未公证；Windows 暂无发布者签名。macOS builds are ad-hoc signed, not notarized; Windows builds are unsigned. [SHA-256 校验 / Checksums](https://github.com/itsuki689/Teachshell/releases/download/v0.3.24/SHA256SUMS.txt)

## 为一个学期，整理好每一天

当前源码 **[0.5.0](desktop/release-notes/0.5.0.md)** 支持[跨资料库搜索](docs/usage.md#跨资料库搜索)，修复了作业归档、提醒和备份恢复问题。0.4.0 引入了[独立学期资料库](docs/usage.md#资料库与学期)、[作业中心](docs/usage.md#作业中心)、[今日概览](docs/usage.md#今日概览)和[多库备份](docs/usage.md#多库备份与恢复)。可指定当前学期，切换到其他资料库后继续接收该学期的截止提醒。上方 0.3.24 下载包不含这些更新。

- **按课程找资料**：嵌套文件夹、标签、收藏和搜索；文件可以复制入库，也可以引用原位置，支持批量管理与 ZIP 导出。
- **课表与 DDL 一起看**：月、周、日与列表视图，分别安排执行时间和截止时间；支持重复计划、单次调课、完成状态与撤销。
- **资料留在本机**：文件与 JSON 索引组成资料库，支持备份、恢复和迁移，离线即可使用核心功能。
- **少一次重复整理**：导入南京大学本科课表，或使用通用 JSON 导入其他学校的课表，预览确认后再写入。
- **按需接入 AI**：可配置 OpenAI 兼容服务与 MCP；模型服务由你选择，使用在线服务时会向所选服务发送相关内容。
- 在「设置 → 插件」安装**本地签名课表插件**，按学校分别授权网站访问、课表读取和导入。

### 课程资料，一目了然

![课程资料列表，展示嵌套讲义文件夹、练习与复习笔记](docs/images/library.png)

<details>
<summary><strong>查看深色月历 / Dark calendar preview</strong></summary>

![Teachshell 深色月历，展示学习计划与活动](docs/images/month-dark.png)

</details>

## 插件与工作台

公开版 **v0.3.24** 已支持本地签名插件。要试用新版插件目录、快捷入口、右键操作和工作台，请[从当前源码运行](desktop/README.md#开发)。

从「设置 → 插件」按名称、标识或发布者搜索。点开插件，在「详情」核对来源和版本，在「设置」选择允许的操作。安装[插件设置快捷入口](docs/usage.md#添加插件设置快捷入口)后，可以从「计划」「提醒」「AI 助手」旁直接打开目录。

![Teachshell 插件目录，侧栏显示四个快捷入口，列表按已安装和内置分组](docs/images/plugin-catalog.png)

| 想做什么 | 可以试用 |
| --- | --- |
| 右键整理多份讲义或多条计划，复制为纯文本清单 | [所选条目清单](docs/electron/plugin-sdk.md#为所选资料和计划添加操作) |
| 制作问答卡片，把下一次复习加入计划 | [复习卡片](desktop/plugin-sdk/examples/flashcards/) |
| 并排查看课表、计划和卡片，单独选用主题或动效 | [学习工作台](docs/electron/plugin-workbench.md#可独立安装的示例) |

[安装与授权](docs/usage.md#插件操作) · [示例打包与验签](docs/electron/plugin-workbench.md#从源码打包并离线核验) · [跨平台验证记录](docs/electron/validation.md)

## English

Teachshell brings course files, timetables, assignments and personal plans into one desktop workspace. Organize materials with nested folders and tags, plan your week alongside deadlines, and keep your library on your own disk. Core features work offline without a Teachshell account.

Switch between month, week, day and list views. Back up your library or import an NJU undergraduate timetable or a compatible JSON timetable. Optional AI and MCP integrations connect to services you configure. The v0.3.24 release supports signed local plugins for school timetables. [Run the current source](desktop/README.md#开发) to try the searchable plugin catalog, sidebar shortcut, selection actions, interactive pages, themes, motion and workspace layouts.

Download macOS Apple Silicon or Windows x64 builds above. Windows also has a portable edition. Linux can be built from source. The [plugin SDK](desktop/plugin-sdk/) includes English API documentation and examples.

## 开发与贡献 / Development

主实现位于 `desktop/`，使用 Electron、Vue 3 和 TypeScript。准备 Node.js 24 和 npm，macOS 还需要 Apple Silicon 与 Command Line Tools。

```sh
cd desktop
npm ci
node node_modules/electron/install.js
npm run dev
```

[源码导览](desktop/README.md#源码导览) · [开发、测试与构建](desktop/README.md) · [使用指南](docs/usage.md) · [AI 助手](docs/AI.md) · [MCP 接入](docs/MCP.md) · [插件开发](docs/electron/plugin-sdk.md) · [Issues](https://github.com/itsuki689/Teachshell/issues)

界面与交互参考[课屿 Teachshelf](https://github.com/itsuki689/Teachshelf-mac)。Teachshell 独立维护，原版 Swift 项目不纳入本仓库；可选兼容性验证读取外部只读参考项目。开发过程与原生版历史说明见[文档目录](docs/README.md)和[旧首页归档](docs/archive/homepage-before-2026-12.md)。

## 开源许可证 / License

**主程序采用 MPL-2.0，独立插件 SDK 采用 MIT，第三方资源保留原有许可证。**

The application is licensed under **MPL-2.0**, the standalone plugin SDK under **MIT**, and third-party resources retain their original licenses.

[主程序 / MPL-2.0](LICENSE) · [Plugin SDK / MIT](desktop/plugin-sdk/LICENSE) · [许可范围 / Licensing scope](LICENSING.md) · [第三方声明 / Third-party notices](THIRD_PARTY_NOTICES.md)
