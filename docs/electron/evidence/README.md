# 历史验收证据 / Historical verification evidence

这些文件记录各版本当时的测试、构建与安装结果，不代表当前版本已通过相同验收。

2026-12-07 对公开记录中的本机路径进行了脱敏。`<repository>`、`<reference-repository>`、`<home>`、`<temporary-directory>` 和 `<application-backup>` 是路径占位符，不能直接作为运行命令或文件定位依据。测试结论、版本、源提交、产物校验值及其他非路径字段保持原值；部分字符串内的构建路径也已替换。

These files preserve historical verification results. Local paths were redacted on 2026-12-07 using the placeholders above. Test results, versions, source commits, artifact checksums and other non-path fields retain their original values. Paths embedded in log strings may also be redacted. These records do not certify the current release.

后续公开验收证据前，应移除个人目录、临时目录标识和私人工作约定；原始日志保留在本地，不纳入版本控制。
