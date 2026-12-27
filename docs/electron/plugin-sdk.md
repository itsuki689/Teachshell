# 插件 SDK、签名包与授权生命周期

独立 SDK 位于 [`desktop/plugin-sdk/`](../../desktop/plugin-sdk/)，接口、声明校验与示例均采用 [MIT](../../desktop/plugin-sdk/LICENSE)，可独立复制使用；插件宿主与界面采用 MPL-2.0，第三方内容保留原许可。完整边界见[许可范围](../../LICENSING.md)。

应用支持安装、更新、回滚与卸载本地签名包。南京大学教学平台和本科课表作为内置插件运行。第三方插件可按授权适配学校课表、保存私有设置或处理所选资料与计划。API v2 还支持在独立 Chromium 沙箱内绘制交互页面，并通过声明提供主题、动效、工作台布局和插件设置快捷入口。

## 在应用中安装和使用

在「设置 → 插件」选择「安装或更新插件…」，打开本地 `.teachshell-plugin` 文件。应用先检查文件结构和签名，再用系统对话框显示插件 ID、版本变化、发布者、完整公钥指纹、声明权限和网站域名。签名证明包内容未被修改及签名密钥一致；发布者名称由包作者填写，不代表应用已经审核该组织或代码。安装前应与作者通过可信渠道提供的指纹核对。

新插件默认停用、无任何授权。在「已安装」列表点开插件，先在「详情」核对用途、发布者和签名指纹，再到该插件的「设置」勾选需要的操作和网站，点击「启用」。纯设置插件可在「详情」点击「启动插件」，网站插件在首次打开网站时也会启动。学校适配器安装后出现在「连接教学网站…」的网站类型列表。打开学校网页、进入课表、读取并核对预览，最后点击「导入本课表」。网站和权限未授权时不可使用相应能力。

更新沿用仍然有效的授权，不会自动授予新增权限或域名。插件更新后会重新创建运行会话，旧课表预览失效。有上一版本时可使用「回滚上一版本…」，确认后恢复其代码和声明；回滚不会回退插件私有数据。运行失败可重试或回滚。校验失败的已安装包显示「包校验失败，已隔离」，不会执行，详情页只允许卸载；其他有效插件继续工作。

卸载先撤销授权并关闭运行会话，然后移除代码和学校入口。已有课程、课表、资料和插件私有数据保留。插件 ID 的发布公钥绑定和已安装过的最高版本记录也保留；重新安装仍默认停用、无授权。

## 第三方包格式

`.teachshell-plugin` 是 UTF-8 JSON 文件，不是 ZIP。包最多 1 MiB，其中 `code` 的 UTF-8 文本最多 512 KiB。当前格式严格拒绝未知字段、重复 JSON 键、无效签名及不兼容的 API。包不能使用内置插件 ID 或旧网站别名。

```json
{
  "formatVersion": 1,
  "manifest": {
    "id": "example-campus",
    "name": "示例学校课表",
    "description": "读取示例学校的当前课表。",
    "version": "1.0.0",
    "apiVersion": 1,
    "permissions": [
      "storage",
      "website.open",
      "timetable.read",
      "timetable.import"
    ],
    "allowedHosts": ["portal.example.edu"]
  },
  "publisher": {
    "name": "示例发布者",
    "publicKey": "规范的 Ed25519 SPKI PEM 公钥"
  },
  "adapter": {
    "entryURL": "https://portal.example.edu/timetable",
    "kind": "timetable",
    "notice": "请登录学校网站并打开课表列表。"
  },
  "code": "globalThis.teachshellPlugin = { /* 实现 */ };",
  "signature": "Ed25519 签名的标准 Base64"
}
```

宿主接受 `apiVersion: 1` 和 `apiVersion: 2`。包格式、SDK 接口和插件自身版本分别由 `formatVersion`、`apiVersion` 和 `manifest.version` 标识。第三方版本必须是稳定的 `X.Y.Z`，不接受预发行或构建后缀。普通更新必须高于该 ID 已安装过的最高版本；卸载后可重新安装同公钥的最高版本或更新版本，不能借卸载降级。专用回滚仅能恢复直属上一已安装版本，成功后不再提供向前切换；之后的普通更新仍须高于历史最高版本。

没有 `adapter` 的包使用空的 `allowedHosts`，可申请私有存储，以及已声明操作或工作台功能对应的权限。课表包可同时声明选择操作。`adapter.kind` 为 `timetable` 时需要 `website.open`、`timetable.read` 和 `timetable.import`。`entryURL` 使用声明域名内的规范 HTTPS URL，省略用户名、密码和额外端口。逐个声明精确域名。

## 插件工作台与 API 兼容

当前源码使用 [SDK 2.1.0](../../desktop/plugin-sdk/package.json)，接受 API v1 和 v2 清单。旧签名包可按原声明验证，无需重签。旧版 v0.3.24 只识别早期的 v1 字段。即使 `apiVersion` 仍为 1，使用 `actions` 的新包也需要支持该字段的宿主。

增加独立页面、主题、动效、布局或快捷入口时，使用 `apiVersion: 2`，提高插件自身版本并用原密钥签名。安装程序与离线验包命令共用校验器。参见[工作台接口](plugin-workbench.md#作者接口)和[已签名快捷入口示例](plugin-workbench.md#核验快捷入口示例)。

## 为所选资料和计划添加操作

在 `manifest.actions` 中为每个操作指定包内唯一的 `id`、显示名称 `title` 和 `target`。每包最多 12 个操作。用户启用插件并授予相应权限后，可从资料列表或计划列表的右键菜单打开「插件操作…」，再选择要运行的操作。插件的「详情」页列出操作名称和所属菜单。

| 目标 | 所需权限 | `runAction` 收到的条目字段 |
| --- | --- | --- |
| `materials` | `materials.selection.read` | `title`、文件名 `originalName`、分类 `category`、字节数 `size` |
| `plans` | `plans.selection.read` | `title`、类型 `kind`、课程名 `courseName`（可为 `null`）、整项计划的 `status`（`active`、`completed`、`cancelled`、`archived`） |

插件实现 `runAction({ actionID, target, items })`，返回字符串或 `Promise<string>`。宿主只传递当前操作所选的 1 至 100 项，按传入顺序排列，JSON 上限为 256 KiB。非空结果的 UTF-8 上限为 16 KiB，由应用显示为可选中复制的纯文本。执行前后均核对授权、插件包和资料库版本。切换资料库、更新包或改变所选数据后，需要重新打开操作。

选择操作自 SDK 1.1 起可用。完整实现见[清单示例](../../desktop/plugin-sdk/examples/selection-summary/)。

## 编写课表解析器

`code` 是自包含的普通 JavaScript 脚本。请将依赖预先打包到该字符串，不使用运行时 `import`、Node 模块、网络加载或主应用内部代码。对外实现挂在 `globalThis.teachshellPlugin`：

```js
globalThis.teachshellPlugin = {
  async activate(context) {
    // 用户可单独启用计数。早期 v1 宿主会跳过这个可选功能。
    if (!context.permissions?.includes("storage")) return;
    const count = await context.storage.get("activationCount");
    await context.storage.set(
      "activationCount",
      typeof count === "number" ? count + 1 : 1,
    );
    context.onDispose(() => {
      // 释放本次会话创建的资源；此时不要继续写入存储。
    });
  },
  parseTimetable({ html, url }) {
    if (new URL(url).hostname !== "portal.example.edu")
      throw new Error("请打开示例学校课表");
    const page = new DOMParser().parseFromString(html, "text/html");
    // 示例页面使用 <pre id="schedule"> 展示兼容课表 JSON。
    // 实际学校通常需要从表格文本提取课程、周次和节次。
    const element = page.querySelector("#schedule");
    if (!element) throw new Error("当前页面没有课表，请先进入课表列表");
    return JSON.parse(element.textContent);
  },
  deactivate() {
    // 可选；停用、撤权、更新和退出时调用。
  },
};
```

纯类型入口为 [`desktop/plugin-sdk/external.ts`](../../desktop/plugin-sdk/external.ts)，导出 `ExternalPlugin`、`ExternalPluginContext`、`ExternalTimetablePage`、`ExternalTimetableData` 与 `JsonValue`；没有主进程依赖或运行时 `require`。JavaScript 作者可用 JSDoc `@type {import('相对路径/external.ts').ExternalPlugin}` 给实现对象补类型。TypeScript 作者使用 `import type`，构建后将对象赋给 `globalThis.teachshellPlugin`；例如用项目已安装的 esbuild：

```sh
npx esbuild plugin.ts --bundle --platform=browser --format=iife --outfile=plugin.js
```

最终交付的是该普通脚本的文本，应用不会加载 `node_modules`、执行 npm 安装脚本或按 ES 模块导入第三方包。可直接打包的完整示例位于 [`plugin-sdk/examples/external-school/`](../../desktop/plugin-sdk/examples/external-school/)。

`activate`、`deactivate` 可以返回 Promise。`parseTimetable` 也可异步，但必须返回兼容的课表 JSON 对象，不能返回 HTML、脚本或已写入资料库的结果。返回格式见 [`other-school-timetable.json`](../../desktop/tests/fixtures/other-school-timetable.json)，最小示例：

```json
{
  "name": "示例学校 2026 秋季",
  "courses": [
    {
      "name": "高等数学",
      "class_number": "MATH101",
      "teacher": "示例教师",
      "classroom": "教学楼101",
      "weeks": [1, 2, 3, 4],
      "week_time": 1,
      "start_time": 3,
      "time_count": 1,
      "info": "第3–4节"
    }
  ]
}
```

周次、星期和节次沿用现有[课表适配说明](school-timetable-adapters.md)中的转换规则，不因第三方包改变。宿主仍验证解析结果，且只有用户确认后才会经过原有导入事务写入资料库。

## 签名

签名算法是 Ed25519；公钥必须是 Node `key.export({ type: 'spki', format: 'pem' })` 产生的规范 PEM。指纹为 `SHA256:` 加公钥 SPKI DER 字节的 SHA-256 小写十六进制。更新必须使用相同私钥；应用不提供更换已绑定发布公钥的入口。

签名输入不含 `signature` 字段：对象键递归按字典顺序排序，数组保留原顺序，得到无额外空白的 JSON，再编码为 UTF-8。官方打包脚本调用 `canonicalPluginPayload()` 完成签名并重新验包，不执行插件代码。以下命令在 `desktop/` 中使用 Node 22.6 或更高版本运行。只在首次发布时创建私钥，后续发布复用该文件。私钥不放入插件包、Git 或分享目录。

```sh
PLUGIN_KEY_DIR="$HOME/.local/share/teachshell-plugin-keys"
mkdir -p "$PLUGIN_KEY_DIR"
node --experimental-strip-types scripts/package-plugin.mjs keygen \
  --private-key "$PLUGIN_KEY_DIR/example-private.pem" \
  --public-key "$PLUGIN_KEY_DIR/example-public.pem"

node --experimental-strip-types scripts/package-plugin.mjs pack \
  --manifest plugin-sdk/examples/external-school/manifest.json \
  --code plugin-sdk/examples/external-school/plugin.js \
  --adapter plugin-sdk/examples/external-school/adapter.json \
  --publisher '示例发布者' \
  --private-key "$PLUGIN_KEY_DIR/example-private.pem" \
  --output example-school-1.0.2.teachshell-plugin
```

脚本拒绝覆盖已有密钥或输出文件，并打印插件 ID、版本和可公开核对的指纹。发布更新时修改 manifest 版本、使用原私钥和新的输出文件名。纯设置插件省略 `--adapter`，并在 manifest 中只保留 `storage` 与空域名列表。签名只覆盖交付的包；修改代码、声明、版本或发布者字段后都须重新签名。

打包清单示例时，在 `desktop/` 下使用前一步生成的作者私钥运行以下命令。安装生成的文件后，可分别授权和试用两个菜单。

```sh
node --experimental-strip-types scripts/package-plugin.mjs pack \
  --manifest plugin-sdk/examples/selection-summary/manifest.json \
  --code plugin-sdk/examples/selection-summary/plugin.js \
  --private-key "$PLUGIN_KEY_DIR/example-private.pem" --publisher '示例发布者' \
  --output selection-summary.teachshell-plugin
```

## 第三方运行边界

课表解析、选择操作和后台生命周期运行在单独的隐藏 Chromium renderer 中：开启 sandbox 和 context isolation，关闭 Node，使用独立内存 session；主进程不 `eval`、`import` 或执行包里的代码。运行器使用响应头 `sandbox allow-scripts` 和 CSP、仅响应本地启动文档的专用协议、离线 session 及拒绝代理，限制网络请求、导航、弹窗、打印、下载、Web 权限和不受支持的 IPC。第三方代码执行前必须确认页面为不透明来源。可信的随包 preload 只代理受授权的私有存储和有限的生命周期/解析消息。运行超时、崩溃或持续占用运行器会进入失败状态并停止该实例。

运行器普通命令默认限时 5 秒。停用时，宿主立即撤销访问权并拒绝尚未完成的命令。主进程完成当轮同步窗口清理后，再向已激活的插件发送停用命令，从发送时起最多等待 750 毫秒。插件挂起会被终止，停用期间的进程错误会报告给宿主。

私有存储最多 8 个在途请求、每秒 64 次、每次激活累计 1024 次。进程心跳和工作集内存监视器会终止失去响应或超过 256 MiB 的实例；这是越限检测后终止，不是操作系统强制的硬内存上限，也不能替代 Chromium 自身的安全更新。

学校网页与插件运行器是两个隔离环境。第三方代码不会注入学校网页；宿主只在获准的网页中执行固定快照程序，移除脚本、样式、框架、输入框、文本框、事件处理及部分 URL/表单属性，再把当前 URL 和页面主体 HTML 传入 `parseTimetable`。快照和解析输出各受 2 MiB 限制，读取前后检查域名与会话。页面中可见的个人信息仍可能包含在快照里，授权读取仅应给予可信的学校适配器。插件不获得 Cookie、浏览器会话、原始 DOM 句柄或任意网页执行能力。

外部生命周期上下文提供 `signal`、`storage.get/set/delete` 和 `onDispose`；清理函数最多 32 个，逆序执行。存储调用有并发和频率配额，不适合用作高频日志或通信通道。插件自行维护私有数据的版本兼容；当前没有自动数据迁移、私有存储回滚或插件间依赖机制。

## 内置 SDK 和注册

[SDK 入口](../../desktop/plugin-sdk/index.ts)导出[清单类型与权限](../../desktop/plugin-sdk/contracts.ts)。[宿主共享模块](../../desktop/shared/plugins.ts)复用这些定义。`definePlugin()` 校验并冻结声明，要求稳定 ID、名称、说明、语义版本、受支持的 API 版本、权限和精确 HTTPS 域名。不支持通配域名、未声明权限或不兼容 API 版本。

内置网站插件由 `electron/services/plugins/builtins.ts` 从适配器注册表生成，注册 ID 与适配器 ID 一致。新增学校仍按[适配步骤](school-timetable-adapters.md)添加定义与解析器，自动获得管理界面和宿主管理。只有现有两个南京大学入口在首次初始化时默认启用并获得兼容授权；新插件默认停用、无授权。版本更新不会自动补授新增权限或域名。

## 权限对照

| 权限 | 宿主执行的检查 |
| --- | --- |
| `website.open`     | 打开网站、导航、重定向、弹窗和登录记忆操作；同时校验精确 HTTPS 域名 |
| `timetable.read`   | 读取隔离窗口内的课表，解析前后检查会话与页面来源                    |
| `timetable.import` | 用户确认预览后，进入资料库事务前及事务提交检查点重新核对授权        |
| `storage`          | 仅通过当前激活上下文读写该插件的独立 JSON 设置                      |
| `materials.selection.read` | 在用户运行资料操作时提供所选资料的基本信息 |
| `plans.selection.read` | 在用户运行计划操作时提供所选计划的基本信息 |
| `ui.pages` | 仅打开已声明的页面，按页面创建隔离的渲染进程 |
| `ui.theme` | 用户选择后应用清单中的浅色和深色配色及可选圆角 |
| `ui.motion` | 用户选择后应用时长和缓动参数，遵循减少动态效果设置 |
| `ui.layout` | 用户选择后组合导航和面板，引用其他插件的页面时另查该插件授权 |
| `ui.navigation` | 允许宿主显示指向插件管理的快捷入口，多个提供者共用一个按钮 |
| `plans.create` | 要求 `ui.pages`、可见的插件页面、用户操作和逐次确认，提交前复核资料库和授权 |

域名授权限制学校网站的导航目标，不是学校页面全部子资源的网络防火墙；第三方插件运行器本身则不允许网络。学校网页继续使用既有隔离会话，没有 Node、preload、文件或 MCP 访问。SDK 不暴露原始 Repository、任意文件系统、Cookie、密钥或任意 IPC。网站能力由受检验的适配器经宿主调用，不向插件提供任意执行脚本或直接导入数据的通用接口。离线「导入课表 JSON」继续属于核心功能，不依赖插件授权。

## 生命周期与撤权

`PluginDefinition` 提供可选的 `activate(context)`、`deactivate()`。启用后处于待命状态，首次获权操作时激活；上下文提供 `AbortSignal`、独立存储及 `onDispose()`。清理函数按注册逆序执行，单项失败仍尝试其他清理。可参考可编译、未加入生产注册的 `plugin-sdk/examples/remember-last-import.ts`。

宿主状态为停用、待命、启动中、运行中、停止中及失败。设置页支持启停、逐项授权、域名授权和失败重试。停用、修改授权、重试、切库、备份还原和退出使旧凭证失效，取消激活上下文，关闭相关网站窗口并清理内存会话。重新启用不补回撤销的授权，也不复用旧预览。停用不删除主动保存的登录偏好、钥匙串凭据或插件设置；正常退出仍先执行原有登录保存流程。

主进程会话凭证绑定宿主实例、资料库会话、插件 ID 与代次，校验对象身份防止伪造复用。课表预览同时绑定该凭证、原资料库 revision 和 15 分钟期限；导入在 Repository 写入检查点重新核对。撤权即时阻止后续操作，并等待已开始的任务结束；已通过提交检查点的文件事务会完成后再报告停用。生命周期总超时默认 10 秒，超时或清理失败显示错误并拒绝继续使用；重试前再次清理和持久化策略。

## 保存与兼容

授权位于应用 userData 的 `Plugins/<资料库路径摘要>/policies.json`。插件通过 `storage` 保存的 JSON 数据位于同目录的 `storage-<插件 ID>.json`，已安装包和发布者记录位于 `packages/` 子目录。不同资料库与插件互相隔离，不写入 `library.json`，不随资料库备份搬移。打开同一路径保留本机安装和授权；切库和原地还原仍创建新运行会话。损坏或不支持的配置保留原文件并暂停相关能力，核心离线资料库仍可打开。

主界面在 `localStorage` 中按资料库路径摘要保存主题、动效、布局和快捷图标，使用插件 ID 与发布密钥指纹匹配提供者。这些选项由宿主管理，无需授予插件 `storage` 权限。

插件私有存储只接受有限深度的 JSON；单值最多 64 KiB，单插件最多 256 KiB、128 个键。文件通过临时文件、同步和原子替换写入，拒绝路径穿越和符号链接，提交前重新检查凭证。停用或撤回 `storage` 权限后，旧上下文不能继续读写。

资料库 schema 9、课程/学期匹配、未知字段、计划与停调课、真实文件和离线版本历史不变。旧 `teaching` / `timetable` IPC 别名、南京大学会话分区名、登录存储和钥匙串 service 不变。不自动迁移或重写旧课表。

## 验证

当前源码与打包版的测试结果见[跨平台验证](validation.md)。[第二阶段验证记录](plugin-sdk-validation.md)保留早期仅支持内置插件时的测试范围。

在 `desktop/` 执行 `npm test`、`npm run build`。`tests/plugins.test.ts` 覆盖声明/授权、首次默认值、升级不扩权、旧凭证、超时与清理、私有存储及写盘失败。`tests/plugins.e2e.mjs` 使用真实主窗口、preload 和 IPC，覆盖目录搜索和返回、撤权、旧预览、迟到解析、重启、切库与资料保留；可用 `TEACHSHELF_EXECUTABLE` 指向安装版执行。`tests/website-plugin-access.e2e.mjs` 在独立 Electron 宿主验证导航、读取及登录清理边界。

`tests/plugin-examples.e2e.mjs` 用临时密钥打包 SDK 附带的示例，验证学校插件在两种存储授权下的行为，以及从资料和计划右键菜单执行清单操作。它还验证两个权限可独立授予、操作中途撤权或编辑数据时结果失效，以及输出大小限制。该套件安装仓库中的预签名快捷入口，检查包内脚本与示例源码逐字节一致、四个工作区入口与独立的 AI 助手、课程列表下方的插件设置入口、目录与详情切换、独立图标设置、撤权和停用。Windows 检出时由 [`.gitattributes`](../../desktop/.gitattributes) 固定这份脚本的 LF 换行。

`tests/plugin-workbench-contract.test.ts` 使用旧版工具签出的固定包验证兼容性。`tests/plugin-workbench.e2e.mjs` 在真实窗口中组合闪卡与工作台示例，覆盖原生键盘焦点、制卡、确认与取消计划、确认期间修改资料库或隐藏窗口、重启、切库和恢复默认界面。

`tests/external-runtime.e2e.mjs` 使用真实独立进程验证 Node/网络隔离、消息来源、顶层与子框架打印限制、超时终止、超大输出、请求洪泛和撤权后拒写。停用回归分别模拟宿主同步忙碌 900 毫秒、插件清理一直挂起和渲染进程无响应，核对即时撤权、窗口销毁与错误状态。

`tests/external-plugins.e2e.mjs` 现场生成 Ed25519 包，经过生产安装、preload 和 IPC 验证原生确认、默认无权、沙箱存储、更新不扩权、动态第三方课表读取和确认导入、发布者绑定、回滚、卸载数据保留以及损坏包隔离。退出回归挂起真实安装索引发布，连续请求正常退出，再放行并重启核对包和资料完整性。通过 `TEACHSHELF_EXECUTABLE` 可对安装版执行，截图与 JSON 报告输出到 `TEACHSHELF_SCREENSHOT_DIR` 或系统临时目录。此脚本的存在不等于对应平台已经执行通过，应以当次验证报告为准。

既有网站访问、登录、第二学校适配、备份还原与切库回归继续保留。窗口测试使用临时资料库和受控 HTTPS 页面，不读取用户校园账号；真实校园认证与 Windows/Linux 安装版需分别验收。插件市场、自动更新、发布者认证、密钥轮换、数据迁移和其他扩展点尚未提供。
