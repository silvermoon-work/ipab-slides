# 补充设计

> 本文件回应 [research-scope/Spec.md](../research-scope/Spec.md) 中标记为 `[ ]`（Agent 补充调研）的技术细节问题，与 [Spec.md](./Spec.md)（核心设计）配套。

## 其他补充问题（调研结果）

### 补充问题 4：`@ipab/mcp-apps-sdk/view` 中 `scheduleModelContext` 与 `updateModelContext(null)` 的内部机制

通过直接查阅 `bundles/slide-template-viewer/node_modules/@ipab/mcp-apps-sdk/src/view.ts` 与 `bundles/slides-app/node_modules/@ipab/open-sdk/dist/mcp-apps/view.d.ts`，确认以下实现事实：

1. **统一导出**：`@ipab/open-sdk/mcp-apps/view` 直接重导出 `@ipab/mcp-apps-sdk/view` 的 `connectMcpAppView`、`McpAppViewClient` 与 `McpAppModelContextParams`，两者运行时行为完全一致。
2. **默认防抖时间**：`defaultDebounceMs = options.modelContextDebounceMs ?? 150`（150ms）。
3. **空上下文归一化**：`normalizeModelContext(null)` 返回 `{ payload: { content: [] }, key: null }`，通过 JSON-RPC 方法 `ui/update-model-context` 发送给 `win.parent`。
4. **`scheduleModelContext` 行为**：
   - 若视图已关闭（`isClosed === true`），直接返回 `Promise.reject(new Error("MCP App view is closed"))`。
   - 若 `key !== null && key === lastSentContextKey && !pendingContext`，直接返回 `Promise.resolve()`。
   - 若已有挂起的 `pendingContext`，清除旧计时器并复用其 `waiters`，重新开启 `debounceMs` 计时器；到期后调用 `sendModelContextNow(params)` 并统一 settle 所有 `waiters`。
5. **`updateModelContext(null)` 行为**：
   - 当未传 `debounceMs` 时，立即清除挂起的 `pendingContext` 计时器，同步调用 `sendRequest("ui/update-model-context", { content: [] })`（立即执行 `win.parent.postMessage`），并将原有 `pendingContext.waiters` 绑定到本次清空请求。
6. **关闭清理行为（`close()` / `ui/resource-teardown`）**：
   - `cleanup()` 会立刻将 `isClosed` 置为 `true`，清除并 reject 所有 `pendingContext.waiters` 与 `pending` RPC 请求，并移除 `message` 监听。
   - **设计影响**：应用层必须在 `connection.close()` **之前**调用 `updateModelContext(null)`，才能在 `isClosed` 置位前把清空请求 `postMessage` 出去；同时由于紧随其后的 `connection.close()` 会 reject 尚未收到 Host 响应的 `pending` Promise，调用方**必须**对该 Promise 挂载 `.catch(() => {})`，杜绝未处理的 Promise rejection。

---

### 补充问题 5：错误隔离与接口向后兼容策略

#### 接口扩展（向后兼容）

在 `bundles/slides-app/src/frontend/main.ts` 中扩展 `FrontendWebConnection`：

```ts
export interface FrontendWebConnection {
  request(method: string, input: unknown): Promise<unknown>;
  scheduleModelContext?(
    params: McpAppModelContextParams | null,
  ): Promise<void>;
  updateModelContext?(
    params: McpAppModelContextParams | null,
  ): Promise<void>;
  close(): void;
}
```

- 将两个上下文方法定义为可选属性，确保 `bundles/slides-app/test/frontend.test.ts` 中已有的 mock `FrontendWebConnection` 测试桩无需改动即可继续编译与通过。
- `connectSlidesView()` 返回的连接对象完整转发：
  - `scheduleModelContext: (params) => view.scheduleModelContext(params)`
  - `updateModelContext: (params) => view.updateModelContext(params)`

#### 错误隔离原则

- 上下文同步属于辅助增强能力，**绝不阻塞或中断核心 UI 交互**。
- `syncModelContext()` 与 `clearModelContext()` 均使用安全封装：
  - 若 `connection.scheduleModelContext` / `connection.updateModelContext` 抛出同步异常或返回 rejected Promise（如 RPC 超时、Host 不支持 `ui/update-model-context`、连接已关闭），一律静默捕获，不调用 `showStatus(...)` 污染 HUD 状态栏，也不影响 `reveal.js` 翻页、轮询同步或关闭流程。
  - `syncModelContext()` 失败时仅回滚 `lastContextKey`（当且仅当仍等于本次 `nextKey`），允许后续状态变化重新尝试同步。

---

### 补充问题 6：`bundles/slide-template-viewer` 评估与轻量模板/预览上下文设计

#### 评估结论

**建议接入轻量模板/预览上下文**。原因如下：
- `bundles/slide-template-viewer` 已通过 `@ipab/mcp-apps-sdk/view` 的 `connectMcpAppView` 建立零端口连接，底层客户端原生具备 `scheduleModelContext` 与 `updateModelContext`。
- 用户在审阅模板时常见诉求是让 Agent 解释当前模板 schema、协助修复预览器中报错的自定义 JSON payload 或按当前亮/暗主题调整样式；上报轻量元数据与预览状态能直接消除上下文沟通成本，且实现代码量小、无副作用。

#### 上报数据结构

建议定义纯函数 `buildTemplateViewerModelContext(input)`：

```ts
export interface TemplateViewerModelContextInput {
  readonly templateId: string;
  readonly templateTitle: string;
  readonly templateVersion: number;
  readonly theme: "light" | "dark";
  readonly payloadMode: "example" | "custom";
  readonly validationStatus: "valid" | "invalid";
  readonly errorCount: number;
}
```

输出 `McpAppModelContextParams`：
- **`content`**：单条文本摘要，例如：
  `Slide Template Viewer — Template "Two Column Comparison" (id="two-column", v1). Preview: theme=light, payload=custom, validation=invalid (2 errors).`
- **`structuredContent`**：
  ```ts
  {
    app: "ipab-slide-template-viewer",
    template: {
      id: input.templateId,
      title: input.templateTitle,
      version: input.templateVersion,
    },
    preview: {
      theme: input.theme,
      payloadMode: input.payloadMode,
      validationStatus: input.validationStatus,
      errorCount: input.errorCount,
    },
  }
  ```

不包含大体积字段（如 `formattedSchema`、`entrySource`、`renderedHtml`、`payloadText` 原文），确保轻量可控。

#### React 组件与 Web 入口接线

1. **`bundles/slide-template-viewer/src/shared/viewer.tsx`**：
   - `TemplateViewerProps` 新增可选回调：
     `readonly onModelContextChange?: (params: McpAppModelContextParams) => void;`（或直接传结构化快照，推荐直接传 `McpAppModelContextParams` 或由纯函数构造，便于在 `viewer.test.tsx` 中独立测试）。
   - 在 `TemplateViewer` 内通过 `useEffect` 监听派生状态：
     `[manifest.id, manifest.title, manifest.version, theme, payloadMode, validationStatus, errorCount, onModelContextChange]`，调用 `onModelContextChange?.(buildTemplateViewerModelContext(...))`。
   - SSR 阶段 `useEffect` 不执行，完全不影响服务端渲染与 hydration 一致性。
2. **`bundles/slide-template-viewer/src/web/main.ts`**：
   - `hydrateTemplateViewer` 的 `options.connect` 返回类型兼容现有测试桩并支持上下文方法：
     `Pick<McpAppViewClient, "callTool" | "close"> & Partial<Pick<McpAppViewClient, "scheduleModelContext" | "updateModelContext">>`。
   - 维护 `closed` 守卫与 `lastContextKey` 前端同值去重；`onModelContextChange` 在未关闭且去重未命中时调用 `connection.scheduleModelContext?.(params)`，并静默捕获异常（失败时回滚 `lastContextKey`）。
   - 在 `close()`（同时绑定 `window` 的 `pagehide` 与 `options.signal` 的 `abort`）中：置 `closed = true`、移除监听后，**在 `connection.close()` 之前**调用 `connection.updateModelContext?.(null)` 并 `.catch(() => {})` 吞掉异常，再执行 `root.unmount()` 与 `connection.close()`。
