# 插件工作台兼容约定

## 目标与实施顺序

1. **固定兼容边界。** 沿用 v1 签名包及既有课表、存储、选择操作接口。新增界面能力使用可选声明。原包可直接安装，未知能力在安装时给出诊断，更新沿用仍有效的授权。提供离线验包命令。
2. **开放独立页面。** 插件可以注册侧栏入口，在自己的隔离页面绘制 HTML、CSS 和交互。仅在打开时加载页面。复习卡片示例覆盖制卡、翻面、自测和跨重启保存。写入学习计划通过独立授权与宿主确认。
3. **开放主题、动效与布局。** 由宿主解释命名样式和动效参数，用户可选择插件提供的工作台。布局可组合课表、计划和已授权的插件页。提供随时可达的恢复入口，遵循系统减少动态效果设置。
4. **验证并交付。** 用固定的旧版签名包和新示例验证安装、更新、撤权、切库及恢复默认布局，实际操作开发版和安装版。分步在当前分支提交，再从最终提交构建、验签、备份和安装 macOS Release。

## 验收标准

- 使用旧工具生成的签名和插件代码可直接通过新版宿主校验，保留原有行为。
- 插件页面仅获得声明且已授予的能力。页面被遮挡或隐藏时取消待确认的计划写入。切库、撤权、停用或换包会使旧页面失效。
- 授权、界面贡献和用户选用的外观、布局可分别管理。移除当前使用的插件后，主窗口可继续导航及管理插件。
- 同时显示的课表与计划可以独立操作。设置和恢复入口始终由宿主提供。
- 第三方作者能仅凭 SDK、示例和公开打包工具复现开发流程。

## 可独立安装的示例

[复习卡片](../../desktop/plugin-sdk/examples/flashcards/)提供页面 `cards`。启用后在插件设置授予页面权限，即可从导航打开。给它私有存储权限可以保存制卡和自测进度；创建计划是单独的授权，点击卡片页的按钮后还需在宿主窗口确认。

[学习工作台](../../desktop/plugin-sdk/examples/study-workbench/)提供顶部导航、主题、动效和三栏布局。启用后在插件设置里授权所需项目，再点「使用工作台布局」「使用主题」或「使用动效」。三项可以分别选用。布局中前两栏是真实的课表与计划，第三栏引用 `page:example-flashcards/cards`。只装布局包时，第三栏显示缺少页面的提示；安装并授权卡片插件后，原位置即可显示卡片。布局包无须获得卡片数据或创建计划的权限。

设置按资料库保存，绑定到插件 ID 和发布密钥。取消某项选用可以只恢复该项；通过「视图 → 恢复默认工作台」可以一并恢复宿主的外观、动效和布局。

[插件设置快捷入口](../../desktop/plugin-sdk/examples/plugin-settings-shortcut/)只声明 `ui.navigation`。启用并授予「添加快捷导航入口」后，「计划／提醒／AI 助手」旁会出现第四项「插件设置」。点击后进入当前资料库的插件列表。点开插件可在「详情」查看签名、回滚或卸载，在「设置」调整独立选项与授权。快捷入口的图标可选拼图、齿轮或滑块，选择按资料库、插件 ID 和发布密钥保存。撤权、停用或卸载最后一个提供该入口的插件后，这一行恢复三项。

## 作者接口

插件包继续使用 `formatVersion: 1`。清单的 `apiVersion` 决定可用接口，`version` 是作者发布的插件版本。只使用课表、私有存储、选择操作等 v1 接口的插件可以继续发布 v1 清单，已有 v1 签名包无需重签。使用以下界面能力时指定 `apiVersion: 2`。

| 清单声明 | 对应权限 | 可用内容 |
| --- | --- | --- |
| `pages` | `ui.pages` | 1 至 12 个包内唯一的页面 ID 和标题。宿主提供导航入口与隔离页面。 |
| `theme` | `ui.theme` | `light` 与 `dark` 各含 `background`、`surface`、`text` 和 `accent`，颜色采用 `#RRGGBB`。可选 `radius` 为 0 至 24 的整数，单位 px。 |
| `motion` | `ui.motion` | `duration` 为 0 至 1200 的整数，单位 ms；`easing` 可取 `linear`、`ease-in`、`ease-out`、`ease-in-out`。宿主动效遵循系统减少动态效果设置。 |
| `layout` | `ui.layout` | `navigation` 取 `left` 或 `top`。从 `primary` 开始依次指定最多三个不同的面板，可选 `timetable`、`plans` 和至多一个插件页面。 |
| `navigation` | `ui.navigation` | 声明 `{ "target": "plugin-settings" }`，由宿主展示固定的插件管理入口。多个插件贡献同一目标时共用一个按钮。 |

本包页面用 `page:<页面ID>` 引用，跨包页面用 `page:<插件ID>/<页面ID>` 引用。页面 ID 是其他作者可以依赖的公开标识，改显示标题时可以保留它。宿主对页面所属插件独立检查启用状态、包版本和授权。

可以从页面标题旁的键盘按钮进入插件内容，在插件内按 F6 返回主窗口。页面被宿主弹窗遮住时，宿主会收回计划创建确认；已触发的插件私有存储写入可以在授权仍然有效时完成。

在脚本中通过 `globalThis.teachshellPlugin.renderPage(context)` 提供页面实现。每次打开都会创建新文档，作者可以在 `context.root` 内使用 DOM、CSS 和事件处理器。将要保留的业务数据写入已授权的 `context.storage`。页面的 `context.signal` 表示其生命周期。异步操作结束时应确认页面仍然有效。

页面可直接在 CSS 中引用 `--teachshell-background`、`--teachshell-surface`、`--teachshell-text` 和 `--teachshell-accent` 来跟随当前宿主配色。文档根元素还会提供 `color-scheme`，并通过 `data-reduced-motion="true"` 标记用户要求减少动态效果。页面可以据此调整自身的动画。

声明了页面并获 `plans.create` 授权后，可以在用户的点击事件中调用 `await context.plans.create({ title, content, startsAt })`。标题必填，最多 500 字符；正文可选，最多 4000 字符；可选时间采用含时区的 ISO 8601 格式。宿主显示确认对话框，成功返回 `true`，用户取消返回 `false`，权限失效等错误会拒绝请求。完整类型见 [external.ts](../../desktop/plugin-sdk/external.ts)。

## 从源码打包并离线核验

在 `desktop/` 目录执行下列命令。第一次先按[签名密钥说明](plugin-sdk.md#签名)创建自己的 Ed25519 密钥，设置 `PLUGIN_KEY_DIR` 指向该密钥目录。各示例可以由不同的作者分别签名。

```sh
(
set -e
for plugin in flashcards study-workbench plugin-settings-shortcut; do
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

`verify` 使用与安装相同的校验逻辑检查包格式、声明和签名，输出包摘要、API 版本、权限与发布密钥指纹。可以与作者通过独立渠道提供的指纹核对。验证成功后，在「设置 → 插件」选择文件，查看声明、安装并启用。更新同一插件时保留 ID 和签名密钥，提高插件版本号，再为新增能力单独授权。
