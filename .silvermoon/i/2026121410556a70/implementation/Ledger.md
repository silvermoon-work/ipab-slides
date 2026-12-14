# 实现记录（Ledger）

## 实现内容（做了哪些东西）

实现提交：`50d93c491d86d29398e1fb4fa30cc00db56c4c80`（`feat: add MCP App selection context to slides-app and slide-template-viewer`）

1. **`@ipab/slides-app` 页面级选择上下文同步**（`bundles/slides-app/src/frontend/main.ts`、`bundles/slides-app/README.md`）：
   - 扩展 `FrontendWebConnection` 增加可选方法 `scheduleModelContext?` / `updateModelContext?`，并在 `connectSlidesView()` 中透传底层 `@ipab/open-sdk/mcp-apps/view` 客户端能力。
   - 新增并导出 `SlidesViewMode`、`SlidesModelContextStructuredContent` 与纯函数 `buildSlidesModelContext(state, activeSlideIndex, viewMode)`，输出单条简洁 `content` 文本与页面级 `structuredContent`（含 `app`、`viewMode`、`deck`、`selection`（非空为 `kind: "slide"`、空 deck 为 `null`）与 `outline`，不含 HTML/CSS 或 block 级细节）。
   - 在 `mountSlidesApp` 中实现 `syncModelContext()`（`initialized` 门控确保首次上报在 `await reveal.initialize(...)` 之后、`lastContextKey` 同值去重、静默错误隔离与失败回滚）与幂等 `clearModelContext()`（在 `finish`、`destroy`、`pagehide` 调用 `connection.close()` 之前调用 `updateModelContext(null)`）。
   - 更新 `bundles/slides-app/README.md` 说明页面级 Model Selection Context 能力。
2. **`@ipab/slide-template-viewer` 轻量模板/预览上下文同步**（`bundles/slide-template-viewer/src/shared/viewer.tsx`、`bundles/slide-template-viewer/src/web/main.ts`、`bundles/slide-template-viewer/README.md`）：
   - 导出 `TemplateViewerModelContextInput` 与纯函数 `buildTemplateViewerModelContext`，输出单条文本摘要与轻量 `structuredContent`（`app`、`template.{id,title,version}`、`preview.{theme,payloadMode,validationStatus,errorCount}`）。
   - `TemplateViewerProps` 新增可选 `onModelContextChange` 并在 `useEffect` 中监听派生状态上报（不影响 SSR / hydration）。
   - `hydrateTemplateViewer` 向后兼容扩展 `options.connect` 返回类型，接入前端去重、静默错误隔离，以及 `close()` / `pagehide` / `AbortSignal` 先清空后 `connection.close()` 顺序。
   - 更新 `bundles/slide-template-viewer/README.md` 说明轻量预览上下文能力。
3. **格式化配置**（`.prettierignore`）：
   - 将 `.silvermoon/` 加入 `.prettierignore`，避免 Prettier 改写只追加 `events.jsonl` 或已接受的规格目录 tree ID。

## 测试用例变更记录

- 新增：
  - `bundles/slides-app/test/frontend.test.ts`：覆盖 `TC-01`（初始加载与 0 slides 空 deck）、`TC-02`（`slidechanged` 翻页、大纲 `navigateToSlide` 跳转、Author View / Play View 切换与隐藏 HUD 退出）、`TC-03`（轮询 revision 同步 `0 -> N`、`N -> 0`、重排保活、当前页删除回退）、`TC-04`（前端同值去重、错误隔离与重试、`finish`/`destroy`/`pagehide` 先清空再关闭）及 `connectSlidesView` 上下文方法转发。
  - `bundles/slide-template-viewer/test/viewer.test.tsx` 与 `bundles/slide-template-viewer/test/entries.test.ts`：覆盖 `TC-05`（纯函数输出、初始挂载、Light/Dark 主题切换、合法自定义 payload、非法 payload 校验错误计数、Reset 恢复、上报异常静默隔离、`close()` / `pagehide` 先清空再关闭连接及旧测试桩向后兼容）。
- 修改：无（现有用例全部保留且向后兼容）。
- 删除：无。
- 提交 commit：`50d93c491d86d29398e1fb4fa30cc00db56c4c80`

## 验证记录（验了哪些东西）

- `code-review` subagent 审查 `50d93c4` 全部改动：未发现高置信度缺陷或逻辑错误。
- 全仓库 `pnpm check`（含 `format-check`、`build`、`typecheck`、`lint`、`test-ci`）：**全部通过**（exit code 0，4 个包 build 成功，6 个 typecheck 任务通过，eslint 0 warnings，13 个测试文件全部通过）。
- 全仓库 `pnpm test-coverage`：**全部通过**（exit code 0，所有包四项指标均 `>= 90%`）：
  - `@ipab/slides-spec`：Stmts `99.31%` | Branch `91.72%` | Funcs `100%` | Lines `99.65%`
  - `@ipab/slides-templates`：Stmts `100%` | Branch `100%` | Funcs `100%` | Lines `100%`
  - `@ipab/slide-template-viewer`：Stmts `95.28%` | Branch `91.11%` | Funcs `98.21%` | Lines `96.49%`
  - `@ipab/slides-app`：Stmts `98.46%` | Branch `92.47%` | Funcs `98.5%` | Lines `99.51%`

## 本机验收反馈修复（2026-12-14）

- 增量源码提交：`a8571728d38e70c076736f8dd6233f30c6c7a467`，基于上述原始实现；没有修改 SDK、后端工具契约或接受策略。
- 侧边视图：固定使用 reveal.js 分页模式（`scrollActivationWidth: 0`），避免跨越响应式阈值时重写幻灯片 DOM。真实 reveal.js 回归测试复现了旧行为在窄面板轮询更新后保留已脱离 DOM 的当前页引用；修复后覆盖宽窄切换、隐藏后显示、翻页、大纲导航、视图模式、实时重排与空 deck 转换。
- 上下文气泡：文本摘要改为以页码和 slide ID 开头，如 `2/5: why-open-slides (play)`，让宿主截断后的标签仍可区分当前页；保留原有 `structuredContent`。当前 SDK 没有独立的附件标题字段，宿主生成的 `UI Data` 标签没有在本仓库中改名或通过丢弃结构化数据规避。
- 测试变更：`bundles/slides-app/test/frontend.test.ts` 新增 7 个真实 reveal.js 行为回归用例；更新 `TC-01` 的非空/空 deck 文本断言，以及 `TC-02` 翻页和模式切换后的摘要前缀断言。未删除现有用例。
- README 同步说明分页布局及选择优先的上下文摘要。

### 本次实际执行的门禁

- 环境：Node `26.15.0`（与 `.node-version` 一致）、pnpm `11.28.12`。
- 针对性前端测试：19/19 通过。
- `TURBO_FORCE=true pnpm check`：退出码 0；格式化、构建、严格类型检查、lint 和 13 个测试文件中的 94 个测试全部通过，Turbo 任务均强制实际执行而非重放缓存。
- `TURBO_FORCE=true pnpm test-coverage`：退出码 0；94/94 测试通过，各包四项全局覆盖率与上表一致，均达到 90% 门槛。
- 完整本机输出保存在本验收会话交付物中的 `slides-final-check.log`、`slides-final-coverage.log`；旧行为复现及修复验证见 `sidebar-rendering-regression.log`。
- 本地 IPAB 实际视图与用户操作结果、尚未完成的端到端用例，单独记录于 deployment Ledger；不以这些自动化门禁代替部署接受。

