# 插件工作台与示例

[安装与管理](../usage.md#插件操作) · [SDK 与签名](plugin-sdk.md) · [验证记录](validation.md)

本页适用于 v0.5.0 和[当前源码构建](../../desktop/README.md#开发)。工作台使用 API v2。旧版 v0.3.24 的宿主只识别早期 v1 声明，无法安装这些界面示例。

## 核验快捷入口示例

仓库提供可直接安装的[插件设置快捷入口 1.0.0](../../desktop/plugin-sdk/examples/plugin-settings-shortcut/plugin-settings-shortcut-1.0.0.teachshell-plugin)。它只申请 `ui.navigation`，不需要网站、计划或私有存储权限。用「设置 → 插件 → 安装或更新插件…」打开原文件，在确认对话框中核对以下信息。

| 项目 | 仓库示例的值 |
| --- | --- |
| 插件 ID | `plugin-settings-shortcut` |
| 发布者 | Teachshell 本地开发 |
| 公钥指纹 | `SHA256:b9b475d425a83771dc4913246452be515d2b1404e8d78c9e6e0dba3e5f1e460a` |

也可以在 `desktop/` 下用 Node.js 24 离线核验。命令只校验包内容和签名，不运行插件代码。

```sh
node --experimental-strip-types scripts/package-plugin.mjs verify --input plugin-sdk/examples/plugin-settings-shortcut/plugin-settings-shortcut-1.0.0.teachshell-plugin
```

安装后按[快捷入口设置步骤](../usage.md#添加插件设置快捷入口)启用并选择图标。如果准备自己签名，请使用新的插件 ID 或单独的测试资料库。同一资料库会保留插件 ID 与公钥的绑定，卸载后仍会校验原公钥。

## 可独立安装的示例

复习卡片和学习工作台以源码提供，先按[打包命令](#从源码打包并离线核验)生成两个包。可以分别安装，也可以把它们组合起来。

[复习卡片](../../desktop/plugin-sdk/examples/flashcards/)提供页面 `cards`。启用后在插件设置授予页面权限，即可从导航打开。给它私有存储权限可以保存制卡和自测进度；创建计划是单独的授权，点击卡片页的按钮后还需在宿主窗口确认。

[学习工作台](../../desktop/plugin-sdk/examples/study-workbench/)提供顶部导航、主题、动效和三栏布局。启用后在插件设置里授权所需项目，再点「使用工作台布局」「使用主题」或「使用动效」。三项可以分别选用。布局中前两栏是真实的课表与计划，第三栏引用 `page:example-flashcards/cards`。只装布局包时，第三栏显示缺少页面的提示；安装并授权卡片插件后，原位置即可显示卡片。布局包无须获得卡片数据或创建计划的权限。

主题、动效和布局按资料库分别保存。点击「取消使用工作台布局」只恢复布局。「视图 → 恢复默认工作台」会清除三项选择，同时保留已安装插件、授权和快捷入口图标。撤销某一项权限后，若要再次使用这项功能，请重新授权并再次选用。

## 作者接口

插件包继续使用 `formatVersion: 1`。清单的 `apiVersion` 决定可用接口，`version` 是作者发布的插件版本。只使用课表、私有存储、选择操作等 v1 接口的插件可以继续发布 v1 清单，已有 v1 签名包无需重签。使用以下界面能力时指定 `apiVersion: 2`。

| 清单声明 | 对应权限 | 可用内容 |
| --- | --- | --- |
| `pages` | `ui.pages` | 1 至 12 个包内唯一的页面 ID 和标题。宿主提供导航入口与隔离页面。 |
| `theme` | `ui.theme` | `light` 与 `dark` 各含 `background`、`surface`、`text` 和 `accent`，颜色采用 `#RRGGBB`。可选 `radius` 为 0 至 24 的整数，单位 px。 |
| `motion` | `ui.motion` | `duration` 为 0 至 1200 的整数，单位 ms；`easing` 可取 `linear`、`ease-in`、`ease-out`、`ease-in-out`。宿主动效遵循系统减少动态效果设置。 |
| `layout` | `ui.layout` | `navigation` 取 `left` 或 `top`。从 `primary` 开始依次指定最多三个不同的面板，可选 `timetable`、`plans` 和至多一个插件页面。 |
| `navigation` | `ui.navigation` | 声明 `{ "target": "plugin-settings" }`，由宿主展示固定的插件管理入口。多个插件贡献同一目标时共用一个按钮。 |

清单字段与对应的 `ui.*` 权限必须成对声明。`plans.create` 还要求声明 `ui.pages`。工作台按清单组合面板，插件自己的 HTML 和 CSS 只在隔离页面内生效。

本包页面用 `page:<页面ID>` 引用，跨包页面用 `page:<插件ID>/<页面ID>` 引用。页面 ID 是其他作者可以依赖的公开标识，改显示标题时可以保留它。宿主对页面所属插件独立检查启用状态、包版本和授权。

可以从页面标题旁的键盘按钮进入插件内容，在插件内按 F6 返回主窗口。页面被宿主弹窗遮住时，宿主会收回计划创建确认；已触发的插件私有存储写入可以在授权仍然有效时完成。

在脚本中通过 `globalThis.teachshellPlugin.renderPage(context)` 提供页面实现。每次打开都会创建新文档，作者可以在 `context.root` 内使用 DOM、CSS 和事件处理器。将要保留的业务数据写入已授权的 `context.storage`。页面的 `context.signal` 表示其生命周期。异步操作结束时应确认页面仍然有效。

页面可直接在 CSS 中引用 `--teachshell-background`、`--teachshell-surface`、`--teachshell-text` 和 `--teachshell-accent` 来跟随当前宿主配色。文档根元素还会提供 `color-scheme`，并通过 `data-reduced-motion="true"` 标记用户要求减少动态效果。页面可以据此调整自身的动画。

声明了页面并获 `plans.create` 授权后，可以在用户的点击事件中调用 `await context.plans.create({ title, content, startsAt })`。标题必填，最多 500 字符；正文可选，最多 4000 字符；可选时间采用含时区的 ISO 8601 格式。宿主显示确认对话框，成功返回 `true`，用户取消返回 `false`，权限失效等错误会拒绝请求。完整类型见 [external.ts](../../desktop/plugin-sdk/external.ts)。

## 从源码打包并离线核验

在 `desktop/` 下使用 POSIX shell。首次使用时按[签名说明](plugin-sdk.md#签名)生成 Ed25519 密钥，保持 `PLUGIN_KEY_DIR` 指向密钥目录。以下命令会生成并校验两个包。脚本拒绝覆盖已有文件，再次打包时请更换输出文件名。

```sh
(
set -e
for plugin in flashcards study-workbench; do
  node --experimental-strip-types scripts/package-plugin.mjs pack \
    --manifest "plugin-sdk/examples/$plugin/manifest.json" \
    --code "plugin-sdk/examples/$plugin/plugin.js" \
    --private-key "$PLUGIN_KEY_DIR/example-private.pem" --publisher '示例发布者' \
    --output "$plugin.teachshell-plugin"
  node --experimental-strip-types scripts/package-plugin.mjs verify \
    --input "$plugin.teachshell-plugin"
done
)
```

要自行构建快捷入口，可在循环列表中加上 `plugin-settings-shortcut`，并留意上文的公钥绑定规则。

`verify` 使用与安装相同的校验逻辑检查包格式、声明和签名，输出包摘要、API 版本、权限与发布密钥指纹。可以与作者通过独立渠道提供的指纹核对。验证成功后，在「设置 → 插件」选择文件，查看声明、安装并启用。更新同一插件时保留 ID 和签名密钥，提高插件版本号，再为新增能力单独授权。
