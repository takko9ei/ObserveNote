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
- 照片原图存储在 `backend/uploads/`，最长边不超过 400px 的缩略图存储在 `backend/uploads/thumbs/`

## 开发模式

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

Vite 会把 `/api` 和 `/uploads` 请求代理到 `localhost:8000`。

## 生产运行

从仓库根目录安装依赖并构建前端。

```bash
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
```

同样在仓库根目录运行这条命令启动全站。

```bash
backend/.venv/bin/python -m uvicorn --app-dir backend app.main:app --host 127.0.0.1 --port 8000
```

打开 http://127.0.0.1:8000。FastAPI 从 `frontend/dist/` 托管网页，并在同一端口提供 `/api`、`/uploads` 和 `/docs`。

## 演示数据

安装后端依赖后，从仓库根目录运行：

```bash
backend/.venv/bin/python scripts/seed_demo.py
```

脚本在默认数据库中添加 3 次演示出行和 9 条跨月观察，包含多个类群、地图坐标和 3 张由 Pillow 生成的占位图。重复运行会跳过已有演示条目，保留现有数据，并补齐缺失的演示图片文件。如需使用独立的数据库和图片目录，可指定 `--database` 和 `--uploads`。

## 观察筛选

关键词、地点名、类群和日期范围可组合使用。起止日期可只填一项，含所选当天。列表日期与筛选统一使用日本时间（Asia/Tokyo），翻页保留所有筛选条件。

## 重复记录提示

新建或编辑观察时，填写物种、日期时间和地点名后，表单会检查是否已有同一物种、同一日本日历日（Asia/Tokyo）、同一地点名的观察。地点名去掉首尾空白后整名匹配，忽略大小写。编辑时排除当前记录。命中后可打开已有观察详情，也可选择「仍要保存」或「取消」。

## 统计仪表盘

首页「统计」显示观察计数、近 12 个月趋势、类群分布、物种与地点排行，以及最近 10 条观察。月份和本年范围按日本时间（Asia/Tokyo）划分，观察次数按记录条数计算。点击物种可查看详情，点击地点可在「观察」中按地点名筛选。

## 出行与生命清单

在「出行」中新建一次出行，再从出行详情直接新建观察，或在观察的新建和编辑表单中选择「所属出行」。删除出行会解除其所有观察的归属，原有观察仍可在观察列表中查看。

「生命清单」根据全部观察自动汇总物种，按首见时间从早到晚显示首见日期、观察次数和最近日期。点击物种名称可查看该物种的全部观察。

## 照片

新建或编辑观察时可一次选择多张 JPG、PNG 或 WebP 照片，每张最多 10 MB（10 MiB）。在观察详情可打开原图、编辑说明或删除照片。主导航「照片」打开照片墙，按观察时间从新到旧浏览，点击照片可进入所属观察。

## 数据导入与导出

主导航「数据」提供 CSV 和 JSON 下载，以及对应的文件导入。CSV 适合在 Excel 中查看或批量添加观察，JSON 用于备份和恢复。

### CSV 列约定

CSV 使用 UTF-8，导出文件带 BOM。导入可以带 BOM；首行必须包含以下全部列，顺序可调整。

```csv
name_zh,name_en,scientific_name,observed_at,location_name,latitude,longitude,count,notes,trip_title,photo_count
```

- `name_zh`、`name_en`、`scientific_name` 分别为中文名、英文名、学名。中文名和学名至少填一项。先按学名精确匹配，再按中文名精确匹配；同名时选编号最小的记录。匹配不到会创建自定义物种（`is_custom=true`），默认类群为 `bird`。缺少的中文名或学名用已填的另一项补全，缺少英文名则优先用学名补全。
- `observed_at` 为 ISO 8601 日期时间（例如 `2026-12-03T08:30:00+09:00`），无时区时按 UTC 处理。只填日期时取 UTC 零点。`location_name` 为必填地点名，`latitude` 和 `longitude` 可留空，范围分别为 −90 至 90 和 −180 至 180。`count` 为正整数，`notes` 可留空。
- `trip_title` 为出行名称。留空的观察无出行归属；有名称时精确匹配已有出行，同名时用编号最小的出行。没有匹配时，使用首条有效观察的 UTC 日期和地点新建出行。`photo_count` 仅供导出查看，导入时忽略该列的值。
- CSV 每次导入都会新增有效观察，重复上传会产生重复记录。报告显示成功行数、失败行的起始行号（表头为第 1 行）及原因。

### JSON 备份与恢复

备份包含全部物种（含自定义物种）、出行、观察和照片元数据。恢复前会二次确认，随后把备份合并到当前数据库并重新关联各记录。物种按学名和中文名去重，出行按名称、日期、地点和备注去重，观察按物种、时间、地点和数量去重。重复项保留现有记录，并计入恢复报告。

照片元数据包含原图和缩略图的相对路径以及说明。请另行备份整个 `backend/uploads/` 目录，在恢复 JSON 前将原图和缩略图复制到目标服务器上传目录中的对应路径。JSON 不包含照片文件；缺失原图或缩略图会跳过该照片，原因会列在报告中。补齐文件后可再次恢复同一备份。

## 开发计划

见 [docs/PLAN.md](docs/PLAN.md)。
