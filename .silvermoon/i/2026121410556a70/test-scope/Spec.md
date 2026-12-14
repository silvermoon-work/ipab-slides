# 测试范围

## 实现测试（自动化）

- **`@ipab/slides-app` 页面级选择上下文**
  - **初始化与空 deck 状态**
    - `TC-01`：验证 `reveal.initialize` 完成后首次上报完整页面级上下文，以及 0 slides 空 deck 场景下上报 `selection: null` 与 section 大纲概要。
  - **用户交互与视图模式切换**
    - `TC-02`：验证 `slidechanged` 翻页、大纲 `navigateToSlide` 跳转以及 Author View / Play View 切换（含隐藏 HUD 退出 Author View）均正确更新上下文。
  - **轮询同步 revision 变化**
    - `TC-03`：验证轮询同步在 `0 -> N`、`N -> 0`、重排按 `slide.id` 保活以及当前页删除后索引回退 4 种场景下准确同步上下文。
  - **去重、错误隔离与生命周期清理**
    - `TC-04`：验证前端同值去重不发起冗余调度、上报异常静默隔离不中断交互，以及 `finish` / `destroy` / `pagehide` 在关闭连接前调用 `updateModelContext(null)` 清空上下文。
- **`@ipab/slide-template-viewer` 轻量模板预览上下文**
  - **状态同步与退出清理**
    - `TC-05`：验证初始挂载、Light/Dark 主题切换、自定义 payload 编辑与校验错误/恢复、重置为示例时的上下文上报，以及 `close()` / `pagehide` 清空上下文与错误隔离。
- **工程质量门禁**
  - **静态检查与覆盖率验证**
    - `TC-06`：验证全仓库 `pnpm check` 与 `pnpm test-coverage` 通过，且各包覆盖率维持 `>= 90%` 门槛。

## 部署测试（端到端／手工）

- **MCP Host 真实会话联调**
  - **页面级与模板预览上下文端到端感知**
    - `TC-07`：在 MCP Host 中分别打开 `slides-app` 与 `slide-template-viewer`，验证翻页、切换视图模式、切换主题/校验状态时模型侧上下文实时更新，退出会话后上下文被清空。
