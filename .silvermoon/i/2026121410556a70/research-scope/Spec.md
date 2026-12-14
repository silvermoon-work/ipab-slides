# 调研范围

## 待调研关键问题

| 用户关注 | 调研问题 |
| -------- | -------- |
| [x] | `bundles/slides-app` 页面级选择上下文的 `content` 与 `structuredContent` 数据结构应如何设计，以简洁覆盖 `app`、`viewMode`、`deck` 概要、`selection`（含空 deck 场景）与 `outline` section 概要，同时排除 block 级细节？ |
| [x] | `bundles/slides-app` 中哪些交互、轮询同步与生命周期路径需要触发上报或清空上下文（含初始加载、`slidechanged`、`navigateToSlide`、轮询 revision 变化 0->N / N->0 / 重排保活 / 当前页删除回退、Author View / Play View 切换与隐藏 HUD 退出 Author View，以及 `finish` / `destroy` / `pagehide` 清空时序）？ |
| [x] | 前端同值去重与 `@ipab/open-sdk/mcp-apps/view` 的 `scheduleModelContext`（默认 150ms 防抖）应如何配合，避免大纲跳转叠加 `slidechanged` 或无变化事件造成冗余上报？ |
| [ ] | `@ipab/mcp-apps-sdk/view`（由 `@ipab/open-sdk/mcp-apps/view` 重导出）中 `scheduleModelContext` 与 `updateModelContext(null)` 的内部防抖、去重、关闭清理与异常语义是什么？ |
| [ ] | 上下文上报或清空失败（RPC 错误、超时、视图已关闭或测试桩未实现可选方法）时应如何做错误隔离与 `FrontendWebConnection` 接口向后兼容？ |
| [ ] | `bundles/slide-template-viewer` 接入轻量模板/预览上下文的价值与边界是什么？其元数据与预览状态字段、React 触发机制及 `close()` / `pagehide` 清理应如何设计？ |
