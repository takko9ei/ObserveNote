# ObserveNote

个人自然观察管理平台，面向观鸟和自然观察爱好者。

记录观察到的物种、时间、地点、照片和备注；在地图上回望每一次相遇，用统计和清单整理属于自己的自然档案。

## 功能

- **观察记录**：物种、日期时间、地点（名称 + 经纬度）、数量、备注、照片
- **物种搜索**：内置日本常见鸟类等物种数据集，支持中文名 / 英文名 / 学名 / 日文名搜索与自动补全。观察表单无匹配候选时可新建并选中自定义物种
- **物种目录**：按类群筛选，查看观察次数、首见及最近日期，以及全部关联观察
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

后端启动时自动创建 `backend/data/observenote.db` 和所需表。物种表为空时自动导入 251 种物种，包括 200 种日本常见、季节性或地区性的鸟类，以及昆虫 11 种、哺乳动物、两栖及爬行动物、植物、菌类各 10 种。

已有数据库保留现有资料。如需将新增种子补入已有的数据库，在 `backend/` 内运行 `python -m app.seed`。脚本按学名和中文名跳过已有条目。

在第二个终端启动前端（http://localhost:5173）：

```bash
cd frontend
npm ci
npm run dev
```

Vite 会把 `/api` 请求代理到 `localhost:8000`。也可以先在前端目录运行 `npm run build`，再启动后端，由 FastAPI 在 8000 端口同时提供网页和 API。

## 出行与生命清单

在「出行」中新建一次出行，再从出行详情直接新建观察，或在观察的新建和编辑表单中选择「所属出行」。删除出行会解除其所有观察的归属，原有观察仍可在观察列表中查看。

「生命清单」根据全部观察自动汇总物种，按首见时间从早到晚显示首见日期、观察次数和最近日期。点击物种名称可查看该物种的全部观察。

## 开发计划

见 [docs/PLAN.md](docs/PLAN.md)。
