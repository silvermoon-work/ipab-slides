# 部署记录（Ledger）

## 部署内容（部署了哪些东西）

- **目标提交**：`50d93c491d86d29398e1fb4fa30cc00db56c4c80`（分支 `main`，已同步至 `origin/main`）
- **本地构建交付物**（经 `pnpm build` / `pnpm check` 重新打包生成）：
  - `bundles/slides-app/dist/app.car`（4,163,973 bytes）：包含自包含 `ui://ipab-slides/index.html` 与页面级选择上下文同步逻辑的 Open App Bundle。
  - `bundles/slide-template-viewer/dist/app.car`（4,187,553 bytes）：包含自包含 `ui://ipab-slide-template/index.html` 与轻量模板预览上下文同步逻辑的 App Bundle。
- **回滚说明**：本变更为纯前端视图层模型上下文增强，不改变 `deck.yaml` 格式、MCP Tools 契约或 Bundle Schema；如需回滚，只需切换回构建前 commit（`dfe9909`）重新构建 `dist/app.car`。

## Agent 自测记录（验了哪些东西）

1. 执行全仓库 `pnpm check` 与 `pnpm test-coverage`，确认两份自包含 MCP App Bundle（`bundles/slides-app/dist/app.car` 与 `bundles/slide-template-viewer/dist/app.car`）均打包成功，且全仓库格式化、构建、TypeScript 严格检查、ESLint（0 warnings）、全部 13 个测试文件与 >= 90% 覆盖率门槛均通过。
2. 审阅 `bundles/slides-app` 与 `bundles/slide-template-viewer` 改动，确认仅上报页面级与轻量预览上下文（不含 block 级选择、HTML/CSS 大文本），并在 `finish` / `destroy` / `pagehide` / `close` 退出路径于连接关闭前发送 `updateModelContext(null)` 清空上下文。

## 用户验收指引

1. **导入并运行 `slides-app` Bundle**（参考 `TC-07`）：
   - 在支持 MCP Apps 的 Host 中导入 `bundles/slides-app/dist/app.car` 并打开一份包含多个 section/slide 的演示稿（及一份 0 slides 空 deck）。
   - 验证：初始打开、键盘/按钮翻页、大纲跳转、切换 Author View / Play View、由 Agent 修改 deck 触发轮询同步后，对话侧模型能直接感知当前选中页（`slideId`、`slideNumber`、`template`、`sectionTitle`、`viewMode`）。
   - 验证：点击 Finish 或关闭视图后，模型侧选择上下文被清空。
2. **可选验收 `slide-template-viewer` Bundle**：
   - 导入 `bundles/slide-template-viewer/dist/app.car` 查看任意 `slide-template` Bundle，切换 Light/Dark 主题、编辑合法/非法 JSON payload 及点击 Reset，确认模型能感知当前模板与校验状态，关闭视图后上下文清空。
3. 验收满意后，请回复确认接受 `deployment` 阶段，我再为你记录 `deployment` 的 `accept`（`authority: "user"`）事件并完成本 Idea 闭环。

