# 2026-11 原版更新同步

对照源为只读 `/Users/theself/Codx/Teachshelf` 的 `0873ec0`（2026-11-09）。2026-11-13 再次查询远程 main，仍为该提交；相对仓库保留的 `24efb2d` Swift 基线共 51 个提交。Teachshell 不与原版共享 Git 对象、远程或 worktree，不修改原生课屿应用。

## 计划与外观

- `ScheduleCursorSettings` / `ScheduleTimeCursor` → `shared/schedule-cursor.ts`、游标编辑器及周/日视图。默认细线 `#D95763`；每分钟刷新继续使用原版 JSON 值 `tenMinutes`；支持隐藏、24 px 圆框头像、启动时刻和北京时间跨日。头像由主进程解码并缩小至最长边 128 px，PNG 上限 128 KB。只保存明确提交的草稿，切库/版本变化拒绝过期保存。
- `PlanColorControl` / `TaskEditor` → 完整编辑器支持颜色、预设和 HEX，继承课程/强调色并在保存时固定。默认“新建计划”有执行时间，仍可通过单独入口创建未安排、全天和关联作业；关联作业的原有未安排语义保留。
- `ScheduleWeekSwipe` / `ScheduleWeekSlide` → 精密滚动轴锁定、1.4 倍水平位移、距离与最近速度共同判定、相邻周预渲染及合成层位移。快速反向导航从当前显示位置接续，邻页不可聚焦且裁切在课表画布内。按钮立即改变日期，不等待动效结束。关闭开关或系统减少动态效果时直接切换。
- AppKit 能获得触控板的接触/松手阶段；Chromium WheelEvent 没有这一字段。Electron 用 **100 ms 无新滚动事件**判断手势结束，不把它用于按钮或键盘等待。普通 line/page 滚轮和大步长滚动不切级。上下手势每次只切一个月/周/日层级；日视图必须从底部开始才能返回周视图，弹窗/输入控件不接收切页手势。
- `ScheduleWeekSnapshot` → 相机按钮在主进程捕获当前可见周画布并复制真实 PNG，排除右栏、拖动预览和调整边缘；不会修改选中项、资料索引或文件。使用 Electron 45 异步 ClipboardItem API，写入成功后才提示完成。
- 周卡片按高度区分紧凑标题/详情，地点可换行；计划详情及选择控制继承事件颜色。二级面板保存/取消靠右，游标面板切换样式时维持行高。
- `CoursePixelTide` → 6 px 像素呼吸画布与课程颜色，持续呼吸 12 fps、进退 30 fps。不开启特效、减少动态效果、窗口失焦/隐藏、行离开视区时不持续运行动画。开关与 `animateWeekNavigation` 直接兼容原版 JSON。

## 数据与明确排除的内容

原生 `.backup-restore.json` 等未完成事务已在上一模块加入打开/复制前后保护，包含损坏日志、缺少索引和复制中开始恢复等回归。由原版完成恢复；Electron 不解析修复或删除原版事务。

Moodle 课程、附件、作业导入、版本巡检与批量更新继续按用户要求排除。此次不恢复这些入口/IPC。教学网站隔离浏览、登录记忆与南京大学课表导入仍保留。原版的 Swift 编译器/SDK/CI 调整不直接套用到 Node/Electron；保留各平台 Electron 构建流程。

## 资料与下拉控件

- `MaterialClipboard` → 资料列表、封面右键菜单与 Cmd/Ctrl+C 均复制真实文件引用；文本输入框保留正常文字复制。macOS 使用文件 URL 和文件名 property list（已用 NSPasteboard 读取验证）；Windows 使用固定 STA PowerShell 程序调用标准 CF_HDROP，路径只经 UTF-8 stdin JSON 传递；Linux 使用文件管理器的 URI list/copied-files 格式。
- `MaterialExportController` / `exportMaterials` → 异步保存面板、流式 yazl ZIP/ZIP64 导出。单课程省略外层课程名，多课程按“课程名 [ID]”分组，保留嵌套文件夹；原版自定义顺序、UTF-8 标记、Unicode/大小写重名分配均有测试。哈希、复制和压缩不持有资料库队列，前后检查文件身份和内容。与原版直接替换不同，Electron 独占发布目标 ZIP：已有文件保持原样，要求选择新名字。
- `MaterialFolderCoverCard` / 资料选择控件 → 文件夹和资料同高封面、课程配色、两行标题、数量/缺失提示、空心选择框；文件夹选择其各级实际资料，空文件夹没有可复制/导出的资料，选择框禁用，编辑入口仍可用。
- `DropdownMenuMetrics` / `ChoiceMenu` → 按真实文本宽度适配弹层，边界限制在窗口内；选中项用强调色，去除旧勾选列。方向键只移动高亮，Enter 提交、Escape 取消、Tab 正常离开；不增加按键/点击等待。
- `withWorkspace` 在同步后同样执行调用方的资料库 guard，避免旧页面触发复制/导出等只读外部副作用。右键菜单覆盖列表/封面/键盘菜单键，并处理窗口缩小、外点和焦点恢复。

## 静默凭据恢复

`SilentKeychainAccess` / `AIConfiguration` → AI 配置与网站会话共用受限 helper，使用互相独立的 Keychain service。macOS 启动只静默读取；旧 Electron 密文经用户点击「解锁已有密钥」才解密、迁移，失败保留原配置。Windows 继续自动解密；Linux 仅显式操作访问密钥环。新旧凭据切换与设置提交协调，保存/服务应用失败清理新凭据并保留旧配置；不触碰原生课屿钥匙串。离线管理不要求密钥解锁。

## 验证边界

本机是 Apple Silicon macOS；macOS 文件剪贴板、图片剪贴板和安装版可实机验证。Windows/Linux 的原生剪贴板与精密触控板硬件未在本机实测；相同回归入口已纳入 CI，需运行对应系统验证。未触发远程 CI、push 或公开 Release。课堂网站线上登录与解析仍依赖用户学校权限和页面状态，此次没有访问真实教学账号或恢复 Moodle 导入。
