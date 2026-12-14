# 核心设计

> 本文件回应 [research-scope/Spec.md](../research-scope/Spec.md) 中标记为 `[x]`（用户关注）的核心问题；其余 Agent 补充调研问题见 [Supplemental.md](./Supplemental.md)。

## 用户关注的问题（调研结果）

### 问题 1：`bundles/slides-app` 页面级选择上下文的 `content` 与 `structuredContent` 数据结构设计

#### 调研结论

结合 `bundles/slides-app/src/frontend/main.ts` 中 `FrontendDeckState` 的字段结构以及 `@ipab/open-sdk/mcp-apps/view` 的 `McpAppModelContextParams` 类型定义，页面级选择上下文采用**纯函数构造**（建议独立纯函数 `buildSlidesModelContext(state, activeSlideIndex, viewMode)`），同时输出面向模型的简洁文本摘要 `content` 与面向工具/结构化消费的 `structuredContent`，不包含 `sectionsHtml`、`themeCss`、`templateStyles` 或任何 block 级元素细节。

#### `structuredContent` 结构定义

```ts
export type SlidesViewMode = "play" | "author";

export interface SlidesModelContextStructuredContent {
  readonly app: "ipab-slides";
  readonly viewMode: SlidesViewMode;
  readonly deck: {
    readonly title: string;
    readonly revision: number;
    readonly slideCount: number;
    readonly sectionCount: number;
    readonly description?: string;
    readonly plan?: string;
  };
  readonly selection: {
    readonly kind: "slide";
    readonly slideId: string;
    readonly slideIndex: number; // 0-based 全局索引
    readonly slideNumber: number; // 1-based 人类可读页码
    readonly template: string;
    readonly sectionId: string;
    readonly sectionTitle: string;
    readonly hasNotes: boolean;
    readonly notes?: string;
    readonly plan?: string;
  } | null;
  readonly outline: readonly {
    readonly sectionId: string;
    readonly title: string;
    readonly slideCount: number;
    readonly slideIds: readonly string[];
  }[];
}
```

关键字段约束：
- **非空 deck（`activeSlideIndex >= 0 && state.slides[activeSlideIndex]` 存在）**：
  - `selection.kind` 固定为 `"slide"`，明确当前粒度为页面级而非 block 级。
  - `selection.slideIndex` 为 0-based（与 `reveal.js` 及 `FrontendOutlineSlide.globalIndex` 一致），`selection.slideNumber` 为 1-based（`slideIndex + 1`），减少模型换算偏差。
  - `selection.plan` 从 `state.sections` 对应 `FrontendOutlineSlide.plan` 查找，仅在非空时附带；`selection.notes` 仅在非空时附带，`hasNotes` 始终为布尔值。
- **空 deck（`state.slides.length === 0` 或 `activeSlideIndex < 0`）**：
  - `selection` 为 `null`，`deck.slideCount` 为 `0`，`outline` 仍保留所有 section 概要（每个 section 的 `slideCount: 0`、`slideIds: []`），让模型感知当前处于大纲模式。
- **`deck.description` / `deck.plan`**：仅在非空字符串时包含，保持 payload 紧凑。

#### `content` 文本摘要格式

`content` 固定为单条 `{ type: "text", text: string }`：
- **选中某页时**（示例）：
  `Slides app (author view) — Deck "Demo Deck" (rev 3, 2 slides, 2 sections). Selected slide 1/2: id="s1", template="title-hero", section="Section 1" ("sec-1").`
- **空 deck（0 slides）时**（示例）：
  `Slides app (play view) — Deck "Outline Deck" (rev 1, 0 slides, 2 sections). No slide selected (empty deck).`

---

### 问题 2：`bundles/slides-app` 触发时机矩阵与生命周期清理时序

#### 触发时机矩阵

在 `mountSlidesApp` 中定义一个统一的内部同步函数 `syncModelContext()`，从当前的 `currentState`、`currentSlideIndex` 与 `viewMode`（`planPanel.hidden ? "play" : "author"`）构造上下文并调用前端去重 + `connection.scheduleModelContext(...)`。所有触发路径如下：

| 场景类别 | 代码位置（`bundles/slides-app/src/frontend/main.ts`） | 触发说明 |
| -------- | ------------------------------------------------------ | -------- |
| 1. 初始加载 | `await reveal.initialize(...)` 之后 | 此时首帧 DOM、`currentState`、`currentSlideIndex` 与初始 `play` 视图模式均已就绪，触发首次上下文上报（含初始即为空 deck 的情况）。 |
| 2. 切换幻灯片 | `onSlideChanged` -> `refreshSectionContext()` | 用户通过键盘/按钮/概览切换页面，`currentSlideIndex` 更新后触发上报。 |
| 3. 大纲导航 | `navigateToSlide(globalIndex)` -> `refreshSectionContext()` | 用户点击 Plan & Outline 面板中的 section 或 slide 按钮跳转，立即更新并触发上报。 |
| 4. 轮询同步 revision 变化 | `pollOnce()` 中 `next.revision !== currentRevision` 分支完成 `applyDeckDom(next, targetIndex)` 与 `reveal.configure/sync/layout/slide` 之后 | 覆盖全部 4 种 revision 同步子场景：`0 -> N`（首次获得第 0 页）、`N -> 0`（回退为空 deck、`selection: null`）、重排保活（按 `prevSlideId` 在新列表中找到新 `targetIndex` 并上报最新索引与 `revision`）、当前页删除回退（`Math.min(prevIndex, next.slides.length - 1)`）。 |
| 5. 切换 Author View / Play View | `setAuthorView(enabled)` 末尾 | 覆盖点击 Author View 按钮、关闭 Plan 面板按钮、空 deck 的 Open Plan 按钮、按 `Escape` 退出，以及 `setHudVisible(false)` 隐藏 HUD 时内部调用 `setAuthorView(false)` 自动退出 Author View。 |
| 6. 空 deck（0 slides） | 上述初始加载与轮询 `N -> 0` 均经由 `applyDeckDom` -> `refreshSectionContext()` | 当 `slides.length === 0` 时 `currentSlideIndex = -1`，上报 `selection: null` 与最新 `outline`。 |

> 设计要点：由于 `applyDeckDom` 在 `reveal.initialize` 之前会被调用一次，可通过 `initialized` 标志位确保**首次上报发生在 `await reveal.initialize(...)` 完成之后**，避免初始化失败前提前发送上下文；初始化完成后，`refreshSectionContext()` 与 `setAuthorView()` 统一调用 `syncModelContext()`，覆盖全部交互与轮询更新路径。

#### 清空时机与调用顺序（`finish` / `destroy` / `pagehide`）

定义统一的内部清理函数 `clearModelContext()`：
1. 若已执行过清理（`contextCleared === true`），直接返回，避免重复发送。
2. 标记 `contextCleared = true`，并将前端去重缓存 `lastContextKey = null`。
3. 调用 `connection.updateModelContext?.(null)`（无 `debounceMs`，立即取消 SDK 内部挂起的防抖计时器并直接 `postMessage` 发送 `{ content: [] }`），并 `.catch(() => {})` 吞掉异常。

各退出路径的严格顺序：
- **`btnFinish`（会话结束）**：
  1. `await connection.request("finish", null)` 成功后更新状态栏、设置 `stopped = true`、`window.clearInterval(pollTimer)`。
  2. **在 `connection.close()` 之前**调用 `clearModelContext()`（并可 `await` 带错误捕获或直接发起请求；因 `postMessage` 为同步入队，但为了不阻塞 UI 或在 Host 不响应时卡住按钮禁用，可在 `connection.close()` 前同步调用 `void clearModelContext()`，或在 `finish` 分支先发 `updateModelContext(null)` 再 `connection.close()`）。
  3. 调用 `connection.close()` 并禁用操作按钮。
- **`destroy()` 与 `pagehide`**：
  1. `window.addEventListener("pagehide", destroy, { once: true })` 复用 `destroy`。
  2. `destroy` 内设置 `stopped = true`、停止轮询与事件监听、销毁 `reveal`。
  3. **在 `connection.close()` 之前**同步调用 `clearModelContext()`，确保清空消息在连接关闭、监听移除前发出。
  4. 调用 `connection.close()`。
- **停止态守卫**：`syncModelContext()` 在 `stopped === true` 或 `!initialized` 时直接返回，保证不会在关闭后再次调度上下文。

---

### 问题 3：前端同值去重与 `scheduleModelContext` 默认 150ms 防抖的协同策略

#### 为什么需要前端同值去重

虽然 `@ipab/mcp-apps-sdk/view` 内部自带 `lastSentContextKey` 去重与默认 `150ms` 防抖，但存在两个需要前端补足的场景：
1. **防抖窗口内的重复相同事件**：在 `navigateToSlide` 调用 `reveal.slide(bounded, 0, 0)` 后，`refreshSectionContext()` 会先触发一次 `scheduleModelContext`，紧接着 `reveal.js` 同步或微任务派发 `slidechanged` 再次调用 `refreshSectionContext()`。SDK 的去重条件为 `key === lastSentContextKey && !pendingContext`，当处于防抖等待窗口（`pendingContext` 非空）时，SDK 会清除并重置 `150ms` 计时器，导致不必要延迟。
2. **无状态变化的视图调用**：例如当前已在 Play View 时隐藏 HUD（`setHudVisible(false)` -> `setAuthorView(false)`），前端去重可直接短路，连 `scheduleModelContext` 都无需调用，行为更清晰且易于单元测试断言调用次数。

#### 协同实现方案

- 在 `mountSlidesApp` 内维护 `let lastContextKey: string | null = null;`。
- `syncModelContext()` 中：
  1. 计算 `params = buildSlidesModelContext(currentState, currentSlideIndex, viewMode)`。
  2. 计算 `nextKey = JSON.stringify(params)`。
  3. 若 `nextKey === lastContextKey`，直接 `return`（不调用 `connection.scheduleModelContext`）。
  4. 更新 `lastContextKey = nextKey`，调用 `connection.scheduleModelContext?.(params)`（使用 SDK 默认 150ms 防抖）。
  5. 在 `.catch(() => { if (lastContextKey === nextKey) lastContextKey = null; })` 中进行错误隔离并在失败时回滚去重键，确保后续同值变化仍可重试上报。
- `clearModelContext()` 中重置 `lastContextKey = null`，并调用 `connection.updateModelContext?.(null)` 立即覆盖取消任何挂起的防抖任务。
