# Teachshell Plugin SDK

独立的 TypeScript 插件接口、声明校验与示例，采用 [MIT License](LICENSE)。本目录无需导入主程序源码或安装运行时依赖；可连同许可证复制到插件项目中。当前以源码提供，未发布 npm 包。

Standalone TypeScript contracts, manifest validation and examples under the [MIT License](LICENSE). This directory has no dependency on the host application's source or runtime packages. Copy it with its license into your plugin project; an npm package is not published yet.

| 入口 / Entry   | 用途 / Purpose                                                          |
| -------------- | ----------------------------------------------------------------------- |
| `external.ts`  | 第三方沙箱插件的类型接口 / Types for third-party sandbox scripts        |
| `contracts.ts` | API 版本、权限、声明与 JSON 类型 / Versioned contracts                  |
| `index.ts`     | 声明校验及随包插件定义 / Manifest validation and bundled-plugin helpers |
| `examples/`    | MIT 许可示例 / MIT-licensed examples                                    |

## 选择示例 / Examples

SDK 2.1.0 支持 API v1 与 v2。包格式保持 `formatVersion: 1`。v0.3.24 支持早期 v1 学校适配器。选择操作和 v2 示例可使用 [Teachshell v0.5.0](https://github.com/itsuki689/Teachshell/releases/tag/v0.5.0) 或[从源码启动应用](../README.md#开发)。

SDK 2.1.0 accepts v1 and v2 manifests. The package format stays at version 1. Use Teachshell v0.5.0 or a build from this branch for selection actions and v2 examples. The v0.3.24 release supports the earlier v1 school adapter contract.

| 示例 / Example                                                                    | API | 接口 / Interface                     | 用途 / Behavior                                                                                                                 |
| --------------------------------------------------------------------------------- | --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| [示例学校课表 / School timetable](examples/external-school/)                      | v1  | `parseTimetable`                     | 解析已授权的网页快照，私有存储可选。<br>Parse a page snapshot with optional private storage.                                    |
| [所选条目清单 / Selection summary](examples/selection-summary/)                   | v1  | `actions`, `runAction`               | 将所选资料或计划的基本信息转成纯文本。<br>Turn selected file or plan metadata into plain text.                                  |
| [复习卡片 / Flashcards](examples/flashcards/)                                     | v2  | `renderPage`, `ui.pages`             | 保存卡片和确认后创建计划需分别授权。<br>Saving cards and creating plans require separate grants.                                |
| [学习工作台 / Study workbench](examples/study-workbench/)                         | v2  | `ui.theme`, `ui.motion`, `ui.layout` | 独立选用主题、动效和布局。第三栏可引用卡片页面。<br>Choose each contribution separately and show flashcards in the third panel. |
| [插件设置快捷入口 / Plugin settings shortcut](examples/plugin-settings-shortcut/) | v2  | `ui.navigation`                      | 宿主显示插件管理入口，按资料库记住图标。<br>The host shows a settings shortcut and stores its icon per library.                 |

课表数据类型见 [`ExternalTimetableData` 和 `ExternalTimetableCourse`](external.ts)。选择操作按资料和计划分别授权，具体字段见[操作接口](../../docs/electron/plugin-sdk.md#为所选资料和计划添加操作)。

See [`external.ts`](external.ts) for timetable types and the selection metadata passed to `runAction`. The host checks the file and plan permissions independently.

## 离线验签 / Verify a signed example

在 `desktop/` 目录下运行以下命令即可核验[已签名的快捷入口](examples/plugin-settings-shortcut/plugin-settings-shortcut-1.0.0.teachshell-plugin)。其他示例提供源码，需先[自行打包](../../docs/electron/plugin-workbench.md#从源码打包并离线核验)。

Run this command from `desktop/` with Node.js 24. It verifies the bundled sample without executing the plugin.

```sh
node --experimental-strip-types scripts/package-plugin.mjs verify --input plugin-sdk/examples/plugin-settings-shortcut/plugin-settings-shortcut-1.0.0.teachshell-plugin
```

核对[发布者指纹](../../docs/electron/plugin-workbench.md#核验快捷入口示例)后，从「设置 → 插件」安装，在该插件的「设置」勾选「添加快捷导航入口」并启用。自己签名时请使用新的插件 ID 或单独的测试资料库。

Compare the fingerprint before installing. Choose **设置 → 插件 → 安装或更新插件…**, select the package, grant **添加快捷导航入口** in the plugin's **设置** tab and click **启用**. The library pins the signing key to the plugin ID even after uninstall. Use a new ID or a separate test library for your own key.

## 运行环境与许可 / Runtime and license

第三方插件通过 `globalThis.teachshellPlugin` 暴露实现，应用不加载插件的 Node/npm 依赖。SDK 的 MIT 许可不改变主程序的 MPL-2.0，也不决定独立插件作者对其作品选择的许可证。插件宿主、沙箱和管理界面仍属于主程序。

Third-party scripts expose `globalThis.teachshellPlugin`; the host does not load their Node/npm dependencies. The SDK's MIT license does not change the application's MPL-2.0 license or prescribe a license for independently authored plugins. The plugin host, sandbox and management UI remain part of the application.

包格式、签名、权限和安装流程见[插件开发指南](../../docs/electron/plugin-sdk.md)。
