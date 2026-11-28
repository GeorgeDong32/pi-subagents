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
