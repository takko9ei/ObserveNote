# 开发日志

## 2026-12-03 · S1 骨架与核心记录

- 搭建 FastAPI、SQLAlchemy 和 SQLite 后端，实现观察记录的创建、分页列表、详情、更新和删除。物种 API 提供列表与详情，支持按中文名、英文名和学名模糊搜索。
- 加入 20 种日本常见鸟类作为种子数据。应用启动时在物种表为空的情况下自动导入，重复导入会跳过已有记录。
- 搭建 React、Vite 和 TypeScript 前端，提供观察列表、观察新建和编辑表单、观察详情三个页面。开发模式下 Vite 将 `/api` 代理到 `localhost:8000`。README 记录了启动与构建方式。

### 验证

- 后端 `.venv/bin/pytest -q` 通过 12 项，另有 1 条 TestClient 使用 httpx 的弃用警告。
- 前端 `npm test` 通过 1 项，`npm run build` 通过 TypeScript 检查和 Vite 构建。
- PM 已冒烟验证首页、API 文档、物种搜索及观察记录创建与列表接口。

### 已知问题与遗留

- `backend/app/seed.py` 已改用 `insert(Species.__table__)`，修复原写法返回的 `IteratorResult` 缺少 `rowcount` 的问题。
- 当前环境未安装 Playwright，浏览器端到端冒烟留到 S8。

## 2026-12-03 · S2 物种系统

- 种子扩充至 251 种，包括 200 种日本常见、季节性或地区性的鸟类，以及 11 种昆虫和各 10 种哺乳动物、两栖及爬行动物、植物、菌类。鸟类以日本观测频率和季节分布为选种参考，新增中英日名称及学名按 eBird 物种代码对照。保留 S1 种子条目。启动仅在物种表为空时导入，已有数据库可手动运行幂等种子脚本补齐。[BirdTab 日本名录](https://birdtab.app/birds/japan) · [eBird 多语言鸟名](https://support.ebird.org/en/support/solutions/articles/48000804865-bird-names-in-ebird) · [eBird 物种名录 CSV](https://api.ebird.org/v2/ref/taxonomy/ebird?fmt=csv&cat=species)
- 物种列表 API 支持中英日及学名模糊搜索、类群过滤和 limit，按中文名和编号排序并返回观察次数。自定义物种的学名与中文名同时重复时返回 HTTP 409，由数据库唯一约束保障。详情返回全部观察摘要，按时间从新到旧排列，并返回 UTC 首见及最近时间。
- 观察新建和编辑表单使用自动补全，无候选时可就地创建并选中自定义物种。物种目录支持关键词和类群筛选，详情可查看关联观察并跳转记录。

### 验证

- 后端 pytest 17 项通过，保留 S1 的 TestClient/httpx 弃用警告。
- 前端 Vitest 4 项通过，生产构建 1 次成功，包含 TypeScript 检查及 Vite 构建。测试覆盖日文候选、自定义物种创建并保存观察、物种筛选及详情。
- 种子 JSON 可解析，251 个学名唯一。后端测试验证各类群数量、重复导入和已有数据保护。

### 已知问题与遗留

- 浏览器端到端走查沿用 S1 记录，留到 S8。S2 的交互验证使用 Vitest，API 验证使用 FastAPI TestClient。
