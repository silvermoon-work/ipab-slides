# 测试规格（索引）

## 公共测试环境与前置条件

- 运行环境：Windows / Linux Node.js（符合根目录 `.node-version`）与 `package.json` 指定的 `pnpm`。
- 自动化单测框架：Vitest + `jsdom`（`@ipab/slides-app` 位于 `bundles/slides-app/test/frontend.test.ts`，`@ipab/slide-template-viewer` 位于 `bundles/slide-template-viewer/test/viewer.test.tsx` 与 `entries.test.ts`）。
- Mock 约束：使用 Vitest `vi.fn()` 模拟 `FrontendWebConnection` / `McpAppViewClient` 的 `scheduleModelContext` 与 `updateModelContext`，使用可控的 `RevealApi` 桩与 fake timers（`vi.useFakeTimers()`）测试轮询与事件触发。

## 实现测试（自动化）

- **`@ipab/slides-app` 页面级选择上下文**
  - **初始化与空 deck 状态**
    - [TC-01：初始加载与空 deck 上报页面级上下文](./cases/TC-01.md)
  - **用户交互与视图模式切换**
    - [TC-02：翻页、大纲导航与 Author View / Play View 切换更新上下文](./cases/TC-02.md)
  - **轮询同步 revision 变化**
    - [TC-03：轮询同步 0->N、N->0、重排保活与当前页删除回退](./cases/TC-03.md)
  - **去重、错误隔离与生命周期清理**
    - [TC-04：前端同值去重、错误隔离与 finish/destroy/pagehide 清空上下文](./cases/TC-04.md)
- **`@ipab/slide-template-viewer` 轻量模板预览上下文**
  - **状态同步与退出清理**
    - [TC-05：模板元数据与预览状态上下文同步及 close/pagehide 清空](./cases/TC-05.md)
- **工程质量门禁**
  - **静态检查与覆盖率验证**
    - [TC-06：全仓库 pnpm check 与 pnpm test-coverage（>= 90%）门禁](./cases/TC-06.md)

## 部署测试（端到端／手工）

- **MCP Host 真实会话联调**
  - **页面级与模板预览上下文端到端感知**
    - [TC-07：MCP Host 端到端验证页面级选择与模板预览上下文同步及退出清空](./cases/TC-07.md)
