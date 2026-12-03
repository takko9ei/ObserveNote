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
