# 教学网站与更多学校课表

2026-11-28：南京大学课表已抽为内置适配器，教学网站入口统一从注册表读取。适用于 v0.3.12 之后的当前开发分支；已发布 v0.3.12 不受本地改动影响。

2026-11-30 第三阶段支持本地签名第三方课表插件的安装、更新、回滚和卸载，使用独立进程解析受权页面快照。外部插件开发、打包及权限边界见[插件 SDK 与安装说明](plugin-sdk.md)。下文的随包注册方式仍适用于内置适配器。

第二阶段已接入[插件 SDK、权限及生命周期](plugin-sdk.md)。设置 → 插件可分别启停、授权能力和域名；现有南京大学入口首次默认启用，新适配器默认停用。下列行为仍适用，网站操作同时受插件当前授权约束，入口元数据同时返回可用操作和运行会话代次。

## 内置适配器注册机制

`desktop/electron/services/website/adapters/index.ts` 是内置适配器注册入口。`nju.ts` 声明南京大学教学平台（`nju-teaching`，仅浏览）和本科课表（`nju-undergraduate-timetable`）；`registry.ts` 校验稳定 ID、精确 HTTPS 域名、入口地址、随包解析脚本和旧类型别名，创建不可变注册表。内置定义不扫描用户目录、不下载脚本；另外仅从当前资料库安装目录加载通过签名、身份与版本检查的第三方包。

主进程 `listWebsiteAdapters` 返回 ID、类型、名称、入口、说明、授权状态及登录记忆能力。`WebsiteDialog.vue` 据此生成选项与操作；`openWebsite` / `inspectWebsite` 根据注册 ID 分派，未知 ID 在打开窗口或读取脚本前被拒绝。渲染进程不能传入域名白名单或解析器路径。各适配器的窗口、导航、重定向及弹窗使用自己的注册策略；不同适配器与资料库使用不同的内存会话。

内置课表解析器仍在隔离世界仅读 DOM，返回 `encodeURIComponent(JSON.stringify(...))`，内容使用下文的统一 JSON。南京大学继续使用未经本次改写的 `scripts/timetable.js`，保留 Apache-2.0 授权与来源说明。解析器文件名必须是资源目录内的 `.js` 文件名，不能是 URL、绝对路径或带目录穿越的路径。此机制面向经过审核、随应用构建的内置代码，不把隔离世界当作不可信插件的完整安全沙箱。

兼容性约定：

- 原 `teaching` / `timetable` IPC 参数仍映射到对应南京大学适配器；现有 `teachshelf-<资料库范围>-teaching/timetable` 分区名保持不变。新适配器使用自己的稳定 ID，不能占用旧别名。
- 南京大学教学平台的登录存储、Cookie 策略、钥匙串 service 和资料库隔离保持不变；其他适配器不继承其登录记忆能力。
- 预览增加 `adapterID` 标识，仅存在于运行时。切换适配器丢弃旧预览；导入仍用主进程保存的 proposal、15 分钟期限、资料库 revision 和用户确认。
- `library.json` schema 9、学期身份与课程匹配规则不变，不给旧资料添加适配器字段，也不迁移或重写旧课表。已有计划、停调课、未知字段与离线版本历史继续由原 Repository 事务处理。
- 离线 JSON 导入不依赖注册表，跨学校 JSON 仍按原格式工作。解析器应为不同学校生成不会冲突的学期名称；境外时区和跨校身份模型尚未扩展。

## 当前保留与移除

「加号 → 连接教学网站…」保留南京大学教学平台浏览、官方网页登录及可选登录记忆；「南京大学课表」保留本科课表 DOM 读取、预览和显式导入。两类网页使用隔离会话，没有 Node.js、preload、本地文件或 MCP 权限。

Moodle 课程/附件/作业导入、课程绑定、DDL 合并、批量审核、隐藏窗口采集、下载传输与后台巡检均已移除，相关 preload 和主进程 IPC 不再存在。旧的巡检开关即使保存为开启，也不会启动任务。顶栏刷新仍只更新本地页面。

已有课程、课件、计划、真实文件、`teachingConnections`、`teachingVersion` 和未知字段保留。`resource/versions.ts` 和 `resource/legacy-teaching.ts` 只支持旧资料的离线版本读取/恢复，不访问教学网站。旧配置、下载缓存及安全存储不因清理功能而被静默删除。仓库内原生 Swift 行为参考不作删除；原生 `/Applications/课屿.app` 不改动。

登录保留的是官方教学平台会话，因此代码中仍有 `MoodleSession` Cookie 白名单；这是登录安全策略，不是导入功能。`website/scripts/login.js` 仅读取同源个人资料链接的账号 ID，不读取课程内容。

## 现在即可使用的跨学校方式

计划页「导入课表 JSON」接受下列格式。可把学校导出的课表转成此格式后离线导入；目前不直接识别任意 Excel、PDF、截图或 ICS。

可直接保存并导入[经过回归测试的示例 JSON](../../desktop/tests/fixtures/other-school-timetable.json)。例如周一单周第 3–4 节：

```json
{
  "name": "示例学校 2026 秋季",
  "courses": [{
    "name": "高等数学",
    "class_number": "MATH101",
    "teacher": "示例教师",
    "classroom": "教学楼 101",
    "weeks": [1, 3, 5, 7, 9, 11, 13, 15],
    "week_time": 1,
    "start_time": 3,
    "time_count": 1,
    "info": "单周，第 3–4 节"
  }]
}
```

- `name` 是学期身份。同名学期重新导入会更新上课时段，不能给不同学校或不同学期使用同一个名称。
- 每条 `courses` 记录代表一个时段；同一门课周一、周三上课应拆成两条，保持 `class_number` 一致。
- `week_time`：周一为 1，周日为 7；`weeks` 为实际周次数组，范围 1–60，单双周先展开。
- `start_time` 为起始节次；`time_count` 是结束节次减起始节次，**不是节数**。单节写 0，两节写 1。
- 自由时间写 `start_time: 0, time_count: 0, week_time: 0`，不会擅自补时间。
- 导入后在学期设置填写第 1 周周一、周数和该校作息时间。当前日期规则统一为 `Asia/Shanghai`，境外学校需先扩展时区模型，不能直接声称支持。

## 增加网页一键导入的开发方式

随包注册表仅包含南京大学；用户安装的有效第三方课表适配器会加入当前资料库的运行注册表。仅在地址栏换网址，既不通过所选适配器的域名校验，也无法适配不同页面结构。新增学校复用本地课表事务：

1. 收集目标学校、官方教务/认证域名、教务系统名称及版本、脱敏课表 HTML 或导出样例、节次表和学期周次规则。需要真实结构，不能仅靠一张截图猜测字段；不需要用户密码、Cookie 或认证票据。
2. 在 `electron/services/website/adapters/` 新增 `WebsiteAdapter` 定义，设置唯一 `id`、`kind: 'timetable'`、显示名称、入口 URL、`allowedHosts`、`parser`、操作说明和提示；不要设置 `legacyKind`。将定义加入 `adapters/index.ts` 的注册数组，无须修改浏览器分派、IPC 或 UI。
3. 在 `electron/services/website/scripts/` 添加仅读 DOM 的解析脚本，将该校字段转换为上面的统一 JSON，并遵守 URI 编码返回约定。脚本由既有构建步骤随包复制；来源及授权同时入库。新学期、跨校同名课程要使用不会碰撞的身份规则。若同一系统存在不同版本或定制模板，应分别测试，不能认为适配一家就支持所有学校。
4. 宿主自动提供学校选择与预览，并继续执行隔离世界、来源 URL 采样、大小限制、15 分钟预览期限、资料库 revision 检查和用户确认；最后通过 `Repository.importTimetable` 写入。
5. 添加脱敏 DOM 夹具，覆盖单/双周、分段周次、多地点、无节次、隐藏/重复表格、页面未加载、登录失效、站外跳转、重复导入及停调课保留；在 Windows/macOS/Linux 的实际 Electron 窗口测试后才列为支持。

第二学校仅作为测试夹具验证注册、脚本分派和会话隔离，不进入生产注册表，也不代表真实学校已完成适配。相关实现入口：`website/adapters/`、`website/browser.ts`、`website/scripts/timetable.js`、`main/index.ts` 的 `listWebsiteAdapters/inspectWebsite/importTimetable`、`course/timetable.ts` 及 `shared/timetable.ts`。

## 验证入口

在 `desktop/` 运行 `npm test`、`npm run build`、`node tests/website-access.e2e.mjs`、`node tests/website-login-ui.e2e.mjs`、`node tests/website-login.e2e.mjs`、`node tests/website-adapters.e2e.mjs`。新增注册表业务测试为 `tests/website-adapters.test.ts`；第二学校测试通过构造生产 `WebsiteBrowser` 的独立注册表验证，已加入源码 E2E 入口。

网站验收使用离线 HTTPS 夹具，覆盖注册元数据、未知适配器拒绝、旧 IPC 别名、登录浏览隔离、课表读取/导入、过期预览、旧资料保留、深色最小窗口和重启；不代表已用真实学校账号登录。旧版本恢复回归见 `tests/legacy-website.test.ts`。截图和临时日志放在仓库外；打包应用可用 `TEACHSHELF_EXECUTABLE` 运行 `website-access.e2e.mjs` 和 `website-login-ui.e2e.mjs`。
