# Third-party notices / 第三方声明

第三方内容保留原作者版权、许可证及 NOTICE，不因本仓库的 MPL-2.0 或 SDK 的 MIT 声明而重新授权。

Third-party content retains its original copyright, license and notices. The application and SDK licenses do not relicense that content.

| 内容 / Component | 来源及许可 / Source and license |
| --- | --- |
| 南京大学本科课表解析器及相关上游导入资源 / NJU undergraduate timetable parser and upstream import resources | [Nan-Na / NJU-Class-Shedule-Flutter](https://github.com/WheretoSleepinNJU/NJU-Class-Shedule-Flutter), WheretoSleepinNJU and contributors; Apache-2.0. Preserve [resource NOTICE](Resources/Timetable/NOTICE.txt), [Apache license](Resources/Timetable/LICENSE-APACHE-2.0.txt) and the [Electron copy's NOTICE](desktop/electron/services/website/scripts/NOTICE.txt). |
| Lucide 图标 / Icons | [Lucide](https://lucide.dev/); ISC, with upstream Feather attribution retained in the package's LICENSE. |
| Vue、Pinia、Zod、Chokidar、proper-lockfile、yazl 等 npm 依赖 / npm dependencies | Licenses and copyright belong to their respective authors. Exact installed versions are locked in `desktop/package-lock.json`; build output includes their unmodified license texts and an inventory. |
| Electron、Chromium 及运行时组件 / Runtime components | Preserve Electron's license and Chromium's third-party notices supplied with the runtime, including `LICENSE.electron.txt` / `LICENSES.chromium.html` where packaged. |

`desktop/electron/services/website/scripts/timetable.js` 与 `Resources/Timetable/njubksjw2.js` 的 Apache-2.0 许可头、完整许可证及修改说明保持原样。原生导入参考的来源说明同见上述 NOTICE。

构建生成 `dist-electron/licenses/dependencies.json` 与 `dependencies/` 下的逐包许可文本；这份清单覆盖已安装的生产依赖，可能包含未实际进入最终 bundle 的包。构建工具的许可证仍随其原包保留，不将它们笼统归为主程序许可证。

Builds generate a per-package inventory and unmodified license texts for installed production dependencies. This inventory may include packages not present in the final bundle. Build tools keep their own upstream licenses as well.
