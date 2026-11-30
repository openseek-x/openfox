# OPE-29：侧边栏常用办公文件预览优化（对齐 ChatGPT）

- **日期**：2026-11-30
- **任务**：[OPE-29](https://app.hifox.com/openseek/task/OPE-29)
- **分支**：`feat/ope-29-sidebar-office-preview`

## 一、背景与调研结论
通过对本机 `ChatGPT.app`（`openai-codex-electron` v26.1120.50957）的静态逆向分析，确认其侧边栏文件预览的核心架构为：
1. **电子表格统一体验**：将 `.csv` / `.tsv` 转换为默认工作表名 `CSV import` 的标准电子表格模型，与 `.xlsx` 共用同一套带坐标框（`B2`）、`fx` 内容/公式栏、行列头高亮、底部 Sheet 标签切换与缩放控制的电子表格视图；
2. **Word 连续分页阅读**：采用 `docx-preview`（Apache 2.0）进行连续多页 DOM 渲染，支持缩放、页码追踪与常规划选复制；
3. **侧边栏壳层与对话联动**：多标签容器 + 文件头路径面包屑 + 「提出修改要求」/ 缩放比例 / 更多 / 下载操作栏 + 对话区带缩略图预览的文件卡片（含新对话待发送文件与消息附件），点击后直接在右侧侧边栏打开。

## 二、核心改动

### 1. 后端与 OpenAPI 契约
- `internal/office/legacy.go`：新增旧版二进制 Office（`.doc` / `.xls`）独立 MIME 常量、`OLE2Envelope` 文件头魔数校验与 `PreviewKindForName`，与 OOXML 的 `office.MIME()` 解耦，不影响既有 OOXML 严格解析与批注修改闭环。
- `internal/office/preview.go`：`Preview.PDF` 扩展放行 `doc` 与 `xls` 发往隔离 LibreOffice/Gotenberg 服务转 PDF。
- `internal/executiondelivery/artifacts.go`、`internal/daemon/supervisor/artifacts.go`、`internal/api/execution_delivery.go`：白名单放行 `text/tab-separated-values`（`.tsv`）、`application/vnd.ms-excel`（`.xls`）、`application/msword`（`.doc`），并对 `.xls`/`.doc` 执行 OLE2 魔数校验。
- `internal/api/office_artifacts.go`、`internal/api/attachments.go`：Run 产物 `/office-preview` 兼容 `.doc`/`.xls`；新增 `GET /v1/organizations/{organizationID}/attachments/{attachmentID}/office-preview`（复用附件读权限校验），同步更新 `contracts/openapi.yaml` 并生成 `packages/api/src/schema.gen.ts`。

### 2. 前端渲染引擎（Univer Sheets + `docx-preview`）
- 新增 `packages/app/src/conversations/artifacts/sheet/workbookAdapter.ts`、`univerRuntime.ts`、`UniverSheetViewer.tsx`，重写 `SpreadsheetReview.tsx`：
  - 基于 `@univerjs/presets` + `@univerjs/preset-sheets-core` 与 SheetJS (`xlsx`) 统一支持 `.xlsx` / `.xls` / `.csv` / `.tsv`；
  - 顶部提供单元格坐标框与 `fx` 公式/内容栏（带一键复制），浏览态即可点选查看公式与完整内容；
  - 底部提供工作表标签切换（CSV 默认 `CSV import`，TSV 默认 `TSV import`）；
  - 保留 CSV 字节偏移锚点与 `.xlsx` `office`/`office_range` 批注提交闭环。
- 新增 `packages/app/src/conversations/artifacts/word/DocxPreviewViewer.tsx` 与 `LegacyDocViewer.tsx`，更新 `OfficeReview.tsx`：
  - `.docx` 使用 `docx-preview` 连续多页分页渲染，支持顶栏页码追踪、缩放下拉、常规划选复制与批注文本映射；失败时自动回退服务端 PDF 预览；
  - `.doc` 优先走服务端隔离 LibreOffice PDF 转换，未配置时展示清晰的旧版 Word 格式说明与下载入口。

### 3. 侧边栏容器、文件头与对话区缩略图卡片联动
- `ConversationFrame.tsx`、`ArtifactPanel.tsx`、`params.ts`、`localFiles.ts`、`LocalFilePreview.tsx`：
  - 全链路打通 Run 产物、对话消息附件（`att:<id>`）与输入框待发送本地文件（`draft:<id>`，含新对话状态）；
  - 标签页按文件类型展示专属彩色图标；
  - 文件头左侧展示来源/路径面包屑，右侧展示「提出修改要求」、缩放比例下拉（`100%`）、更多菜单与下载按钮。
- `FilePreviewCard.tsx`、`Composer.tsx`、`Messages.tsx`、`ArtifactButtons.tsx`：
  - 升级待发送文件、消息附件与 Run 产物卡片为带微型缩略图预览（图片实图、表格微缩网格、文档页面缩略图）的卡片，点击直接打开右侧侧边栏。

## 三、验证摘要
- 已合入最新 `origin/develop`（含 OPE-21 / OPE-23 / OPE-24 统一 Studio 顶栏与工作区体验优化），完整保留单行工作区顶栏、视频预览与批注计数徽标。
- 后端：`go test ./cmd/... ./internal/...`、`go test ./tests/integration/stage10d/...`、`go vet ./cmd/... ./internal/... ./tests/...`、`make check-contracts`、`node tests/contracts/check-api.mjs`（778 条路由 / 776 项操作）全部通过。
- 前端：`pnpm lint`（含 `eslint-plugin-react-hooks` + 全工作区 `typecheck`）、`pnpm test`（248 个测试文件 / 2,439 条用例）、`pnpm --filter @openfox/desktop test`（128 条用例）、`pnpm build` 全部通过。
- 真实浏览器验证：在独立本地服务中使用真实 Chromium（Playwright）验证了新对话草稿 CSV（`AccessKey (1).csv`）缩略图卡片点击直开、Univer Sheets 真实 Canvas 2D 网格与 `A1`/`fx`/`CSV import`/缩放联动、多 Sheet `.xlsx` 公式栏与工作表切换、`.docx` `docx-preview` 连续分页渲染、以及 `.doc` 降级提示，并完成截图留证（0 pageerror）。
