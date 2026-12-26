# 南京大学本科课表解析器

桌面端只维护 [timetable.js](../../desktop/electron/services/website/scripts/timetable.js) 一份解析器。开发、生产构建和离线回归都读取这个文件。来源、修改记录与授权见同目录的 [NOTICE](../../desktop/electron/services/website/scripts/NOTICE.txt) 和 [Apache-2.0 许可证](../../desktop/electron/services/website/scripts/LICENSE-APACHE-2.0.txt)。仅在官方本科课表地址执行，不发起网络请求，也不读取账号、密码或 Cookie。

[本科课表示例](../../desktop/tests/fixtures/Sample-undergraduate.json) 是人工编写的测试数据。可在计划页导入 JSON，离线体验预览、导入与重复导入。参见[使用指南](../usage.md)与[内置适配器](school-timetable-adapters.md)。

解析结果遵循 ZIP 中原字段：`weeks`、`week_time`、`start_time`、`time_count`。其中 `time_count` 是末节与首节编号的差值，单节课为 0。`warnings` 是本项目新增的预览诊断字段。无法识别星期的时段跳过并显示警告；自由时间保留到「待安排」，不推断上课日期；缺少周次的自由时间不会自动补造周次。

学校网页变更可能影响解析。在 `desktop/` 运行 `npm test`，或用 `node --experimental-strip-types --test tests/nju-parser.test.ts` 单独检查解析器。测试使用模拟 DOM，导入前仍需人工预览确认。

表格定位会排除外层布局、冻结操作列及通过自身或祖先 CSS/`hidden`/`aria-hidden` 隐藏的副本，只读取各表自身行列。内容完全相同（仅空白不同）的课表副本会合并；不同周次、教室与时段不会合并。仍有多份不同的可见列表时，返回 `{name,courses:[],warnings:[],tables:[{id,rowCount,preview}]}` 交给界面选择。界面通过解析器词法变量 `teachshelfSelectedTableID` 传回选择；ID 由规范化行内容生成，与 DOM 序号无关，内容变化使旧选择失效。
