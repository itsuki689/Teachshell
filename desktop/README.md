# Teachshell 桌面端

[项目首页](../README.md) · [开发](#开发) · [源码导览](#源码导览) · [测试](#测试) · [构建](#构建) · [使用指南](../docs/usage.md)

Teachshell 使用 Electron、Vue 3、Pinia 和 TypeScript。桌面端支持 macOS Apple Silicon、Windows x64 和 Linux。课程、文件索引、课表和计划都保存在本地资料库。原生 Teachshelf 仅供可选的只读差分验证，日常开发不依赖原版工程。

**如何确认当前构建**　当前源码为 [v0.5.0](release-notes/0.5.0.md)。可在 [Releases](https://github.com/itsuki689/Teachshell/releases/latest) 核对最新公开版本和安装包。打开「设置 → 关于」查看构建提交与执行路径。插件目录、选择操作、独立页面、主题、动效、工作台布局和快捷入口已在当前源码中实现，详见[使用指南](../docs/usage.md#插件操作)和[跨平台验证](../docs/electron/validation.md)。

## 开发

需要 Node.js 24 和 npm；macOS 仅支持 Apple Silicon（M 系列），构建需使用 ARM64 Node.js 和 Apple Command Line Tools 编译随包附带的 Keychain helper。首次安装需要联网；安装后本地资料管理完全离线。

```sh
cd desktop
npm ci
node node_modules/electron/install.js
npm run dev
```

`npm run dev` 同时启动 Vite 和 Electron；修改主进程/preload 后重新运行。正常生产运行：

```sh
npm run build
npm start
```

若 GitHub 下载在当前网络不可达，可以使用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ node node_modules/electron/install.js`。Electron 安装器仍使用官方 npm 包内置 SHA256 校验。不要关闭 TLS 验证或校验和检查。

### 浏览器预览与无窗口检测

日常维护优先在浏览器里预览界面，用 `npm run test:browser` 检查交互和截图。涉及桌面桥接或文件操作时，优先用 [`npm run test:background`](#桌面桥接后台测试) 验证。只有必须观察窗口激活、系统菜单等原生行为时，才集中进行前台验证，避免反复打断桌面操作。

在 `desktop/` 安装 npm 依赖后，日常界面开发可以直接运行 `npm run preview:browser`，在浏览器打开[示例资料库](http://127.0.0.1:5174/)或[空资料库](http://127.0.0.1:5174/?empty)。服务只监听本机，支持热更新，不会主动打开窗口。按 Ctrl+C 停止。

[预览入口](src/browser-preview/main.ts)只在 Vite 的 `browser` 开发模式启用。它用内存数据驱动同一套 Vue 页面，可查看课表、搜索、编辑课程和计划、更新作业状态、收藏资料、阅读 Markdown 和缩放图片。刷新标签页会重置示例资料，侧栏宽度等显示偏好仍由浏览器保留。页面无权访问桌面资料库、系统文件选择器、钥匙串和原生通知。快速查看回退到内置预览，未实现的操作会提示需要桌面版。正式构建和普通 Electron 开发入口均不加载示例桥接。

首次运行无窗口测试时，若本机尚未安装 Playwright 对应的 Chromium，可用 `npx playwright install --only-shell chromium` 准备。也可以在未跟踪的 `.env.browser.local` 中设置 `TEACHSHELL_CHROMIUM=/完整路径/chrome-headless-shell`，指定已有的兼容程序。

运行 `npm run test:browser` 会独立启动本机临时服务和无窗口 Chromium，结束时自动关闭。它无需事先启动预览或 Electron，会检查 1260×800 和 1020×680 下的控件可点击范围、弹窗焦点、未保存草稿、深色对比度、计划与作业交互以及导入等待提示。[测试脚本](tests/browser.e2e.mjs)将截图保存到 `test-results/browser/`，也可用 `TEACHSHELF_SCREENSHOT_DIR` 指定目录。

### 桌面桥接后台测试

改动 IPC、本地文件预览或原生交互时，运行 `npm run test:background`。该命令先构建源码，再用独立临时资料库和隐藏的 Electron 窗口串行运行[指定套件](scripts/test-e2e.mjs)。它能验证真实的文件读写、PDF、音频分段请求、预览协议和界面更新。课表 JSON 测试会模拟系统文件选择和导入确认，操作真实的导入流程。隐藏模式仅对设置了测试目录的非打包应用生效。

完整 `npm run test:e2e` 和 `npm run test:packaged` 仍会打开窗口。涉及系统菜单、窗口激活、Quick Look 或通知时，应留出前台验证时间。Linux 下隐藏窗口测试仍需桌面会话或 Xvfb。

## 源码导览

下列路径都相对于 `desktop/`。排查一次界面操作时，可从 Vue 组件沿 `window.teachshelf` 进入 [preload](electron/preload/index.ts)，再到对应的主进程处理器和服务。

| 要修改的功能     | 从哪里开始                                                                                                                                                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 课程资料         | [LibraryView](src/views/LibraryView.vue) 组合[工具栏、列表、封面和移动弹窗](src/components/library/)。[useMaterialBrowser](src/composables/useMaterialBrowser.ts) 管理目录和筛选，选择、文件操作、键盘分别由同目录的 `useMaterialSelection`、`useMaterialFileActions`、`useMaterialKeyboard` 处理。                                   |
| 课表与日历       | [TimetableView](src/views/TimetableView.vue) 组合[日期栏、筛选、周网格和日程](src/components/schedule/)。[useScheduleCalendar](src/composables/useScheduleCalendar.ts) 管理日期和筛选，[useWeekPointer](src/composables/useWeekPointer.ts) 处理周视图指针交互，跨周拖动见 [useWeekDragPaging](src/composables/useWeekDragPaging.ts)。 |
| 主进程与 IPC     | [主入口](electron/main/index.ts) 负责窗口、应用生命周期和注册顺序。[共享上下文](electron/main/ipc/context.ts) 校验调用来源和参数，[业务模块](electron/main/ipc/) 分别处理课程、资料、作业、计划、插件、提醒、设置和更新。                                                                                                             |
| 插件目录与工作台 | [PluginSettings](src/components/PluginSettings.vue) 显示目录和详情。[插件组件](src/components/plugins/) 提供授权与独立设置，[工作台状态](src/stores/plugin-workbench.ts) 处理页面、主题、动效、布局和快捷图标。                                                                                                                       |
| 插件执行与数据   | [插件 IPC](electron/main/ipc/plugins.ts) 连接[安装、授权和沙箱服务](electron/services/plugins/)。[选择操作](electron/main/ipc/plugin-actions.ts) 与[独立页面](electron/main/ipc/plugin-pages.ts) 各自核验权限和资料库状态。持久化事务见 [Repository](electron/services/storage/repository.ts)。                                       |

### 存储与界面边界

- [Repository](electron/services/storage/repository.ts) 保留 IPC、插件和 MCP 使用的公开方法。[StorageEngine](electron/services/storage/storage-engine.ts) 统一管理写锁、操作队列、事务日志、修订号和恢复流程。[领域操作](electron/services/storage/operations/) 通过同一个 `OperationStore` 更新资料库，撤销信息在提交成功后生效。MCP 的[工具入口](electron/services/mcp/repository-tools.ts) 负责工作区校验和撤销记录，[查询、写入与参数处理](electron/services/mcp/repository/) 分开维护。
- [App](src/App.vue) 组合工作区、[弹窗](src/components/WorkspaceDialogs.vue)和[快捷键](src/composables/useWorkspaceShortcuts.ts)。[计划](src/components/plans/)和[作业文件](src/components/homework/)共用[多选与范围选择逻辑](src/composables/useListSelection.ts)，各自处理快捷键和操作菜单。[今日概览](src/components/today/)按摘要和列表拆分。
- 组件专用样式放在 Vue 的 `<style scoped>` 内。跨组件布局按工作区放入 [styles](src/styles/)，用 `:where(.工作区类名)` 限定范围并保持选择器优先级。`app.css` 只保留主题、基础元素和共用样式。加载顺序见 [main.ts](src/main.ts)。
- 内置南京大学课表解析器只维护 [timetable.js](electron/services/website/scripts/timetable.js)，与同目录的许可和 NOTICE 一起打包。[离线回归](tests/nju-parser.test.ts)直接执行这份脚本。JSON 导入和窗口测试使用[同一份人工示例](tests/fixtures/Sample-undergraduate.json)。

开发第三方插件可直接从 [MIT SDK 与示例](plugin-sdk/) 开始。先[核验已有签名包](../docs/electron/plugin-workbench.md#核验快捷入口示例)，或按[签名指南](../docs/electron/plugin-sdk.md#签名)为自己的插件生成包。第三方脚本运行在隔离的 Chromium 渲染进程，只能通过已授权的 SDK 接口访问宿主功能。

## 迁移资料

1. 在原版中保存并退出，确保没有未完成的文件事务。
2. 在 Desktop 设置中选择「复制导入原版资料库」，选择包含 `library.json` 的文件夹。
3. 指定新的空目录作为副本。复制覆盖 `files`、旧 `HomeworkFiles`、`History`、孤立文件和索引；逐个校验文件并检查索引在复制期间未变化。
4. 成功后切换到副本。原目录不会被打开写入。再次打开副本使用「打开跨平台资料库」。恢复备份时，同样把备份目录复制导入到新位置，再切换到恢复后的副本。

不允许直接以 Electron 写入没有 `.teachshelf-electron.json` 标记的原版资料库：两端的写锁协议不同。不要手工加标记绕过复制流程，也不要让 Swift 与 Electron 同时写同一个副本。原版 schema 1–9 可以复制导入；未知 JSON 字段保留。原版聊天只保存在内存，无法导入不存在的历史文件。新的聊天记录保存在副本 `.desktop-chat.json`。

外部引用不会随库复制，也不会随课程移动而修改原文件；换设备后需重新导入引用。旧作业挂载路径原样保留；副本中的旧 `HomeworkFiles` 自动合并到新的作业目录，同内容去重、冲突编号，保留旧树并记录完成标记。作业工作区支持文件浏览、文件夹创建、复制导入、重命名及外部目录挂载。遇到损坏主索引、备份存在但主索引丢失、未完成原版事务、符号链接或复制中变化，程序拒绝导入并保留源数据。

## 操作

- 在侧栏顶部[切换资料库](../docs/usage.md#资料库与学期)。普通资料库默认显示全部资料，学期资料库默认显示今日概览。名称和类型保存在本机设置中。各库独立保存课程、计划、提醒与聊天，支持单项计划的独立截止提醒。
- 指定一个当前学期后，切换资料库仍会只读检查该学期的截止提醒。归档学期暂停通知。作业中心和今日概览共用计划状态，确认提交后停止该次提醒。设置中可[批量备份并还原为独立新库](../docs/usage.md#多库备份与恢复)。
- 创建、编辑、归档和删除课程；删除课程保留资料并移到未分类。
- 批量导入文件/文件夹或拖入文件；可复制到库内或保持外部引用。
- 课程内物理文件夹、嵌套目录、改名和跨课程移动；资料多选移动、收藏、标签、备注、搜索及列表/封面视图。
- 文件实际改名保留扩展名。移除记录保留实际文件，不清空磁盘。导出副本支持批量选择，同名文件自动编号，保留目的地已有文件。
- 本地文件监听与启动扫描跟踪改名/移动；文件丢失时保留记录、批注和身份，不把新同名文件冒充旧文件。
- PDF、图片、音视频和文本在受限预览中打开；常见文档可用系统应用打开，未知/程序格式只能显示文件位置。
- 计划支持每日/每周/每月重复、间隔、截止日、单次例外、“本次及以后”拆分、完成/取消/归档/恢复、关联资料及临时变更历史；提供列表、日程和月历。
- 本科课表提供周视图、学期和节次设置、单次停课/恢复、调课/还原及月历显示。课表 JSON 可离线导入。
- 作业独立浏览真实目录，支持文件与文件夹复制、新建、重命名、系统打开、挂载外部目录。
- AI 设置支持 OpenAI 兼容 Chat Completions 地址、模型及 API Key，SSE 流式输出、停止、工具调用确认、持久化对话。按资料库和规范化完整地址隔离发送上下文与工具回执。工具写入必须确认，过期 revision 会拒绝。
- 教学网站使用按资料库隔离的 Chromium 登录会话。可通过内置适配器导入南京大学本科课表，也可使用授权的第三方课表插件。
- 「设置 → 插件」支持本地签名包的安装、更新、回滚和卸载。新安装的插件默认停用，权限和网站域名按资料库授权。
- 资料信息中的「版本历史」支持离线浏览、预览和恢复；恢复创建新 UUID，当前及所有历史文件均保留。未归档计划与例外跟随新版本，归档计划保留原引用。旧来源映射继续有效；本地移除或跨课程转移的条目不自动复活。
- 周课表分钟网格支持拖动课程或计划的单次安排，也支持拖动上下边缘调整时长。固定安排默认锁定。移动计划时，在日期网格左缘或右缘停留可连续翻周，松开后保存到目标日期，按 `Esc` 可取消并回到原周。选中后用方向键调整 10 分钟或 1 天，`+/-` 或聚焦边缘后的上下键可微调 1 分钟。重复计划保留原发生日、其他发生项和截止时间，并发修改会取消拖动。
- 计划月、周、日共用课程详情，支持每周时段编辑、自由课程排课、颜色继承、关联资料/作业及本次会话的课表撤销。新建定时计划使用北京时间和 24 小时制，更多菜单提供「预留空档」和「添加全天安排」。周课表右侧面板可收起，空白处可拖动新建。详见[计划页迁移和验证](../docs/electron/schedule-workspace.md)。
- 右上角快捷操作胶囊在深色模式下带有细描边和顶部高光。设置中的自定义顶栏最多 6 项，可排序、清空及恢复默认，随资料库保存。右上角刷新重新读取当前页面的本地数据，保留所在课程、目录、日历日期、筛选和聊天输入，不依赖网站登录。加号菜单提供新建课程、新建计划和“连接教学网站…”；网站入口保留网页登录和本科课表导入，Moodle 课程绑定、附件/作业导入和批量更新已移除。
- 教学网站工具中的“记住此资料库的教学网站登录”默认关闭，最多保留 7 天的官方 Moodle 会话。关闭记忆不退出当前网页；恢复失败可主动重试安全存储。原生应用的凭据不会被迁移或修改。

- [全局搜索](../docs/usage.md#跨资料库搜索)支持当前库、全部库和指定库，按课程、资料、作业和计划分组。支持最多 60 步会话导航历史（含文件夹）、完整计划状态筛选和未保存编辑的离开/原生退出保护。

## 安全边界

Renderer 没有 Node.js；`contextIsolation` 和 `sandbox` 开启，preload 仅导出具体业务方法。IPC 校验发送窗口、主框架、精确页面 URL 和严格参数 schema。教学网页没有 preload，不能调用本地 API；权限与弹窗受限。预览仅通过随机令牌解析当前库中已登记材料，拒绝任意路径；不把 HTML 或 SVG 当内嵌活动网页运行。

API Key 按规范化 API endpoint 绑定，更换地址不沿用旧密钥。macOS 使用独立系统钥匙串并在启动时静默恢复；旧版密文需在设置中主动「解锁已有密钥」后迁移，失败保留旧配置。Windows 使用 Electron safeStorage 自动恢复，Linux 需主动解锁且无安全密钥环时拒绝保存，不回退明文。本地离线功能不依赖钥匙串是否可解锁。见 [密钥恢复与安全边界](../docs/AI.md)。

MCP 默认关闭，启用后只监听 `127.0.0.1:53142/mcp`（与原版端口分开），要求随机 Bearer token，拒绝浏览器 Origin、错误 Host、超限及非法请求。设置页可复制 HTTP 或 stdio 配置；stdio 使用随应用分发的桥接脚本，不要求另装 Node.js。25 个工具与原版目录一致，包括重复发生项查询、单次/未来计划修改和冲突安全撤销。使用复制迁移后的新 revision，不能继续使用 Swift 缓存的 revision。

## 测试

`npm run lint` 使用 [ESLint 配置](eslint.config.mjs) 检查 Vue 模板、应用和 SDK 的 TypeScript。将静态导入放在执行代码前，Node 内置模块和第三方依赖放在相对路径之前。等待需要结果的 Promise，异步事件处理应明确处理异常。仅对已在内部处理失败、无需等待的调用使用 `void`。桌面 CI 和发布构建均执行此检查。

```sh
npm run lint
npm run format:check
npm test
npm run build
npm run test:e2e
```

在 `desktop/` 运行资料库性能基准。脚本自动建立并清理临时库，分别生成 0、1,000、3,000、10,000 份 1 字节受管理资料。每档预热 2 次，报告 20 次计划改名和 60 次固定时刻空闲提醒检查的中位数与 P95，单位为毫秒。

- `npm run benchmark:library` 测量资料库方法，核对已落盘标题、资料数和提醒状态。
- `npm run benchmark:library -- --profile` 单独记录排队及写入前检查、目录扫描、事务写入与返回快照，断言普通改名对 `files/` 的目录读取和 `lstat` 次数均为零。完整索引仍会读取、校验和原子替换。
- `npm run build` 后运行 `npm run benchmark:library:ui`，测量 Electron 计划列表从发起保存到收到回复且新标题在页面可见的耗时。按次扣除主进程处理时间后再统计 IPC 和界面刷新开销。

在同一设备上比较结果，避免并行构建或运行窗口测试。3,000 份资料的首阶段目标是 `savePlan` 中位数低于 200 毫秒。常规回归测试验证文件访问次数、版本冲突和提醒缓存更新，不以单台机器的时延决定通过与否。

测试必须允许本地回环监听；限制监听的沙箱会让真实 HTTP 测试报 `listen EPERM`，不代表协议测试可以跳过。E2E 顺序运行主应用、拖动/缩放/键盘、顶栏、登录记忆、网站浏览及课表导入测试，所有文件及学校页面均来自临时目录或明确的离线 fixture，不读写真实用户资料库或登录会话。Linux E2E 需要桌面会话或 `xvfb-run --auto-servernum npm run test:e2e`。

改动插件后，可在 `npm run build` 成功后单独运行以下套件。工作台测试会向真实窗口发送键盘和鼠标事件，请在已解锁的桌面上串行运行。

```sh
node tests/plugin-examples.e2e.mjs
node tests/plugin-workbench.e2e.mjs
node tests/external-runtime.e2e.mjs
```

前两项分别验证签名示例和交互工作台，也包含在打包版测试中。第三项从源码构建独立的 Electron 测试宿主，验证沙箱和停用流程。测试边界和原生平台结果见[验证记录](../docs/electron/validation.md)。

右上角刷新专项可运行 `node tests/page-refresh.e2e.mjs` 和 `node tests/toolbar-feedback.e2e.mjs`：覆盖真实文件改名后的索引、月周日日期及筛选保留、当前作业子目录、设置草稿确认、聊天输入、离线无连接刷新、慢 IPC 重复点击和失败重试；新建菜单覆盖课程、计划和教学网站三项；教学网站入口另验证不存在导入/审核控件、设置草稿的取消与丢弃确认，以及不自动启动登录。`toolbar.e2e.mjs` 验证自定义顶栏和旧设置兼容，`settings-lifecycle.e2e.mjs` 与 `website-access.e2e.mjs` 验证关联功能。

Swift 原版项目不随本仓库分发；日常 `npm test` 和构建使用已提交的 JSON 夹具，不依赖参考源码。需要重新生成夹具或运行可选差分验证时，准备独立的只读参考项目，通过 `TEACHSHELF_REFERENCE_ROOT` 指定其根目录；未设置时默认查找本仓库旁的 `../Teachshelf`。脚本仅读取其 `Sources/TeachshelfCore/`，不修改参考项目或用户资料库，缺失时会明确报错。

Swift 兼容夹具可在仓库根目录重新生成：

```sh
export TEACHSHELF_REFERENCE_ROOT=/path/to/Teachshelf
python3 desktop/scripts/generate-swift-fixtures.py
```

需要 macOS Swift 6；编译外部参考项目中未修改的 `Sources/TeachshelfCore`，生产编码器生成 JSON，生产 Repository 验证读取。差分验证先生成 TypeScript 测试输入，再由参考 Swift 核心解码、验证并比对。以下在 `desktop/` 中运行（macOS，沿用上面的环境变量）：

```sh
TEACHSHELF_PLANS_ROUNDTRIP=/tmp/plans.json TEACHSHELF_TIMETABLE_ROUNDTRIP=/tmp/timetable.json node --experimental-strip-types --test tests/plans.test.ts tests/timetable.test.ts
python3 scripts/verify-swift-plans.py /tmp/plans.json
python3 scripts/verify-swift-timetable.py /tmp/timetable.json
TEACHSHELF_MATERIAL_ROUNDTRIP=/tmp/materials.json node --experimental-strip-types --test tests/legacy-website.test.ts
python3 scripts/verify-swift-materials.py /tmp/materials.json
```

详情见 [兼容契约](../docs/electron/data-compatibility.md)、[功能映射](../docs/electron/feature-map.md)、[验证报告](../docs/electron/validation.md)。

## 构建

```sh
npm run package:dir
npm run package -- --publish never
npm run test:packaged
```

输出在 `desktop/release/`，应用名为「Teachshell」。macOS 生成 DMG/ZIP，Windows 生成 NSIS 安装版和便携版 EXE，Linux 生成 AppImage/DEB。`.github/workflows/desktop.yml` 在各平台原生 runner 安装依赖、测试、构建安装包，再用打包后的应用重复主界面及网站浏览/课表窗口验收并上传产物和截图。每次必须核对本次源提交的工作流结果；历史成功不代表当前提交已通过。见[验证报告](../docs/electron/validation.md)。

日常 `.app` 构建优先复用本机 Electron 运行时，但必须与已提交 lockfile 的精确版本和 ARM64 架构一致；不匹配则使用正常下载流程。分发安装包继续使用正常打包流程。

macOS helper 和应用均为 ARM64，打包前验证架构；从 0.3.10 起不再支持 Intel Mac，Intel 和 Universal 打包目标会被拒绝。本地构建为 ad-hoc 签名；没有开发者证书和公证凭据，正式分发仍需 Apple Developer 签名/公证及 Windows 代码签名。设置页显示版本、源提交和当前执行路径，可核对是否运行新版。

## 当前边界

- 日历已有月历、周课表和日程；课程与计划的分钟拖动、边缘缩放、键盘微调、详情快捷调时、固定安排锁定及自定义顶栏已迁移。macOS 原生快速查看可从详情和 ⌘Y 打开；macOS/Windows 封面优先使用系统缩略图，不支持的格式保留文件图标，Linux 保留通用封面。系统字体、标题栏与原版 SwiftUI 存在平台差异。
- 教学网站只保留隔离浏览和可选七天登录记忆；本科课表支持南京大学网页及兼容 JSON 导入。Moodle 导入/同步/巡检已移除，旧资料版本仍可离线恢复。更多学校须增加受检验的解析适配器；真实校园登录另行验收。
- 安全文件复制暂使用同一资料库卷内的硬链接完成无覆盖提交；不支持硬链接的卷会明确拒绝并回滚。优先使用本地 APFS/NTFS/ext4，网络/移动卷未验收。
- 同一用户下其他恶意进程可绕过任何应用级锁/权限；不支持两端同时修改同库。
- Windows/Linux 的原生 runner 自动化与用户桌面安装体验分别验收，结果见验证报告；真实学校账号登录仍需对应环境验证。没有凭据时只做离线页面、会话及课表导入测试，不声称真实登录已通过。

## 应用升级与旧数据保留

使用「设置 → 关于 → 检查新版本」检查正式发布。更新 Windows 便携版时，请先阅读[数据目录与迁移说明](#windows-便携版)。

- Windows 提供 NSIS 安装版与便携版。应用标识更新为 `com.teachshell.desktop`，NSIS GUID 固定为旧安装使用的值，以便识别并升级旧版；配置保留 `deleteAppDataOnUninstall: false`。macOS DMG/ZIP 包含 `Teachshell.app`，数据仍位于应用包之外。
- 新安装使用 Electron `appData/teachshell-desktop`。如果尚无新目录，先沿用短暂误拼版本的 `techshell-desktop`（若存在），否则继续使用原 `teachshelf-desktop`，保持上一版本的数据选择顺序，不自动合并或搬移。`desktop-settings.json` 保存资料库位置；更换安装目录、应用版本或安装包格式不会改变该位置。
- 「设置 → 关于 → 检查新版本」仅在点击后访问固定 GitHub 仓库的正式 Release API。主进程验证数字版本号、非草稿/预发行版、完整的仓库下载地址、平台、架构、附件大小及 SHA-256 元数据。网络超时 15 秒；失败可重试，旧结果不能继续用于下载，不推荐降级。Windows x64 和 macOS ARM64 显示对应安装包；Linux/Intel 不伪造下载入口。
- 「备份并下载安装包」先弹出确认，获得资料库写入队列后复制当前资料、聊天与配置，完成后才调用系统浏览器打开官方安装包链接。应用本身不执行安装器，也不验证浏览器最终下载的文件字节；可使用 Release 的 `SHA256SUMS.txt` 验证下载。Windows 运行安装器，macOS 正常退出后拖拽替换。没有后台自动检查、静默安装或强制终止应用。
- 首次识别没有升级记录的旧库、或新版本首次打开已有库时，先取得资料库写入锁、恢复未完成的 Electron 事务并验证格式，再在迁移前复制完整库及 `desktop-settings.json`、`WebsitePreferences` 等配置。副本位于当前用户数据目录下的 `UpgradeBackups/<时间-随机编号>/`，只有 `backup.json` 的 `complete: true` 才表示完成。`Library/` 包含库内索引、文件、孤立文件及聊天记录；`Settings/` 保存对应配置。复制校验文件摘要和复制期间变化，失败不继续迁移、不记录成功；原数据保留。首次备份耗时和空间取决于库大小，副本不会自动删除。
- 支持备份只读文件，源文件权限不变。新版升级清单（format 2）记录索引和受管理资料的 SHA-256 校验信息及复制前已缺失的资料 ID。完整保留 `backup.json` 与同级 `Library/`，还原时先核对缺失数量。仅允许清单已记录的缺失项保留为缺失，索引或资料校验失败会终止还原。旧格式和无清单的备份仍按原规则检查缺失文件。
- 成功打开后原子保存 `data-upgrades.json`，记录版本、库路径及备份。同版本重启不重复复制；出现新版本记录时，支持此机制的旧程序在事务恢复前拒绝降级打开。新库只登记版本；原生课屿库仍要求显式复制导入。默认库路径也写入设置，路径失联、索引缺失或配置损坏时不静默建立空库，可重试或选择已有 Desktop 资料库。
- 外部引用、挂载目录、OS 钥匙串保持原位置，不随副本复制。「设置 → 资料库 → 还原备份」可选择备份资料库（升级备份请选择其中的 `Library/`），确认后将当前索引、资料、作业与聊天保留至 `History/Restore-…` 再还原；恢复失败回滚，未能安全收尾时暂停写入并要求重启恢复事务。也可将备份复制到独立新目录后用「打开 Desktop 资料库」选择副本。若恢复应用设置，应退出后先另存现有设置，再使用对应 `Settings/` 文件；加密密钥只适用于原系统账户。原生 `/Applications/课屿.app` 和原生数据目录不参与升级。

核心实现：`electron/services/update/releases.ts`、`data-upgrade.ts`；主进程 IPC 仍限定可信窗口及无参数调用，Renderer 不能指定任意下载 URL 或备份源。窗口专项 `node tests/app-update.e2e.mjs` 同时接入源码、打包和 Release 流水线。完整业务测试 `npm test` 包含版本、路径、旧库迁移、失败和降级保护。

## Windows / macOS GitHub Releases

发布流程位于 `.github/workflows/release.yml`。在用户明确要求发布时，先更新 `package.json` / `package-lock.json` 版本和 `release-notes/<版本>.md`，验证并提交后推送同版本 `v<版本>` 标签。标签版本必须与包版本一致。

流程分别在 Windows x64、macOS ARM64 原生 runner 上测试、编译和打包，解开安装包验证代码、源提交及架构，再对打包应用运行月周日、课程交互、页面刷新、顶栏反馈和登录记忆测试。登录测试使用合成账户夹具及真实系统安全存储，覆盖操作互斥、请求失败回滚、重启恢复和关闭清除。Windows 另启动真正的便携 EXE，验证同目录数据、移动文件夹及改名后的重启。只有两个目标全部通过，才上传完整资产并将草稿转为公开 Release；已公开版本不会被覆盖。附件含四个分发包（Windows x64 安装 EXE、便携 EXE、macOS ARM64 DMG/ZIP）、SHA256SUMS 和 manifest；缺少便携包时禁止发布。

### Windows 便携版

- 下载 `Teachshell-<版本>-win-x64-portable.exe`，放入有写入权限的文件夹后双击，无需安装或管理员权限。程序运行时临时解包，正常退出后清理临时程序；首次启动可能比安装版慢。
- 新便携版使用同级 `TeachshellData` 保存设置、默认 `Library`、浏览器会话/缓存、插件和升级备份；如果存在短暂误拼版本的 `TechshellData` 且没有正确命名目录，继续原位读取，升级时保留原目录名称。不自动导入或改动已安装版本的数据。安装版和便携版默认使用不同资料库。
- 退出应用后，连同 EXE 和整个 `TeachshellData` 一起移动或备份。程序目录内另选的资料库也应一起移动；程序目录内的资料库路径以相对路径保存，移动后继续沿用原库和升级记录。程序目录之外的资料库仍使用绝对路径，失联时提示重新选择，不创建空库覆盖。
- 导入时选择“复制”的资料随资料库携带；外部引用文件、挂载的作业目录、外部脚本和本机插件依赖需另行迁移。API Key、保存的密码和部分网站登录凭据受系统账户加密保护，换电脑或用户后可能需要重新输入/登录；不会为便携而明文保存密码。
- 更新时正常退出，将新版 `-portable.exe` 放到原文件夹，保留 `TeachshellData`，再打开新版即可。EXE 名称含版本号也使用同一数据文件夹；不要同时运行旧版与新版。应用内更新仅选择便携资产，不会下载 NSIS 安装器。Mac DMG/ZIP 仍为常规应用分发包，本次没有新增 Mac 便携数据模式。

本地构建命令：

```sh
npm run release:mac -- --installers --windows # Mac：从同一提交构建/验证两平台，并备份更新本机
npm run package:mac
npm run verify:release -- darwin arm64 # 仅支持 Apple Silicon
npm run package:win
npm run verify:release -- win32 x64
```

Windows 安装包可在 Mac 交叉构建并解包校验，实际 Windows 运行验收由 Windows runner 完成。Mac helper 与应用均为 ARM64，仅支持 Apple Silicon。发布版本 0.3.8 起附件名称包含平台和架构。macOS 当前为 ad-hoc 签名、未公证，Windows 未配置发布者证书。

### macOS 本地更新与恢复

`npm run release:mac` 从当前提交在临时目录构建并安装 `/Applications/Teachshell.app`，保留原生课屿。安装结束时注销并清理临时应用，避免聚焦搜索收录第二份。安装回执保存在 `release/installed-macos.json`，其中 `source` 是构建时的临时路径。加上 `--installers` 时，分发文件、验证清单和测试截图保留在 `release/`。如需保留独立的可运行测试包，可单独执行 `npm run package:dir`。

安装脚本先注销旧版，再将其保存到 `/Applications/.Teachshell-backups/` 下的独立目录。备份名以 `.app.backup` 结尾，内部的 `Contents` 改名为 `Contents.saved`，避免被 macOS 当作应用。安装失败时脚本自动还原。需要手动检查备份时，按回执中的 `backup` 路径复制一份到临时目录，在副本内将 `Contents.saved` 改回 `Contents`，再去掉外层的 `.backup` 后缀，并用 `codesign --verify --deep --strict` 校验该应用。

Windows 文件监听使用 500ms 目录/文本轮询与 1000ms 二进制文件轮询，避免系统子目录监听句柄阻止应用内改名或资源管理器移动。大型资料库的 CPU/磁盘开销可能高于原生事件监听；Windows/Linux 保留 Chokidar 的 350ms 写入稳定检查，所有平台由主进程 500ms 合并后扫描。macOS 不依赖逐目录扫描注册，不把事件路径当作改名事实。

Windows 本机执行 `verify:release` 需要完整 7-Zip（默认 `C:\Program Files\7-Zip\7z.exe`，可用 `TEACHSHELL_7ZIP_PATH` 指定）。校验会先检查 NSIS 格式支持，再解包对比；electron-builder 自带的 Windows 精简版 7za 不包含该读取器。GitHub Windows runner 已提供完整版本。

资料支持右键/快捷键复制真实文件以及按课程、文件夹分组导出 ZIP。ZIP 导出不覆盖已有文件；导出期间源文件发生变化时中止，保留原始资料。

## 品牌与兼容标识

产品名为 **Teachshell**，包名 `teachshell-desktop`，应用标识 `com.teachshell.desktop`，维护者为 **Teachshell contributors**，联系入口为 [Issues](https://github.com/itsuki689/Teachshell/issues)，不公开维护者邮箱。仓库地址和已发布附件保持原地址。发布附件统一为 `Teachshell-*`，与已发布版本的名称一致，不再生成重复附件。

旧用户数据目录、Windows 安装 GUID、Electron 加密命名空间、Keychain service/helper 签名标识、MCP 工具名、插件协议与配置键属于兼容标识，保留以读取已有资料、密钥和第三方插件。运行时的内部 `app.name` 保留为 `teachshelf-desktop` 以保持系统加密服务一致；窗口、应用菜单、关于信息与安装包使用 Teachshell。更名不会自动搬移资料或重新授权第三方资源。依据：[Electron 45 加密服务初始化](https://github.com/electron/electron/blob/v45.0.0/shell/browser/electron_browser_main_parts.cc#L667-L712)、[NSIS 安装 GUID](https://www.electron.build/v26/docs/nsis/)。

### 兼容性锁定的旧标识

| 边界             | 保留的标识                                                                                                                                      | 用途                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 渲染进程与主进程 | `window.teachshelf`、`teachshelf:*`、`shelf-preview:`                                                                                           | preload 桥、IPC 调用与事件、受限资料预览 |
| 资料库和本机凭据 | `.teachshelf-electron.json`、`teachshelf-desktop`、`com.teachshelf.desktop.teaching-session-keychain`                                           | 库标记、旧数据目录、系统加密和钥匙串访问 |
| 对外协议         | `teachshelf_*`、`mcpServers.teachshelf`、已发布的插件 ID 与配置键                                                                               | 已配置的 MCP 客户端、签名插件和授权记录  |
| 开发与验证       | `TEACHSHELF_DEV_URL`、`TEACHSHELF_TEST_*`、`TEACHSHELF_EXECUTABLE`、`TEACHSHELF_SCREENSHOT_DIR`、`TEACHSHELF_REFERENCE_ROOT` 和既有差分验证变量 | 本地启动脚本、CI、隔离测试与只读参考工程 |

### 新代码命名

界面与文档用 `Teachshell`，新增独立命名空间、目录及包名用 `teachshell`，新增环境变量用 `TEACHSHELL_*`。扩展既有 IPC、MCP 或插件协议时沿用上表对应的前缀，通过统一注册入口新增方法。变更已持久化或已发布的标识时先提供兼容读取、迁移与回归测试。

## 早期迁移记录

<details>
<summary>展开查看早期版本和开发阶段的实现范围</summary>

以下内容描述各阶段当时的功能与限制。[当前验证记录](../docs/electron/validation.md)按源提交和平台列出实际结果。

2026-11-30 第三阶段：支持本地签名第三方插件包的安装、更新、回滚和卸载。第三方代码运行于独立 Chromium 沙箱进程，课表适配器仅在明确授权后取得网页快照并通过原有预览确认导入；新装默认停用，更新不扩权，卸载保留已有资料与私有设置。包完整性、发布密钥和版本检查在安装及重新加载时执行。详见[插件 SDK 与安装说明](../docs/electron/plugin-sdk.md)。

2026-11-28 第二阶段：建立版本化插件 SDK、按资料库保存的权限与域名授权、启停和失败重试、独立插件存储。设置新增「插件」页，南京大学两个内置入口首次默认保留现有能力；撤权使旧请求和预览失效。资料库格式、离线 JSON 导入与原登录记忆保持兼容。详见[插件 SDK 与生命周期](../docs/electron/plugin-sdk.md)；当时只运行受审核的随包插件。

2026-11-28：南京大学课表抽为内置适配器，教学网站选项、精确域名和解析器统一注册。原登录记忆、课表预览确认、JSON 导入、资料库 schema 与旧 IPC 别名保持兼容；后续学校只需新增定义和随包解析脚本。当时仅注册南京大学，尚未开放外部插件安装。见[适配器机制与接入步骤](../docs/electron/school-timetable-adapters.md)。

2026-11-14 开发版补齐原版交互：作业多选、文件夹导入与拖放、路径复制；计划列表多选和批量删除撤销；日历详情快捷调时/跨日与学期管理；备份原位还原并将旧资料保留至 `History`。macOS 资料封面使用系统缩略图，支持原生快速查看；日历接入 Electron 原生滚动阶段。还原仅处理资料库内容，外部引用和系统凭据保持原位置。Moodle 与教学网站课表导入不在本次同步检查范围内。

2026-11-13 开发版已同步上游 `0873ec0` 的适用更新：计划快捷添加、时间游标、连续切周和月/周/日手势、PNG 课表复制、计划配色与时间联动、课程/日夜动效、资料文件复制和分组 ZIP、下拉菜单、固定面板操作栏及静默密钥恢复。原生恢复事务保护继续生效。功能映射、Electron 差异和明确排除项见 [同步记录](../docs/electron/upstream-2026-11.md)，实际测试见 [验证报告](../docs/electron/validation.md)。

2026-10-31：已移除 Moodle 课程/资料/作业导入、批量审核及后台巡检，保留教学网站浏览、登录记忆和南京大学课表导入；旧文件、计划与离线历史版本保留。更多学校的 JSON 导入格式、网页适配步骤和清理范围见[教学网站与多学校课表](../docs/electron/school-timetable-adapters.md)。

2026-10-28 响应排查续修：资料行的 Enter/Space 不再抢占按钮和菜单，计划调时限制到事件卡片/边界的焦点；丢弃资料草稿后首个点击继续完成选择。启动设置及预览使用带失效守卫的只读状态；慢作业枚举不再占用写入队列；同步按本次扫描更新文件身份，减少重复 stat 与全量匹配。新增 `node tests/keyboard-routing.e2e.mjs`，配合 `input-response`、`schedule-drag`、`e2e-ui-parity` 和存储/作业业务回归。详细安全边界见[异步状态说明](../docs/electron/ui-sync-migration.md)。

2026-10-28 按键响应修复：刷新按钮按实际操作完成状态恢复，不再等待装饰动画；设置和作业目录的只读加载仍显示进度，但允许搜索快捷键和顶栏导航。针对 Windows 按下反馈慢的补充：按钮按下态立即显示，悬停/松开过渡保留；不将点击提前到按下时执行。保存、同步和未保存草稿保护继续生效。专项回归：`node tests/input-response.e2e.mjs`，包含鼠标/空格键按下反馈、取消操作、暂停动画、延迟真实 IPC、键盘输入和迟到回复检查；实现约束见[异步状态说明](../docs/electron/ui-sync-migration.md)。

2026-10-28：macOS 改用系统递归文件监听，处理连续目录改名、`files/` 替换和无文件名事件；监听就绪后主动核对一次索引。Windows 保留无目录锁的轮询，Linux 保留 Chokidar 原生监听。见[诊断与回归](../docs/electron/filesystem-watch.md)、[当前验证](../docs/electron/validation.md)、[全部技术文档](../docs/README.md)。本轮发布版本为 0.3.12，开发更新按提交编号区分；历史 GitHub Release 保留。

0.3.3 对照 Swift 同步计划默认周视图、无课表本地周计划、强调色编辑和十条色带明暗动效。外观设置随资料库保存；十二色预设、取消恢复、课程色边框、日夜开关、减少动态效果及切库同步见[周视图与外观验收](../docs/electron/appearance-week-parity.md)。

0.3.4 统一各页下拉框的实底弹层、键盘导航、勾选和长标题排版，校正侧栏、导入及设置图标，并加入与实际顶栏同步的图标预览。见[图标与控件同步](../docs/electron/controls-parity.md)。

0.3.5 移除日夜开关左侧多余的同步图标和侧栏底部设置入口；手动同步保留在“视图 → 同步文件”（⌘/Ctrl R），设置保留在顶栏、“视图”菜单及 ⌘/Ctrl ,。

0.3.6 完成一轮前后端细节复核：保护设置草稿和未配置模型时的输入；修复 MCP 配置并发、失败回滚及实际运行状态；聊天退出等待回执落盘；加固并发切库与事务恢复日志预检。修复依据、验证范围和剩余差异见[细节复核报告](../docs/electron/detail-audit-0.3.6.md)。

0.3.7 细化侧栏与顶栏：重绘四本书标识、刷新箭头与齿轮，区分实心品牌标识和描边菜单图标，并补齐新建计划的加号徽标；顶栏采用 36px 点击区域，恢复刷新/设置旋转、导入箭头滑动及新建菜单旋转反馈，遵循减少动态效果。刷新等待期间的重复点击、操作切换与资料库切换均会正确处理；计划页右上角新建沿用所选日期。新增真实窗口反馈回归，并继续保留单个刷新按钮与无侧栏底部设置入口。

计划页进一步统一为月、周、日工作区，共用日期导航、学期/课程/状态筛选和右侧详情。日程包含课程、全天安排及截止事项；月历适应窗口高度并支持键盘跨月，学期外的本地计划不会被周视图跳回学期内。实现映射、边界处理与验证入口见[计划工作区说明](../docs/electron/schedule-workspace.md)。

开发分支的侧栏品牌直接复用打包应用图标；顶栏明暗按钮与快捷操作胶囊垂直居中。全局搜索可直接在顶栏输入，结果在栏下显示，支持分词、键盘选择、中文输入法及 ⌘/Ctrl K 定位，无搜索模态弹窗。

2026-10-27 在 macOS ARM64 上验证刷新和顶栏交互。328 项业务测试和 5 组窗口测试中的 45 项检查通过，生产构建、格式与差异检查通过。窗口测试未发现渲染进程错误。该轮仅在 macOS 上运行。

</details>
