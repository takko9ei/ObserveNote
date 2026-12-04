# ObserveNote 维护计划

v1.0 交付（2026-12-03）后转入长期维护。本文件是维护期的单一事实源：宪章、审计轮换、改进待办（backlog）与每轮记录入口（详细过程记于 docs/DEVLOG.md）。

## 维护宪章

- **稳定性优先**：不破坏已有功能与 API 兼容；每轮改动必须全量测试（后端 pytest、前端 vitest + build）全绿才 push。
- **数据安全优先**：运行库 `backend/data/observenote.db` 与 `backend/uploads/` 是用户数据，只许只读检查；一切测试用临时库；恢复/导入类改动必须先有回归测试。破坏性操作（清库、批量删）禁止。
- **只修真实问题**：不为制造记录而改代码，不盲目加功能。每项改进必须能写清「问题是什么、证据在哪、修完如何验证」。
- **记录完整**：每轮工作在 DEVLOG 记一笔（做了什么、证据、测试结果、遗留），commit 信息对应 backlog 编号。

## 审计轮换（每轮选 1–2 个面深挖，用证据说话）

1. 数据安全：备份/恢复/导入的边界与失败路径、上传校验、路径处理。
2. 前端体验：API 失败时的错误提示、加载/空状态、表单校验反馈、移动端细节。
3. 可访问性：表单 label、图片 alt、焦点可见性、对比度。
4. 性能与查询：列表分页、潜在 N+1、照片墙加载、种子/搜索响应。
5. 代码与测试：覆盖空白（错误分支、冲突路径）、重复代码、弃用警告清理。
6. 文档与运行：README 与实际一致性、依赖版本与安全公告、启动脚本健壮性。

## Backlog（2026-12-03 首轮审计后建立，按优先级）

| 编号 | 事项 | 证据/说明 | 状态 |
|---|---|---|---|
| M-01 | 数据自动快照：应用启动时（或每日首次启动）把 SQLite 库复制到 `backend/data/snapshots/`，保留最近 7 份 | 现仅有手动备份；误删/误恢复无兜底。与「保护用户数据」目标直接相关，小范围、低风险 | 已完成（2026-12-04 00:20 PM 验收通过，提交 5a3205d：pytest 56、vitest 41、build 通过；生产冒烟快照真实落盘且与运行库一致、integrity ok、同日二次启动不重复） |
| M-02 | 前端 API 失败提示审计：逐页检查请求失败时的 UI 反馈（列表页、详情页、表单提交、照片上传、导入恢复），静默失败处补统一的错误提示组件 | 2026-12-04 01:44 PM 审计取证完成：已覆盖——全部加载页与写操作失败时均有 role="alert" 提示；真实问题 3 项：F1 加载失败无重试入口（全站无「重试」按钮，实测统计/观察页 API 404 时 DOM 仅一行错误文本）、F2 导出下载静默失败（裸 a[download]，后端不可用时下到 404 HTML 文件）、F3 地点联想失败静默（reject 直接当无候选，与 SpeciesPicker 不一致）。有意保留：重复检查失败当无重复（辅助警告不阻塞保存）、OSM 瓦片失败灰底（第三方局限） | 已完成（2026-12-04 03:14 PM 验收通过，提交 a5b4228：pytest 56、vitest 47、build 通过；diff 审查：useRequest 加 retry（attempt 计数 + AbortController）、Status 渲染「重试」按钮、导出改 fetch+blob 失败时 role="alert" 显示错误、地点联想失败显示提示；生产冒烟 / 200、/api/stats 200、构建产物含「重试」；运行库只读核查物种 251/观察 0，未动用户数据） |
| M-03 | 恢复/导入边界测试补强：ZIP 缺文件、JSON 版本字段异常、CSV 错误行报告等失败路径的回归覆盖盘点 | 2026-12-04 03:14 PM 取证审计完成：20 个探针（hidden_files/m03-probe.py）实测全部失败分支，行为全部正确——ZIP 缺 backup.json/损坏/截断 → 400、非法 JSON → 400、重复编号/悬空引用/count 溢出 → 400、ZIP 缺照片/路径穿越/非法扩展名/路径冲突/原图=缩略图 → 跳过且无残留文件、CSV 非 UTF-8/错表头 → 400、畸形行/列数不符/两名皆空/count 越界 → 失败行且后续行继续导入。真实缺口是回归覆盖：现有仅 4 个数据传输用例，20 个分支无测试。另：备份格式无 version 字段，含 version: 999 的备份被 pydantic 静默接受并正常恢复，属既定行为（无版本概念，跨版本守卫不在本轮范围），不是缺陷 | 已完成（2026-12-04 03:29 PM 验收通过，提交 faf884a：仅 tests/test_api.py +273 行与 DEVLOG +35 行，零业务代码改动；20 个探针全部落为回归测试（21 个实例，P19 按格式参数化）；pytest 77、vitest 47、build 全绿，PM 独立复跑一致；DEVLOG 已记 P19 结论） |
| M-04 | pytest 的 TestClient/httpx 弃用警告清理 | 最终验收记录在案；小修，顺手轮处理。2026-12-04 04:44 PM 取证完成：警告来自 starlette 1.10.0 testclient 优先 import httpx2、回退 httpx 时发出的 StarletteDeprecationWarning；仓库内无代码直接 import httpx。PM 预验证：全新 venv 按 httpx2>=2,<3 安装后 pytest 77 passed、0 warnings，修复路径可行 | 已完成（2026-12-04 04:52 PM 验收通过，提交 e4b218a：requirements.txt httpx>=0.27,<1 → httpx2>=2,<3 + DEVLOG 记录；PM 独立复核 pytest 77 passed、0 warnings、vitest 47 passed、build 通过；运行库只读核查物种 251/观察 0、integrity ok，未动用户数据） |
| M-06 | Pillow 安全更新：`pillow>=12,<13` → `pillow>=13,<14`（pip-audit：12.3.0 有 40 余条已知漏洞，全部在 13.0.0 修复；应用用 Pillow 解码用户上传图片，JPEG/PNG 解码路径可达） | 2026-12-04 09:29 PM 取证完成：全新 clone 预验证——全新 venv 装 pillow 13.0.0 + pillow-heif 1.8.1 正常，就地升级后 pytest 77 全过（含 HEIC 测试）；npm 侧 OSV 全部 clean；`npm audit` 因本机 registry 策略被拒未能执行 | 已完成（2026-12-04 09:35 PM 验收通过，提交 37f52f2：requirements.txt 仅一行 + DEVLOG；PM 独立验收：pytest 77 passed（-W error，0 warnings）、vitest 48 passed、build 通过；pip-audit -r requirements 0 漏洞；生产冒烟 JPEG 上传生成 400×300 WebP 缩略图、原图可取；运行库只读核查物种 251/观察 0、integrity ok，未动用户数据） |
| M-07 | README 补测试说明：全文无 pytest/vitest 指令，仅一处 `npm run dev` | 2026-12-04 09:29 PM 取证：README 事实核对全部通过（种子 251、照片规格、年报范围、快照规则、PLAN 链接），唯一缺口是缺测试一节 | 已完成（2026-12-04 09:30 PM 直接提交：README 新增「测试」一节；pytest 77、vitest 48、build 通过） |
| M-05 | 可访问性走查：表单 label 关联、照片 alt、主题切换按钮 aria | 2026-12-04 06:14 PM 取证审计完成：10 页浏览器实测全部通过——0 无名控件、0 缺 alt 图片、0 无名按钮/链接、每页唯一 H1、标题层级正常、lang="zh-CN"、18 组对比度全部 ≥ 4.5（WCAG AA）、Tab 走查焦点均有 2px solid outline、Leaflet 缩放/弹窗关闭按钮均有 aria-label、地图容器 tabindex=0。唯一真实问题：SpeciesPicker 在焦点位于候选按钮时按 Escape 无法关闭列表（根因：Escape 处理里 focus 回输入框触发 onFocus 又把 open 置回 true；LocationPicker 因 close() 清空结果而免疫）。探针：hidden_files/m05-probe.py、m05-escape-repro.py（临时实例+临时库，运行库未动） | 已完成（2026-12-04 06:26 PM 验收通过，提交 eda578d：pytest 77、vitest 48、build 通过；diff 审查：SpeciesPicker 加 restoringFocusAfterEscape 标志（Escape 焦点恢复期间跳过 onFocus 重开）+ App.test.tsx 新增 Escape 回归测试 + DEVLOG 记录；浏览器复现探针验证通过——Escape 后列表为 0、焦点回输入框；运行库只读核查物种 251/观察 0、integrity ok，未动用户数据） |
| M-09 | 路由切换焦点管理 + 跳过链接 + 各页标题：SPA 路由切换后焦点滞留导航链接、document.title 全站恒为 ObserveNote、header 前无跳过链接（Tab 走查 12 次才进 main） | 2026-12-04 15:14 PM 取证审计完成（审计轮换第 3 面「可访问性」第二轮）：临时实例（/tmp/a11y2-check，临时库，运行库未动）+ Playwright 无头 Chromium，探针 hidden_files/a11y2-probe.py、a11y2-server.py。实测：/species 下滚 1500px 后点「地图」，scrollY 回 0 但焦点仍在「地图」导航链接上；键盘 Enter 导航同样焦点滞留；8 条路由 document.title 全部恒为 ObserveNote；h1/main 均无 tabindex；全站无跳过链接，Tab 走查品牌→主题选择→9 个导航链接共 12 次才进 main。修复方向：路由切换时把焦点移到 h1（tabIndex=-1）并按路由设 document.title（如「地图 · ObserveNote」），header 首位加「跳到主要内容」跳过链接；附 vitest 回归测试。另：nessie-pet 的 Codex（r3-sprite）在跑中，按全局单 Codex 规则本轮不派发，M-09 留待下一轮派发 | 进行中（2026-12-04 16:44 PM 派发修复轮：工单 hidden_files/ticket-m09.md，Codex session 01a24004-0e81-7710-a04d-ed34f8aba554，日志 codex-m09.log，background exec 派发，派发后 ps + 日志增长核实存活） |
| M-08 | 后端回归覆盖补强：把审计探针转为正式测试（零业务代码改动） | 2026-12-04 10:44 PM 取证审计完成（审计轮换第 5 面「代码与测试」）：`pytest --cov=app` 覆盖率 97%（998 行语句，26 行未覆盖）；18 个探针（hidden_files/m08-probe.py，临时库/临时上传目录，运行库未动）实测全部行为待验证的未覆盖分支——调色板+透明/LA 模式 PNG 缩略图、恢复时孤儿文件冲突跳过与内容一致复用、CSV 表头畸形/空行/复用已有 Trip、说明数超限、重复检查空地点与极端日期、favicon 重定向与 SPA 非 HTML 404、快照 symlink 警告、恢复中途损坏清理+DB 回滚、null 字节路径、目标路径被目录占用——**18/18 行为正确，无真实缺陷**。前端人工核对：`src/` 各模块均有测试覆盖（main.tsx/styles.css 除外，属可接受缺口）。真实缺口仅为回归覆盖 | 已完成（2026-12-04 11:04 PM 验收通过，提交 cd223bc：仅 tests/test_api.py +260 行、tests/test_snapshots.py +15 行、DEVLOG +11 行，零业务代码改动；PM 独立验收：pytest 96 passed（-W error，0 warnings）、行覆盖率 99.7%（995/998，仅剩 seed.py:23-25 CLI 入口）、vitest 48 passed、build 通过；P3 另测孤儿文件末尾多字节情况，P11/P12 无 dist 时自动跳过；运行库只读核查物种 251/观察 0、integrity ok，未动用户数据） |

已核实无问题（勿重复投入）：照片上传校验（解码白名单 + 10MB 上限 + EXIF 方向）、ZIP 恢复事务与路径冲突处理（2026-12-03 实测恢复后文件可取）、.gitignore 对 db/uploads 的排除、8 路由双视口渲染。路由切换回顶与原生校验焦点（2026-12-04 15:14 PM 审计，探针 hidden_files/a11y2-probe.py，临时实例+临时库，运行库未动）：路由切换后 scrollY 1500→0 自动回顶、无需修复；新建观察表单留空地点提交时浏览器原生校验正确把焦点移到 location_name（valueMissing=true）；运行期全站零 transition/animation，prefers-reduced-motion 无需处理。未通过项已立项 M-09（焦点滞留导航链接、标题恒定、无跳过链接）。EXIF 与上传文件名（2026-12-04 12:14 PM 审计，探针 hidden_files/exif-probe.py，临时库/临时上传目录，运行库未动）：9/9 通过——JPEG/PNG/WebP 原图字节原样落盘、完整 EXIF（含 GPS、Orientation、描述）保留并可经 /uploads/ 取回；缩略图重编码为 WebP、EXIF 项数为 0、Orientation 6 的 800x600 原图缩略图正确转置为 300x400；HEIC 经 Pillow 转存 JPEG 时 save 未传 exif 参数、按构造去 EXIF（无含 EXIF 的 HEIC 样本可实测，属代码阅读证据）；上传文件名 `../../evil.jpg`、`a/b/c.jpg`、`..\evil.jpg` 均被 uuid hex 文件名替代、无文件逃出 uploads 目录。结论：单用户个人应用、无分享/公开服务，原图保留 EXIF 是个人档案的合理行为（摄影者需要 EXIF），不立项；缩略图去 EXIF 且方向正确。性能与查询（2026-12-04 07:44 PM 审计，探针 hidden_files/perf-probe.py）：临时库 2000 条观察/500 张照片/251 物种下，全部接口 1–6 条 SQL、无 N+1（列表均为 count + 1 条分页查询，物种列表为单条相关子查询），响应 8–68ms，地图全量拉取 2000 条 20 页共 225ms；物种数增至 551 后全量列表 106KB/18ms；照片墙用缩略图 + loading="lazy" + 20 条分页；构建产物 JS 462KB（gzip 142KB）。理论上无上限的 /api/species 全量与 /api/species/{id} 观察列表在个人规模下无实际影响，不立项。代码与测试（2026-12-04 10:44 PM 审计，探针 hidden_files/m08-probe.py）：18 个探针全部通过——调色板+透明/LA 模式 PNG 缩略图正常（WebP、RGBA）、恢复时孤儿文件冲突跳过且不覆盖/内容一致复用、CSV 表头畸形 400/空行跳过/复用已有 Trip、说明数超照片数 400、重复检查空地点返回 []/极端日期 422、favicon 307 重定向与 SPA 非 HTML 404 透传、快照 symlink 目录警告并继续、恢复中途 ZIP 条目损坏返回 400 且已建照片文件被清理、DB 回滚无残留、null 字节照片路径安全跳过、目标路径被目录占用安全跳过；行为全部正确，缺口仅为回归覆盖，已立项 M-08。可接受缺口：seed.py CLI 入口 main()、stats.tokyo_now 本体（测试替身所致，M-08 P18 补一行单测）。移动端（2026-12-04 13:44 PM 审计，探针 hidden_files/mobile-probe.py、mobile-probe2.py）：临时实例 390×844 视口实测 10 页全部无横向溢出、viewport 正确、每页唯一 H1；M-02 回归在移动端真实生效——统计接口失败时 role="alert" +「重试」按钮、点击重试后恢复，导出失败时 role="alert" 提示且恢复后再次导出正常；新建表单物种联想输入「麻雀」出 2 候选、点击可选中；地图缩放按钮 44×44、标记弹窗正常。小于 24px 的可点目标仅两处：行内地点链接高 22px（WCAG 行内例外）、Leaflet 自带署名链接（第三方控件），均不立项。探针初版两处写法失误已修正（导出路由应为 /api/export/*、候选列表为 ul[aria-label="候选物种"]），结论以补测为准。

## 节奏

- 维护窗口：2026-12-03 23:04 → 2026-12-04 23:04（Li 指示的 1 天试点），每 1–2 小时一轮。
- 每轮：读本文件与台账 → 取证审计或推进 backlog 一项 → Codex 实现（effort low）→ PM 独立验收（测试 + 冒烟 + diff 审查）→ push 并记 DEVLOG。
- 窗口结束：汇总维护报告（完成项、验证证据、剩余 backlog 与建议），决定是否续期由 Li 定。
