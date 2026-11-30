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

## 四、Round 2 QA 复测修复（针对 PR #40 `99e9521` 黑盒 8 项失败）
1. **OPE29-01 / 06 / 07 / 08（电子表格选区、公式栏首开、范围批注与 TSV 批注）**：
   - `UniverSheetViewer.tsx` 改为直接监听初始化即就绪的 `CommandExecuted`（`sheet.operation.set-selections`），实时同步坐标框与 `fx` 公式栏，并在指针点选/拖选结束（`SelectionMoveType.MOVE_END === 2`）触发批注气泡；`officeView.units` 改为全工作簿 `${sheet}:${row}:${col}` 索引；切表时恢复目标表在 Univer 内的当前选区。
   - `SpreadsheetReview.tsx` 将 `onFailure` 改为 ref 引用，修复点击「提出修改要求」时因回调引用变化导致整个 Univer 工作簿卸载重挂载的问题。
2. **OPE29-02（只读表格按 Delete 清空单元格）**：
   - `UniverSheetViewer.tsx` 新增 `isBlockedReadOnlyUniverCommand` 并在 `BeforeCommandExecute` / `BeforeUndo` / `BeforeRedo` 全面拦截清除、设值、剪切、粘贴、删除、编辑与 `sheet.mutation.*` / `sheet.confirm.*`，仅放行选区、导航、切表、滚动、缩放与复制。
3. **OPE29-03（Word 多页重复文本批注锚点错位）**：
   - 新增 `packages/app/src/conversations/artifacts/word/docxSelection.ts`，遍历 `section.openfox-docx > article`（排除重复页眉/页脚）将 `OfficeView.units` 顺序对齐到正文 DOM 字符区间，依据 `Range` 精确命中对应源单元与字节区间，同时修复批注「定位到原文」滚动位置。
4. **OPE29-05（Run 文件头缺来源路径面包屑）**：
   - 在 `PreviewNavigation.tsx` 抽取共用 `FileBreadcrumb`，`ArtifactPreview.tsx` 为 Run 产物展示 `会话产物 / <文件名>` 来源路径面包屑（宽侧栏保留单行 Studio 顶栏不变）。
5. **OPE29-13（已发视频附件空白无播放器）**：
   - `LocalFilePreview.tsx` 补齐 `kind === "video"` 分支（使用 `ARTIFACT_VIDEO_MAX_BYTES` 上限、跳过整包拉取并直接挂载 `VideoPlayer`）；`ArtifactPanel.tsx` 同步为视频附件/草稿标签展示播放图标。
6. **自动化回归**：
   - 扩充 `sidebarOfficePreview.test.tsx`，新增真实 Chromium Playwright 套件 `tests/frontend/e2e/artifact-sidebar-office.spec.ts` 覆盖上述 8 项场景并更新 `artifact-annotation-mode.spec.ts`。

## 第二轮复测后的修复

- 审阅 CSV、TSV 和 XLSX 时，选区意见框打开后保留画布焦点。点击意见框后可以输入、编辑并按 Enter 提交。
- 服务端按已登记的 MIME 选择逗号或制表符。发送校验、修改和跨版本定位共用原始 UTF-8 字节边界。
- Chromium 实际连接 Go 服务。在意见框打开时，CSV 和 XLSX 的 A2 快捷复制分别得到 A 和“阶段”。TSV A2 意见发送返回 201，PostgreSQL 回读得到原文 A、起止字节 10 和 11。
- 六个侧边栏浏览器专项用例、前端 lint、测试和构建、artifactreview 包测试与 vet，以及 stage10d、wp12 的 PostgreSQL 集成测试通过。

## PR #40 的九项浏览器回归

- 预览宽度达到 460px 时，活动文件标签同时展示来源、文件名和版本。640px 和 460px 下的正文起点均为 44px；459px 和 280px 下保留两行控件，正文起点为 84px。深浅主题均在 1440 × 900 CSS px、DPR 1 的 Chromium 中核对。
- Word 连续分页支持按上下方向键选择可编辑原文、按 Enter 打开意见框，鼠标可保留精确字节选区。缩放保留阅读位置，区域批注使用对应页码和页面归一化坐标。
- XLSX 保留隐藏行列、冻结窗格及合并单元格。网格和缩略图使用原表坐标，图表与图片复用现有工作簿渲染器，随网格滚动、缩放，提交按原图定位的区域意见。
- 端到端用例从真实文件、页面操作及发送载荷核对同名文字、单元格、范围与对象，候选文件的下载字节及 SHA-256 也与原件逐项比对。损坏 XLSX 的 PDF 回退另验整页和局部区域。长 Markdown 覆盖草稿编辑、重开及已保存意见定位。
- 补测 280px 侧栏时，Word 的“适应宽度”会受最小缩放比例限制。改用实际可用宽度后，浏览器直接核对纸张两侧都在面板内；第二页的键盘与区域锚点用例连续三次通过。
