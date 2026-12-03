# ObserveNote 开发计划

本文件是开发的单一事实源。项目经理由 Nessie 担任，开发由 Codex 按切片推进，每个切片验收（测试全绿 + 功能冒烟）后才进入下一片。

## 产品定义

- 单用户个人自然观察日志。鸟类为第一公民，同时支持昆虫、哺乳、两栖爬行、植物、菌类等类群。
- 核心实体：
  - **Species** 物种：类群 group、中文名 name_zh、英文名 name_en、学名 scientific_name、日文名 name_ja（可选）、备注 notes、是否自定义 is_custom
  - **Observation** 观察：物种 species_id、日期时间 observed_at、地点名 location_name、纬度 latitude、经度 longitude、数量 count、备注 notes、所属 trip_id（可选）
  - **Trip** 出行/清单：名称 title、日期 date、地点名 location_name、备注 notes
  - **Photo** 照片：观察 observation_id、文件路径 file_path、缩略图 thumb_path、说明 caption
- 非目标：账号与多用户、社交、AI 识别、付费 API、原生 App。

## 技术约定

- 后端 `backend/`：FastAPI + SQLAlchemy 2.x + SQLite（`backend/data/observenote.db`），API 前缀 `/api`，Pydantic 校验，pytest 测试放 `backend/tests/`。
- 前端 `frontend/`：React + Vite + TypeScript，React Router，Leaflet（react-leaflet 或原生 leaflet，二选一保持一致），样式用 CSS Modules 或普通 CSS 文件，不引入重型 UI 框架。图表优先手写 SVG 组件。
- 照片上传到 `backend/uploads/`，Pillow 生成最长边 400px 缩略图到 `backend/uploads/thumbs/`。
- 物种种子：`backend/data/species_seed.json`，启动或脚本幂等导入（按学名+中文名去重）。
- 生产形态：`npm run build` 产物由 FastAPI 在 `/` 静态托管（`frontend/dist` 存在时启用），一条 uvicorn 命令跑全站。
- UI 语言：简体中文。物种名同时展示中文名、英文名、学名。
- 设计：纸白底（#FAF9F5 一类）、深绿主色（#2F5D3A 一类）、圆角卡片克制使用、移动优先响应式（底部导航或汉堡菜单由实现定，保持一致）。

## 切片

- **S1 骨架与核心记录**：仓库结构；后端模型（Species/Observation 先行）与观察 CRUD + 物种列表 API；前端壳（布局导航、观察列表页、观察新建/编辑表单、观察详情）；种子最小集（约 20 种示例鸟）；pytest/vitest 基线；README 开发模式可跑通。
- **S2 物种系统**：种子扩充到日本常见鸟类约 200 种 + 其他类群各 10–20 种；物种搜索 API（中/英/学名/日文模糊匹配）与表单自动补全；自定义物种新建；物种列表页与物种详情页（该物种全部观察、首见/最近日期）。
- **S3 地图**：地图页（全部观察标记、点击弹窗摘要、按类群着色）；观察表单内地图选点（点击设经纬度，可拖动）；列表页按地点名筛选。
- **S4 Trip 与清单**：Trip 模型与 API；观察表单可选所属 Trip；Trip 列表与详情（清单视图：物种、数量、时间）；生命清单页（物种总表、首见日期、观察次数）。
- **S5 统计**：仪表盘首页（总数、本年/本月数、物种数、地点数）；按月柱状图（近 12 个月）；类群分布；Top 10 物种与地点；最近 10 条记录。
- **S6 照片**：观察多图上传（jpg/png/webp，单张 ≤10MB）、缩略图生成、详情页画廊、照片删除、照片墙页（全部照片网格）。
- **S7 导入导出**：导出 CSV（观察全字段）与 JSON（全量备份）；CSV 导入（约定列名，逐行校验，返回成功/失败报告，物种按名匹配或自动创建为自定义）；JSON 备份恢复。
- **S8 打磨与交付**：列表筛选完善（类群/日期范围/关键词）、空状态与错误提示、移动端走查修复、演示数据脚本 `scripts/seed_demo.py`、测试补强、README 定稿（生产运行方式）、v1.0 tag。
- **S9+ 增强池**：深色模式、清单打印视图、重复记录提示、常用地点库、年份报告页。

## 质量门

每个切片：后端 `pytest` 全绿；前端 `npm run build`（含 tsc）通过、已有 vitest 通过；新功能有相应测试；commit 信息说明切片与内容。切片完成即直接 push 到 main（Li 2026-12-03 指示），PM 事后验收，问题以修复轮跟进。
