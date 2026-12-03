# ObserveNote

个人自然观察管理平台，面向观鸟和自然观察爱好者。

记录观察到的物种、时间、地点、照片和备注；在地图上回望每一次相遇，用统计和清单整理属于自己的自然档案。

## 功能

- **观察记录**：物种、日期时间、地点（名称 + 经纬度）、数量、备注、照片
- **物种搜索**：内置日本常见鸟类等物种数据集，支持中文名 / 英文名 / 学名搜索与自动补全，也可添加自定义物种
- **地图展示**：基于 OpenStreetMap 的地图视图，观察点一目了然，表单内可点选位置
- **数据统计**：总数、按月趋势、类群分布、常见物种与地点排行
- **观察清单**：按一次出门（Trip）整理清单，自动生成生命清单（Life List）
- **导入导出**：CSV / JSON 导出、CSV 导入、完整备份与恢复

界面为简体中文，简洁、自然、现代，电脑与手机均可舒适使用。不依赖任何付费 API。

## 技术栈

- 后端：FastAPI + SQLAlchemy + SQLite（零配置）
- 前端：React + Vite + TypeScript，地图使用 Leaflet + OpenStreetMap
- 照片存储在本地 `uploads/` 目录

## 运行方式

需要 Python 3.11+ 和 Node.js 20+。从仓库根目录打开两个终端。

在第一个终端启动后端（http://localhost:8000，API 文档在 `/docs`）：

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload --host localhost --port 8000
```

后端启动时自动创建 `backend/data/observenote.db` 和所需表。物种表为空时自动导入 20 种日本常见鸟类。

在第二个终端启动前端（http://localhost:5173）：

```bash
cd frontend
npm ci
npm run dev
```

Vite 会把 `/api` 请求代理到 `localhost:8000`。也可以先在前端目录运行 `npm run build`，再启动后端，由 FastAPI 在 8000 端口同时提供网页和 API。

## 开发计划

见 [docs/PLAN.md](docs/PLAN.md)。
