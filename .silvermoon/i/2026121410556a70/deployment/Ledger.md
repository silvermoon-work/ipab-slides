# 部署记录（Ledger）

## 部署内容（部署了哪些东西）

- **当前目标源码提交**：`a8571728d38e70c076736f8dd6233f30c6c7a467`（分支 `main`）；原始实现为 `50d93c491d86d29398e1fb4fa30cc00db56c4c80`。
- **本地构建交付物**（经 `pnpm build` / `pnpm check` 重新打包生成）：
  - `bundles/slides-app/dist/app.car`（4,171,147 bytes）：包含自包含 `ui://ipab-slides/index.html`、页面级选择上下文、分页布局修复及选择优先摘要。
    - App CID：`bafybeig4zlqm6egnugfbovdf6qu6gwoh7h34gphnohqtgce2chfwrkqx7m`
    - `app.json` 引用的 source CID：`bafybeihwl75zuxaugfkkkksxgdukyozf3vu2bbmfrr4rnsfctjk7ugeqgi`
    - CAR SHA-256：`a107e26630844a4114117fe103c23bad933e96c693e59fbaf959b5bedc152056`
  - `bundles/slide-template-viewer/dist/app.car`（4,187,805 bytes）：包含自包含 `ui://ipab-slide-template/index.html` 与轻量模板预览上下文同步逻辑的 App Bundle。
    - App CID：`bafybeibzxrozczvbmi2krecagibgj3ostznkagut3aighldk2g2mfnecaa`
    - CAR SHA-256：`f4527f4885494818c40c64e26c78b814b2bf75d7b20411daa35ae8ceae59ad6a`
- **回滚说明**：本变更为纯前端视图层模型上下文增强，不改变 `deck.yaml` 格式、MCP Tools 契约或 Bundle Schema；如需回滚，只需切换回构建前 commit（`dfe9909`）重新构建 `dist/app.car`。

## Agent 自测记录（验了哪些东西）

1. 在 Node `26.15.0`、pnpm `11.28.12` 下执行 `TURBO_FORCE=true pnpm check` 与 `TURBO_FORCE=true pnpm test-coverage`，均退出 0。两份自包含 MCP App Bundle 均打包成功，全仓库格式化、构建、严格类型检查、lint、13 个测试文件中的 94 个测试和各包四项全局 90% 覆盖率门槛全部通过。此记录属于构建/实现证据，不是 TC-07 通过证明。
2. 审阅 `bundles/slides-app` 与 `bundles/slide-template-viewer` 改动，确认仅上报页面级与轻量预览上下文（不含 block 级选择、HTML/CSS 大文本），并在 `finish` / `destroy` / `pagehide` / `close` 退出路径于连接关闭前发送 `updateModelContext(null)` 清空上下文。

## 本机真实 MCP Host 验证与限制

- **初次现场**：旧候选视图在宽约 626/830px 的侧边面板中只显示工具栏和空白舞台，窄至约 432px 时内容可见。此缺陷由用户报告，并通过真实 Code 界面观察确认，不能被旧版单测通过所掩盖。
- **侧边修复候选**：会话 `s65`，App CID `bafybeic2zmn7obo26axddr2yqdgsfx3ahwr7h63sstfc2f2lvbure5hqjy`。Agent 实际观察到约 777px 宽的侧边视图正常显示封面；用户亲手完成宽窄切换、翻页及 Author/Play View 切换，明确反馈三项均正常。该候选尚未包含随后调整的摘要文字，不能冒充最终候选全部验证通过。
- **真实上下文信号**：用户的聊天附件实际包含 `cover` 第 1/5 页和 `why-open-slides` 第 2/5 页的 play 模式文本与结构化上下文，revision 为 0。这证明已有真实 Host 到对话的选中页上下文传递；并未证明所有轮询和退出路径。
- **最终候选入口**：本机 MCP Apps 会话 `s73`（run `6c2256cd-af00-4692-abf9-ad6ab2c19481`），已实际启动并检查为 active，App CID 与上方最终 `slides-app` CID 一致。输入 Bundle CID 为 `bafybeiacu6w5jx4a2gavtpete3sbvfvqpkt4dyvcm7h7cy63ijdfu3c7ie`，示例稿含 5 页、3 个 section。包含新的 `页码/总数: slideId` 摘要前缀。
- **最终候选摘要信号**：用户后续聊天实际附带 `4/5: numbers (play)` 文本摘要与匹配的 `UI Data` JSON（`slideId: numbers`、`slideIndex: 3`、`slideNumber: 4`、`template: metrics`、`sectionId: architecture-and-proof`、`revision: 0`）。这确认最终候选的新摘要格式、翻页与结构化选中数据均已进入真实对话；`UI Data` 是同一状态的结构化表达，不是另一页。
- **服务环境故障**：期间共享 Daemon 因拒绝历史会话状态而不可用。项目内 CLI rc.21 与本机已安装 rc.23 支持的终态原因集合不同；用户授权备份后恢复共享服务。实际检查时旧进程已经退出，故未强杀任何进程、未删除或改写历史会话；随后服务已由其他工作目录恢复。CLI 会话 API、MCP `daemon_status` 和最终候选启动均已实际恢复可用。不要在服务不可用时把残留气泡当成实时上报证据。
- **仍待真实验证**：真实 revision 修改后的上下文更新；finish/pagehide 清空；模板预览主题、非法 payload 与退出清空。TC-07 尚未整体通过，deployment 仍为 `consensus` 待明确接受。以上“显示正常”反馈不是 deployment 接受授权。

## 用户验收指引

1. **打开最终 `slides-app` 候选**（参考 `TC-07`，本机入口为上方 `s73`；Daemon 重启后需重新创建入口并复核 CID）：
   - 在支持 MCP Apps 的 Host 中导入 `bundles/slides-app/dist/app.car` 并打开一份包含多个 section/slide 的演示稿（及一份 0 slides 空 deck）。
   - 验证：初始打开、键盘/按钮翻页、大纲跳转、切换 Author View / Play View、由 Agent 修改 deck 触发轮询同步后，对话侧模型能直接感知当前选中页（`slideId`、`slideNumber`、`template`、`sectionTitle`、`viewMode`）。
   - 验证：点击 Finish 或关闭视图后，模型侧选择上下文被清空。
2. **可选验收 `slide-template-viewer` Bundle**：
   - 导入 `bundles/slide-template-viewer/dist/app.car` 查看任意 `slide-template` Bundle，切换 Light/Dark 主题、编辑合法/非法 JSON payload 及点击 Reset，确认模型能感知当前模板与校验状态，关闭视图后上下文清空。
3. 验收满意后，请回复确认接受 `deployment` 阶段，我再为你记录 `deployment` 的 `accept`（`authority: "user"`）事件并完成本 Idea 闭环。

