# 教学网站与更多学校课表

2026-10-31，适用于 v0.3.12 之后的当前开发分支；已发布 v0.3.12 不受本地改动影响。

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

当前网页解析仅支持南京大学本科教务。仅在地址栏换网址，既不通过主进程域名校验，也无法适配不同页面结构。建议按学校增加适配器，复用本地课表事务：

1. 收集目标学校、官方教务/认证域名、教务系统名称及版本、脱敏课表 HTML 或导出样例、节次表和学期周次规则。需要真实结构，不能仅靠一张截图猜测字段；不需要用户密码、Cookie 或认证票据。
2. 在主进程定义适配器注册表：稳定 ID、显示名称、入口 URL、允许的精确 HTTPS 教务和认证域名、解析器资源路径。导航与重定向继续走域名校验，会话按学校和资料库隔离。网页只能选择已注册的适配器，不能传入任意 JS 执行。
3. 在 `electron/services/website/scripts/` 添加仅读 DOM 的解析脚本，将该校字段转换为上面的统一 JSON；新学期、跨校同名课程要使用不会碰撞的身份规则。若同一系统存在不同版本或定制模板，应分别测试，不能认为适配一家就支持所有学校。
4. 调整 `WebsiteBrowser.inspect` 与 `WebsiteDialog.vue` 的学校选择和预览。继续使用隔离世界、来源 URL 采样、大小限制、15 分钟预览期限、资料库 revision 检查和用户确认；最后通过 `Repository.importTimetable` 写入。
5. 添加脱敏 DOM 夹具，覆盖单/双周、分段周次、多地点、无节次、隐藏/重复表格、页面未加载、登录失效、站外跳转、重复导入及停调课保留；在 Windows/macOS/Linux 的实际 Electron 窗口测试后才列为支持。

本次只清理 Moodle 导入并保留现有课表能力，没有虚构其他学校已完成适配。相关实现入口：`website/browser.ts`、`website/scripts/timetable.js`、`main/index.ts` 的 `inspectWebsite/importTimetable`、`course/timetable.ts` 及 `shared/timetable.ts`。

## 验证入口

在 `desktop/` 运行 `npm test`、`npm run build`、`node tests/website-access.e2e.mjs`、`node tests/website-login-ui.e2e.mjs`。网站验收使用离线 HTTPS 夹具，覆盖移除入口、登录浏览隔离、课表读取/导入、过期预览、旧资料保留、深色最小窗口和重启；不代表已用真实学校账号登录。旧版本恢复回归见 `tests/legacy-website.test.ts`。
