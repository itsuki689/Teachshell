# Teachshell Plugin SDK

独立的 TypeScript 插件接口、声明校验与示例，采用 [MIT License](LICENSE)。本目录无需导入主程序源码或安装运行时依赖；可连同许可证复制到插件项目中。当前以源码提供，未发布 npm 包。

Standalone TypeScript contracts, manifest validation and examples under the [MIT License](LICENSE). This directory has no dependency on the host application's source or runtime packages. Copy it with its license into your plugin project; an npm package is not published yet.

| 入口 / Entry   | 用途 / Purpose                                                          |
| -------------- | ----------------------------------------------------------------------- |
| `external.ts`  | 第三方沙箱插件的类型接口 / Types for third-party sandbox scripts        |
| `contracts.ts` | API 版本、权限、声明与 JSON 类型 / Versioned contracts                  |
| `index.ts`     | 声明校验及随包插件定义 / Manifest validation and bundled-plugin helpers |
| `examples/`    | MIT 许可示例 / MIT-licensed examples                                    |

学校示例只需网站和课表权限即可导入。另授予 `storage` 后才记录激活次数。实现解析器时可用 `ExternalTimetableData` 和 `ExternalTimetableCourse` 检查学期、课程、周次及节次字段。

[所选条目清单](examples/selection-summary/) 演示 SDK 1.1 的 `manifest.actions` 与 `runAction(input)`。启用插件并按需授予资料或计划选择读取权限后，在相应列表右键选择「插件操作…」即可生成清单。两个操作可以独立使用。

Selection actions are declared in the signed manifest. The host calls `runAction` with an `ExternalActionInput` containing only the selected items’ metadata, then displays the returned plain text. See the [example manifest](examples/selection-summary/manifest.json) and [script](examples/selection-summary/plugin.js).

API v2 增加独立交互页面、可选主题、动效、工作台布局及确认后创建计划。旧 v1 包的签名仍按原声明验证。参考[复习卡片](examples/flashcards/)、[学习工作台](examples/study-workbench/)及[兼容与打包指南](../../docs/electron/plugin-workbench.md)。

API v2 adds interactive pages and opt-in themes, motion and layouts. A page can request permission to create a study plan with user confirmation. Keep `apiVersion: 1` for v1 features; use `apiVersion: 2` for workbench contributions. The application supports both versions. Run `node --experimental-strip-types scripts/package-plugin.mjs verify --input YOUR.teachshell-plugin` from the desktop directory to verify a signed package offline.

SDK 2.1 的[插件设置快捷入口](examples/plugin-settings-shortcut/)用 `navigation: { target: 'plugin-settings' }` 和独立权限 `ui.navigation` 为快捷导航添加宿主插件管理入口。The host renders the shortcut when an enabled plugin has the navigation grant. Plugin management stays in the host settings tab.

第三方插件通过 `globalThis.teachshellPlugin` 暴露实现，应用不加载插件的 Node/npm 依赖。SDK 的 MIT 许可不改变主程序的 MPL-2.0，也不决定独立插件作者对其作品选择的许可证。插件宿主、沙箱和管理界面仍属于主程序。

Third-party scripts expose `globalThis.teachshellPlugin`; the host does not load their Node/npm dependencies. The SDK's MIT license does not change the application's MPL-2.0 license or prescribe a license for independently authored plugins. The plugin host, sandbox and management UI remain part of the application.

包格式、签名、权限和安装流程见[插件开发指南](../../docs/electron/plugin-sdk.md)。
