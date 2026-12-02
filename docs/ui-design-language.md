# OpenFox UI 设计语言规范

本规范定义 OpenFox 全站共享的视觉令牌、组件收口规则与页面结构约定。所有业务页面优先复用 `@openfox/ui` 提供的标准组件与 `tokens.css` 语义令牌，避免在业务层散落手写边框、阴影和硬编码色值。

## 1. 表面色阶（Surface Hierarchy）

- **浅色主题**：`surface-app (#f4f4f6)` < `surface-sidebar (#f8f8fa)` < `surface-canvas (#fbfbfc)` < `surface-card (#ffffff)`，通过极轻明度差而非厚重灰框区分层级。
- **深色主题**：保持 `dark`、`magic-blue`、`classic-dark` 三套色板的四层明度阶梯；禁止使用未适配深色模式的硬编码背景色。

## 2. 描边与阴影分离（No Box-in-Box）

- **静态容器只用轻描边**：页头底线、列表分割线、常规卡片、输入框、描边按钮优先使用 `border-line-subtle` / `border-line-soft`，**不额外叠加阴影**。
- **浮层与独立卡片克制投影**：仅浮层（`Popover`、`Menu`、`Dialog`）、侧滑抽屉（`shadow-drawer`）和需要抬升的看板/独立卡片使用单层柔和投影；`--shadow-card` 不内建额外 1px 外环，避免与边框重叠发硬。
- **消除框套框**：右侧栏内嵌列表项（如任务详情执行会话）采用无边框扁平悬停行，不套硬描边外框。

## 3. 字体与双字号基准（Typography）

- **字体栈**：优先系统原生无衬线字体（`-apple-system`, `BlinkMacSystemFont`, `PingFang SC`, `Noto Sans SC`），保证中英文与数字混排清晰。
- **主字色克制**：浅色正文主色为深炭 `#18181b`（而非纯黑 `#09090b`），减轻白底高对比疲劳。
- **双字号基准**：
  - **工作台交互与密集信息（`13px` / `text-body-sm`）**：导航项、表格、菜单、下拉选项、卡片标题、筛选胶囊、应用内常规按钮（`32` / `28`）与紧凑输入框。
  - **长文阅读与引导页（`14px` / `text-body`）**：任务正文描述、Markdown 文档、对话消息正文、登录与引导页大号表单（`lg` / `md`）。

## 4. 图标与色彩克制（Iconography & Color）

- **统一精密线宽**：`Icon` 基于 `24×24` 视口按尺寸分档：`<=14px → 1.85`、`<=18px → 1.75`、`>18px → 1.6`，与 `StatusIcon`、`RailIcon`、`Spinner`（`1.5`）视觉一致。
- **柔和语义色**：状态胶囊与类型标签优先淡彩底色 + 柔和前景；默认文字头像采用低饱和色板，16px 密集活动流使用 `Avatar subtle` 避免彩点噪音；高优先级告警避免大面积满填纯红方块。

## 5. 标准容器组件优先（`@openfox/ui`）

| 场景               | 必须优先使用的组件                                       | 禁止做法                                                 |
| ------------------ | -------------------------------------------------------- | -------------------------------------------------------- |
| 页面顶栏           | `PageHeader`                                             | 在页面内各自手写不同高度/字重/底线的 `<header>`          |
| 卡片与分组盒子     | `Card`（`flat` / `elevated` / `interactive` / `subtle`） | 手写 `rounded-xl border border-line-default shadow-card` |
| 筛选/属性/会话胶囊 | `Chip`（`24` / `28`，`subtle` / `outline` / `soft`）     | 各处手写不同高度和边框色的圆角按钮                       |
| 空态/加载态/错误态 | `EmptyState`                                             | 各页零散拼装居中空态 div                                 |
