# 需求规格

## 问题背景

仓库当前基线（`main` 提交 `79cf653`）已完成 `@ipab/open-sdk@0.1.0-rc.3`、`@ipab/mcp-apps-sdk@0.1.0-rc.0` 与零端口 `ipab.mcp` 通道接入，`bundles/slides-app` 和 `bundles/slide-template-viewer` 均通过 `connectMcpAppView` 运行在 MCP Host 视图中。

但在当前实现中，两个视图应用尚未向 Host 上报 MCP App 的模型上下文（Model Context / Selection Context，`ui/update-model-context`）。用户在 `slides-app` 中翻页、通过大纲跳转、切换 Author View / Play View，或在 `slide-template-viewer` 中切换主题与编辑调试 JSON payload 时，对话侧 Agent 无法自动感知用户当前关注的幻灯片页或模板预览状态，必须依赖用户口头复述页码、slide ID 或校验错误，降低了人机协同编辑与审阅效率。

## 目标与预期结果

1. **`bundles/slides-app` 页面级选择上下文同步**：
   - 在演示稿视图中接入页面级（slide 级）选择上下文，通过 `@ipab/open-sdk/mcp-apps/view` 提供的 `scheduleModelContext` 与 `updateModelContext` 同步当前选中页与视图状态。
   - 在全部关键状态变化节点自动触发同步：初始加载（`reveal.initialize` 完成后）、切换幻灯片（`slidechanged`）、大纲导航（`navigateToSlide`）、轮询同步 revision 变化（含 `0 -> N`、`N -> 0`、幻灯片重排按 `slide.id` 保活、当前页删除后索引回退）、切换 Author View / Play View（含隐藏 HUD 退出 Author View）以及空 deck（0 slides）状态。
   - 上报内容简洁且结构清晰，同时提供 `content`（1 段人类与模型可读的摘要文本）和 `structuredContent`（包含 `app`、`viewMode`、`deck` 概要、`selection` 页面级选中信息、`outline` section 概要）。
   - 借助 SDK 默认 150ms 防抖与前端同值去重机制避免无意义重复上报；所有上下文上报错误隔离处理，不中断前端交互与轮询；在会话结束（`finish`）与视图卸载（`destroy` / `pagehide`）时调用 `updateModelContext(null)` 清空上下文。
2. **`bundles/slide-template-viewer` 轻量模板/预览上下文支持**：
   - 评估并接入轻量级模板预览上下文，上报模板元数据（`id`、`title`、`version`）以及当前预览状态（`theme`: `light | dark`、`payloadMode`: `example | custom`、`validationStatus`: `valid | invalid`、`errorCount`）。
   - 在 `close()` / `pagehide` 退出时清空上下文（`updateModelContext(null)`），并保持错误隔离与 SSR / 测试桩兼容。
3. **测试与文档完备**：
   - 为上述新增上下文同步、去重、错误隔离与清理行为补充聚焦单元测试，所有包 `test-coverage` 保持 `>= 90%` 门槛。
   - 更新 `bundles/slides-app/README.md` 与 `bundles/slide-template-viewer/README.md`，说明模型上下文支持能力。
   - 仓库全量 `pnpm check` 与 `pnpm test-coverage` 全部通过。

## 范围与非目标

### 包含范围

- `bundles/slides-app` 前端视图层（`src/frontend/main.ts` 及必要的辅助模块）的连接封装、页面级上下文构造、触发接线、前端同值去重、错误隔离与生命周期清理。
- `bundles/slide-template-viewer` Web 入口与共享视图组件（`src/web/main.ts`、`src/shared/viewer.tsx`）的轻量模板/预览上下文构造、状态联动与退出清理。
- `bundles/slides-app/test/` 与 `bundles/slide-template-viewer/test/` 下的聚焦单元测试。
- `bundles/slides-app/README.md` 与 `bundles/slide-template-viewer/README.md` 的功能说明更新。

### 明确非目标（本次排除）

- **不支持具体 block 级或 DOM 元素级选择**：遵循用户明确要求（“最简单的，可以先支持选择 page，先不用支持选具体的 blocks”），本次仅支持页面（slide）级选中上下文，不引入画布点击选块、元素高亮或 block 路径协议。
- **不新增或改动后端 MCP Tools 与数据格式**：不修改 `deck.yaml` schema、`read_deck` / `upsert_slide` 等 MCP Tool 契约，也不改动零端口分块传输协议。
- **不修改 SDK 实现**：直接使用现有 `@ipab/open-sdk@0.1.0-rc.3` / `@ipab/mcp-apps-sdk@0.1.0-rc.0` 能力。
- **不支持多页批量选择或 Host 反向控制翻页**：仅单向从视图向 Host/Model 上报当前页面与预览状态。

## 验收标准

1. `bundles/slides-app` 在初始加载完成、翻页（`slidechanged`）、大纲跳转（`navigateToSlide`）、轮询 revision 同步（含 `0 -> N`、`N -> 0`、重排保活、当前页删除回退）、切换 Author View / Play View（含隐藏 HUD 退出 Author View）以及空 deck（0 slides）场景下，均能通过 `scheduleModelContext` 上报符合约定的 `content` 与 `structuredContent`。
2. `bundles/slides-app` 上报结构中不包含具体 block 级选中字段、整页 HTML 或 CSS 大文本；相同上下文连续触发时前端同值去重生效，不发起冗余调用。
3. `bundles/slides-app` 在 `finish`、`destroy`、`pagehide` 路径下于连接关闭前调用 `updateModelContext(null)` 清空上下文；上报或清空发生异常时静默隔离，不破坏演示稿交互与关闭流程。
4. `bundles/slide-template-viewer` 在加载、切换 Light/Dark 主题、编辑自定义 payload、校验失败/恢复有效以及重置为示例时，能够上报模板元数据（`id`、`title`、`version`）与预览状态（`theme`、`payloadMode`、`validationStatus`、`errorCount`），并在 `close()` / `pagehide` 时调用 `updateModelContext(null)` 清空。
5. `bundles/slides-app` 与 `bundles/slide-template-viewer` 的 README 已更新说明模型上下文能力。
6. 执行 `pnpm check` 与 `pnpm test-coverage` 全部通过，且所有包的代码覆盖率（statements / branches / functions / lines）维持 `>= 90%` 门槛。
