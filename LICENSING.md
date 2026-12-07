# Licensing / 许可证范围

**主程序采用 MPL-2.0，独立插件 SDK 采用 MIT，第三方资源保留原有许可证。**

**The application is licensed under MPL-2.0, the standalone plugin SDK under MIT, and third-party resources retain their original licenses.**

| 范围 / Scope | 许可证 / License |
| --- | --- |
| 本仓库自行开发的主程序、工具、文档及未另行注明的第一方文件 / First-party application, tools, documentation and otherwise unmarked first-party files | [MPL-2.0](LICENSE) |
| `desktop/plugin-sdk/` 全目录，包括接口、校验函数和示例 / Entire standalone SDK directory, including contracts, helpers and examples | [MIT](desktop/plugin-sdk/LICENSE) |
| 外部来源的代码、字体、图标、解析器、运行时和依赖 / Third-party code, fonts, icons, parsers, runtimes and dependencies | 各自原有许可证及声明 / Their own licenses and notices; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) |

主程序的适用声明 / Application source notice:

> This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.

本目录声明用于未逐文件放置许可头的第一方文件；SDK 和第三方文件按上表及就近声明处理。已有版权、来源、NOTICE 和许可头继续保留，不被本声明替代。原版 Teachshelf Swift 项目不纳入本仓库；本地忽略的参考副本及外部参考项目不在本许可声明范围内，保留其原有声明。

This directory-level notice applies to first-party files without individual license headers. The SDK and third-party files follow the exceptions above and their local notices. Existing copyright, attribution, NOTICE files and license headers remain in effect. The original Teachshelf Swift project is not tracked in this repository; ignored local copies and external reference projects are outside this licensing scope and retain their original notices.

应用构建会将主程序许可证、SDK 许可证、第三方声明及已安装生产依赖的许可文本收集到 `dist-electron/licenses/`，随应用打包。对应源代码可从 [GitHub](https://github.com/itsuki689/Teachshell) 获取；包内 `source.json` 记录构建的确切提交与源代码链接。

Builds include these notices and installed production dependency licenses in `dist-electron/licenses/`. Corresponding source is available on [GitHub](https://github.com/itsuki689/Teachshell); the bundled `source.json` identifies the exact source commit.

许可原文：[Mozilla MPL-2.0](https://www.mozilla.org/MPL/2.0/) · [MIT](https://opensource.org/license/mit)。
