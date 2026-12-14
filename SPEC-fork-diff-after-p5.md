# P5 fork 差异清理记录（2026-10-05）

基线：`8983754b`（上游 merge-base）→ `0ebb9c83`（surface-tuning fork）→ 本分支（presentation-seam）。

## 已删除（纯视觉，迁移至 CC-TUI adapter）

| 原位置 | 内容 | 迁移落点（GeorgeDong32/pi-claude-code-tui） |
| --- | --- | --- |
| `src/tui/fleet-status.ts` CC-parity roster（默认展开、`● main`/`○ agent`、紧凑 tok·time 右列、行内 glyph 选择） | frame 化后归 CC adapter | `extensions/lib/cc-subagent-rows.ts` drawCcFleetFrame（字节级等价验证于 P2/P3） |
| `src/extension/index.ts` renderCall CC-parity 分支（label 标题、humanized 默认行、workflow manifest） | 回退上游形态 | `extensions/lib/cc-rows.ts` subagentCallSummary（既有） |
| `src/extension/index.ts` `workflowLaneKeys`/manifest 缓存（D 类） | 随 renderCall 回退失去消费者，删除 | CC 侧自有 `lanesOfWorkflow`（cc-rows.ts） |
| `src/tui/render.ts` 结果行 CC 化（运行中零行、⎿ 槽嵌套、"subagents" 复数） | 回退上游形态 | CC 工具行的 gutter 家族（ccResult，force 模式下） |

native adapter（`drawNativeFleetFrame`）现按上游语义绘制：非交互时折叠单行摘要 + `↓/← to inspect`，交互时帮助行 + 展开树 + 完整 token 格式。与 8983754b 原渲染器字节级等价（44/44 上游测试 + 双实现同状态对比验证；唯一保留差异见下）。

## 保留（非视觉定制 / 能力 / 文档）

| 类别 | 位置 | 理由 |
| --- | --- | --- |
| 非视觉：label 通道（模型契约） | **P9 起退役**——上游 0.90.0 原生 `label`（`schemas.ts` 顶层字段 + session/status 行）；fork 的 schema 条目、`tool-description.ts` GUIDANCE 已删 | CC 调用行读顶层 `args.label`，字段名不变 |
| 非视觉：checklist 措辞 | `workflow-checklist.ts` FALLBACK_PHASE_LABEL("Tasks")、"· " 分隔、running 措辞 | `formatWorkflowChecklistText` 被 `run-status.ts`/`async-status.ts` 的**模型可见 content 路径**复用（spec §11 明示检查项）；因此 native roster 的 phase 行也带 fork 措辞——与 8983754b 的唯一保留差异 |
| 非视觉：命令过滤 | `slash-commands.ts` /subagents-* 白名单、`watchdog/register-main.ts` 抑制 | 控制行为定制 |
| 能力：展示 seam | `presentation-seam.ts`、fleet-status frame 投影/coverage、extension 接线 | 通用接口提交，待上游 PR |
| 文档 | `CHANGELOG.md`、`SPEC-*.txt/md` | 过程记录 |

## 验证

- `npm run typecheck` 绿；fleet-status 44/44（8983754b 原测试）、presentation-seam 14/14、fleet-status-seam 4/4。
- 全量 `npm test`：3779 tests，失败全部属于已知环境集（macOS /var symlink、Herdr socket、render-helpers 宽度断言等，与 0ebb9c83 基线一致，无新增）。
- 双实现对比（8983754b worktree vs 本分支，collapse/expand × 20/40/80/120 列）：除上述 checklist 措辞外逐行一致。

## P6 上游更新演练（2026-10-05）

- 区间：`8983754b → 6826b054`（上游 15 提交）。
- 合并：仅 CHANGELOG.md 平凡冲突（双侧条目保留）；`src/extension/index.ts`（±59）、`async-job-tracker.ts`（±6）自动合并成功；`fleet-status.ts` / `render.ts` / `fleet-status.test.ts` 上游未动。
- 验证：typecheck 绿；fleet-status 44/44（8983754b 原测试）、presentation-seam 14/14、fleet-status-seam 4/4、render-helpers 除既有 flaky 2 项外全过（与合并前失败集完全一致，零新增）。
- **CC adapter 零修改**：协议 v1 主版本不变，本仓库对上游无内部 Map/私有类/文件路径访问——seam 达标判据（spec §11）成立。
- 端到端（合并后代码）：bridge probe→注册 `cc-tui`→CC 展开形态渲染→`stop()` 撤回→原生折叠摘要行恢复。
- 演练分支已删除（`drill/upstream-6826b054`，结果记录于此）。

## P10 上游更新（2026-12-15）：post-v0.90.0 → 5781b594（49 提交）

- 区间：`06611656 → 5781b594`（v0.90.0 之后 49 个未发布提交；215 文件，+9027/−3377），merge commit `8baaa0bf` + 适配 `7dcaa224` + 本记录；回滚点 tag `pre-p10-sync`、书签 `backup/pre-p10-merge`（都指向合并前的 `0d1d4a05`）。依赖（package.json / lockfile）无变化。
- **起因修复（`0d1d4a05`，先于合并落在 main）**：底栏 roster 的窗口起点只由选中条目在树里的下标决定、↓ 只在条目间移动，而 lane / phase / 嵌套行不是条目——选到最后一个子任务后窗口不再下滑，这些行永远留在 `↓ N more` 里；子任务数 ≤ 6 时窗口干脆不动（用户截图即此形：3 workers + workflow + 2 子任务，`↓ 1 more` 按不下去）。现在选中行是最后一个可选行时窗口滑到树底（钳制到选中行，保证它在屏内）；`rosterKeys()` 改按树序排条目——原按 `startedAt` 再 key 排序，时间戳打平时子任务排到包装行前面，按 ↓ 会在最后一行跳回上面的 workflow 行。两条用例（树序 + 能走到 lane 行；下方还有可选行时窗口仍跟随选择），第一条在旧实现上红；相关单测 110 + 集成 15 绿。
- 上游要点：**Breaking——`subagent` 拆成九个类型化小工具**（`subagent` 只启动；`subagent_agents` / `_status` / `_steer` / `_resume` / `_stop` / `_wait` / `_reply` / `_workflow`，另有 `contact_supervisor`），每请求工具文本约 2.3k token，codemode 会话首请求只声明 `subagent` + `subagent_wait`（约 1.05k）；bundled skill、`subagents_enable`、settings `toolActivation` 等删除，旧调用被拒绝不翻译，跨升级 resume 的会话首个请求没有 prompt cache。其它：`subagent_status` 显示上下文占用（`ctx 84k/200k (42%)`）、FleetView 子任务行带任务摘要（`task`）、Rex 标签页用会话名、Herdr Core 远程机器、notice 点名正在跑的 bash 命令、所有 TUI 行统一事实顺序、一批 resume / fork / widget 修复。
- 冲突 6 文件 15 块（merge-tree 预演 = 实际）：`extension/index.ts` import 取并集（上游已删 `guideView` / `withHeldBadge` / `withTeachingNotes` / `capFoldedMainWindowResult`，全仓无引用）；`async-job-tracker.ts` 的 options 与两处 `renderWidget` 调用同时带 `fleetCommand`（上游新第 5 参，保持位置以兼容上游集成测试的位置传参）与 `seamDraw`（fork，移到第 6 参；类型由按位置引用 `Parameters<…>[4]` 改为具名 `AsyncSeamDraw`）；`fleet-status.ts` step 条目取上游 `task`（上游删 `runLabel` / `workflowKey`），保留 fork 的帧投影结构并把上游 `renderEntry` 的变化移植到模块级原生适配器——`task` 画在 state 之后且不计入 `unclipped`（被它截断不算「workflow 进度被挡」，否则宿主会一直展开上方的 async 树），bottleneck 带 `toolStat`；seam 的 `PresentationAgentRow` 新增 `task`；`render.ts` 8 块——seam 段整段保留并与上游新参数并存（`fitAdaptiveWidgetLines(…, fleetCommand, seamCompose)`、`buildWidgetComponent(…, sessionCwd, fleetCommand, seamDraw)`、`renderWidget(…, fleetCommand, seamDraw)`、`update(jobs, ctx.cwd)`），`renderSubagentSummary` 的标签条件合并上游的 `management && tool ? tool` 与 fork 的 `workflow → subagents`；两个测试文件把 fork 的 `⎿` 沟槽约定套到上游新断言上（`✗ subagent · failed`、`subagent_status` 行、`subagent_reply({…})` 提示）。
- **渲染 seam 重接（`7dcaa224`）**：上游这轮改了 widget 组合三处，投影逐参数镜像——(1) 单 job：展开的 workflow（有 checklist 或已物化子任务）整卡由 `buildSingleWidgetLines(…, 0, fullTask)` 出，不再另起子行；(2) 多 job：头行 `fitOptionalSegment(width−4, …, widgetJobModelBadge, stats)`，明细 `widgetParallelAgentDetails(…, width−4, …, sessionCwd)`，header 新增 `modelBadge` 材料供适配器自绘；(3) 多 job：展开的 workflow 用 `widgetWorkflowCardLines` 整卡。特征测试的 `mount` 原先把适配器传进了 `fleetCommand` 位——seam 路径形同虚设、字节相等断言在拿 native 比 native；改为 `renderWidget(…, false, seamDraw)` 后才暴露 (1)；单行计数措辞跟上游（`1 agent running`），新增 2 个夹具。突变核对：去掉 (1)(2)(3) 任一即红；`width−4` / `sessionCwd` 两处现有夹具观测不到。**未镜像（合并前即如此）**：原生按溢出折叠 compact 卡片主体（`widgetLineBudget`）与 `+N more` 行的树前缀——适配器画的是不带前缀的裸行。
- fork 定制零丢失核查（9/9；逐文件比对 fork 相对上游的 delta，合并前后）：label 通道（上游原生，本轮未动）；checklist 措辞（14+/6− 不变）；slash 白名单（25+ 不变）；viewOnly details 抑制（`index.ts` / `types.ts` 不变）；presentation seam（render.ts 的 seamCompose / seamDraw 12→13 处；`presentation-seam.ts` 只多 `task` / `modelBadge` 两个字段；`index.ts` 接线不变）；⎿ chat 行（52+/11− 不变）；async surface frame（`PresentationSurface` 不变）；chord alias 门控（上游原生）；文档（CHANGELOG fork note + 本节）。
- 验证：tsc 绿；lint 发现集与合并前完全一致（9 条既有，全在 fork 专属文件）；unit 4618，失败 = 基线 2 个 render-helpers + 并发下偶发的上游新时序测试（`global-npm-root`、`run-child-session`，各自单跑 3 次全绿）；integration 1424，失败集与合并前同名同数（10 个，全在 `render-fork-badge` / `slash-commands`）；真机（无模型）：pi 1.10.0 + 本 fork + CC-TUI 冒烟，编辑器行干净、CC 底栏在、无报错，无 seam 回退诊断；roster 探针经 CC 适配器出图，选中最后一个子任务时窗口滑到底、phase / lane 行可见；seam 帧的 agent 行带 `task`。
- CC-TUI 跟进项：(a) 九个 typed 工具——`cc-rows.ts` 只对 `name === "subagent"` 出 CC 调用行，`subagent_*` 会落回 pi 默认渲染，且 `subagent` 的参数形状变了（无 `action`）【已适配：CC-TUI `cad21739` 给八个 typed 工具各出调用行、`tasks` 批次按 workflow lane 读，并把 force 模式的结果豁免从只含 `subagent` 改成 `subagent…` 命名空间规则——否则其余八个工具的 ⎿ 结果槽会被压成 3 行预览】；(b) seam 的 agent 行新增 `task`：对无 label 的步骤，fork 的 `label` 已经取了 description（与 `task` 同文），CC 适配器若显示 `task` 需避免重复；(c) async 头行的 `modelBadge` 材料可用。

## P9 上游更新（2026-11-28）：post-v0.84.0 → post-v0.90.0（169 提交）

- 区间：`e9a31b3e → 06611656`（v0.85.0–v0.90.0 及其后 40 个未发布提交），merge commit `a8d56b0e` + 适配 `6b5febdc`；回滚点 tag `pre-p9-sync`。node_modules 同步到 lockfile 的 pi 1.2.0（此前停在 0.87.0，合并前基线即以 1.2.0 重跑）。
- 上游 **Breaking：工具表面重构**——会话只声明一个极小 `subagent` 工具（一行描述 + 一个 `args` lift 容器字段），首次回复自带教学（`action:"guide"`），bundled `pi-subagents` skill 删除；`bg_wait` / `subagent_supervisor` / `subagents_enable` 全删（wait 能力并入 `subagent` 的 `nonBlocking`/`all`/`stopOnAttention` 字段）；`label` 原生化（2-4 词，session/status 行可见）；另：Program Resume（OSC 7577，pi 1.7）、后台 run 不再默认 30 分钟上限、stop/interrupt/dismiss 接受 id 列表、`withTeachingNotes`/`guideView` 结果渲染管线。
- 冲突 7 文件（merge-tree 预演 = 实际）：`CHANGELOG.md` 取上游（fork 的 `### Fork (presentation-seam)` 三行保留在 [Unreleased] 下）；`schemas.ts` 取上游删 bg_wait tolerant schema，**fork 的两条 `label` schema 条目退役**（上游原生 `label` 为唯一定义，`ModelProperties` 解构同步去掉 label）；`tool-description.ts` 取上游删除（`SUBAGENT_LABEL_GUIDANCE` 随之退役）；`index.ts` 两块 import 行合并（fork `drawNativeAsyncFrame` + 上游 teaching-notes / `liftArgsFields`；fork 残留无使用点的 `finalizeToolResult` / `isWorkflowScriptPath` / `removedModelWorkflowFieldError` import 删除）；`render.ts` 两块——`selectWidgetJobs`(fork) 与 `runningWidgetChildCount`(上游新) 并存，`renderWidget` 签名保留 `seamDraw`；`schemas.test.ts` 整块取上游（bg_wait 测试 + 上游随重构一并删除的 6 个 schema-pruning 测试）；`subagent-messages.test.ts` fork ⎿ 样式 + 上游新行（auto-resume、"wait:" 改名）。
- fork 定制零丢失核查（9/9）：label 通道 → 上游原生（CC-TUI 读的顶层 `args.label` 不变）；checklist 措辞（`workflow-checklist.ts` 自动合并）；slash 白名单（`slash-commands.ts` /subagents-*）；viewOnly details 抑制（`extension/index.ts`、`shared/types.ts`）；presentation seam（`render.ts` seamCompose/seamDraw 12 处、fleet-status、`index.ts` 接线）；⎿ chat 行（`subagent-messages.ts`，含上游新行）；async surface frame（PresentationSurface "fleet"|"async"）；chord alias 门控（`runner-aliases.ts` 与上游逐字节一致，fork 多出的 pi-schema presence check 已在上游）；文档（CHANGELOG fork note + 本 SPEC）。
- **渲染 seam 重接（6b5febdc）**：上游重写 widget 组合后 fork 投影族落后三处——fullTask 规则（展开且恰一个 running child 显示整任务）未传入、checklist 的 `liveWidget` 展开未传、单 job 布局条件比上游多了 `!children` 且手工拼头（有子节点的根落到树形布局、折叠 workflow 多出原生没有的 "async subagent" 标题、折叠 parallel 压缩被跳过）。现在投影把 `fullTask`（同 `runningWidgetChildCount` 算法）与 `liveWidget: true` 按原生调用逐参数镜像，单 job 布局直接从 `buildSingleWidgetLines` / `compactSingleWidgetLines` 拆 title/summary/rows，`singleWidgetTitle` 退役。characterization 新增 4 用例钉 seam ≡ native 字节；fullTask / liveWidget 两条线程各自 load-bearing（任一去掉即红）。
- **chord 结论**：pi 1.7.0 整棵 `@earendil-works` 树零 chord import；fork 与上游 main 的 `resolveHostPeerAliases(pi 1.7.0)` 均 `missing=[]`、10 aliases、0 chord。上游 `fix/2026-host-chord-aliases`（9 月、版本号启发式 <0.85）已被上游 main 的 manifest 门控取代，**不合并**。此前的 chord 报错为 pi 运行中被升级的混载态。
- 验证：tsc 绿；unit 4498/4518，失败集 = 基线 2 个 render-helpers（`✗ write 1 failed` / `writers 1 active`）+ 1 个 npm-root 时序 flaky（单跑绿）；合并前基线 12 个失败中 10 个随上游修复 / 依赖同步消失。真机（无模型）：以 `resolveHostPeerAliases(已装 pi 1.7.0)` 的别名表走 `runner-peer-preload.mjs`（`PI_ASYNC_NATIVE_RUNNER=1`），10 个 host peer specifier 全部可导入，`subagent-runner.ts` 模块图加载成功——子进程可到达读取 job config 一步；模型调用段未 headless 验证，部署后由真机会话收口。
- CC-TUI 跟进项：`args` lift 容器形态（`subagent({args:{…}})`）下 `subagentCallSummary` 会显示 JSON，需解包一层——单独 patch，不混进本同步。

## P8 上游更新（2026-11-02）：v0.82.1 → post-v0.84.0（63 提交）

- 区间：`35d45d98 → e9a31b3e`（v0.82.1 → v0.84.0 后未发布修复），merge commit `b2cee5fb` + 测试适配 `5c706090`；回滚点 tag `pre-p8-sync`。
- 冲突：仅 2 文件（merge-tree 预演）。`CHANGELOG.md` 按 P7 先例取 fork 侧（上游版本流由本节记录承载）；`index-child-registration.test.ts` 取上游演进版后重新适配 fork surface。
- 上游关键修复落地：**#3066 fresh children placed on a machine**（serializeHerdrPiLaunch 只拒已存在 transcript 的路径，不再无条件拒 file storage——修复 Rex/Herdr pane 放置对 fresh child 必炸的问题，即本仓本次同步的起因）；workflow script 进程隔离（#3104，security）；#3049/#3052/#3053 等修。
- fork 定制零丢失核查（9/9）：label 通道（schemas/tool-description GUIDANCE）、checklist 措辞（迁至 `src/workflows/workflow-checklist.ts`）、slash 白名单（迁至 `src/slash/slash-commands.ts`，/run + subagents-* 抑制）、viewOnly details 抑制（extension/index.ts）、presentation seam（render.ts seamCompose/seamDraw 12 处，上游本轮仅改 render.ts 且自动合并成功）、⎿ chat 行、async surface frame（PresentationSurface "fleet"|"async"）、pi 1.3.0 chord alias 门控（runner-aliases.ts）、上游未触碰其余定制文件。
- 测试适配（5c706090）：slash 白名单 pin 六命令集（prompt-workflow 保持抑制）；⎿ chat 行断言；async widget rows 展开三行形态（上游 fanout orchestration 活动 ⎿ 行 + 单 run 自有 title line）；summary inline 全状态 ⎿ gutter（f600aaae 约定，P7 测试欠账——顺带还上 2 个 P7 遗留稳定失败）。
- 验证：tsc 绿；unit 4330/4350，稳定失败集 = pre-p8 基线完全一致（render-helpers×2 + host-peer×1，零新增）；npm-discovery 超时项单跑绿（并发时序 flaky）。

## P7 上游更新（2026-10-25）：v0.79.1 → v0.82.1（213 提交）

- 区间：`95683a44 → 35d45d98`（v0.79.1 → v0.82.1），merge commit `786cdbb4` + 测试适配 `73103467`。
- 冲突：69 文件（merge-tree 预演 201 块）。解法：除 7 个 fork 定制核心文件外全取上游（fork 侧"增量"大半是 v0.79.1 同步内容，已被上游演进吸收）；核心文件逐块合并——label 通道（schemas/tool-description/types 的 AsyncJobState.label）、seam（render.ts 的 seamCompose/seamDraw 与上游 elapsedSuffix 并存）、f600aaae ⎿ 行（subagent-messages 保 fork 组件，吸收上游 customMessageText helper 色与 auto-resume kind）、watchdog（上游 slashCommand 选项 + fork viewOnly details）。
- 移植回上游版之上：async-job-tracker 的 `rerenderAsyncWidget` + `seamDraw` option（fork seam 重绘依赖）；skills references 目录随上游瘦身删除。
- 测试适配：特征 pin 补 elapsed 后缀；⎿ 系测试恢复 fork 版 + 移植上游 auto-resume/enableSlashCommands 测试（后者适配 fork 白名单）；view-only 测试期望上游 `<pi_subagents_notice>` 包裹标记（非幂等 by design，旧包裹回灌断言退役）；schemas 预算恢复 fork 的 2200/2550（+label）。
- 验证：tsc 绿；unit 4264/4287，失败集与合并前基线名集合零新增（6 个全为已知环境 flaky）。真机：同步子代理往返（label 标题 + ⎿ completed 行）与 async 后台任务（single · running 行 → 完成自动唤醒回传）全通。
- **内存量化（post-GC，15M 会话挂载，真机包加载形态 A/B）**：407.5M → 295.2M（**-112M / -28%**）。注：上游 bundle（#3006）是 npm 发布产物（dist-pkg，build:pkg 生成），git 安装按上游设计仍走 `pi.extensions=./index.ts` 源码加载——本收益全部来自上游代码瘦身（skill 10.6k→3k、role prompts 去重、每请求工具文本瘦身等）。
