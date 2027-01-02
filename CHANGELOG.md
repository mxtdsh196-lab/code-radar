# Changelog

## 3.1.20 — 2027-01-01

- **子包默认启用**：`code_radar_score`、`process_radar_score` 的 `enabledByDefault` 改为 `true`，装包后评分工具直接可用。
- **文档补齐安装/启用步骤**：README 安装节新增 `operit2 package enable code_radar_score` / `operit2 package enable process_radar_score` / `operit2 package show com.operit.code_radar` 核验与依赖说明。
- **修正默认行为描述**：默认只提示、不自动跑分（`autoScore=false`），在雷达控制台或 `/radar on` 显式开启后才自动评分。
- **绝对路径示例**：AI 主动调用评分的示例改为 `/abs/path/to/project/src/app.py`，并说明相对路径按当前终端工作目录解析、同名文件请带项目路径。
- 保留前版修复：核心函数缺失导致钩子静默失败、跨项目后台打分、配置目录 owner 不一致、密钥扫描误报、非代码文件假高分、外部项目兼容。
- 控制台与命令：`/radar status | on | off`，以及工具箱里的雷达控制台。

## 3.1.18 — 2027-01-01

- **修复 3.1.8~3.1.13 自动打分全静默失效**：`radarLocateProject` 函数在 core.js 重构时漏写，`onToolLifecycle` 每次调用抛 `ReferenceError` 并被 catch 吞掉。已补回并通过 `/radar status` 端到端验证。
- 修复 `recent`/`verdicts` 在 `onPromptFinalize`（无 hintFile 导致 root 未知）时读错 scope 的问题：改为聚合该 chatId 下所有 scope。

## 3.1.8 — 2027-01-01

- `/radar status` 显示最近一次自动评分结果（path/status/score/gates/时间），落盘 `last_verdict.json`。

## 3.1.7 — 2027-01-01

- 修复项目根探测失效（导致锁不住项目根、后台评分永远跳过）：`radarDetectRoot` 弃用带嵌套引号的 shell for 循环（`'$d/'$f` 把 `$d` 变字面量，实测计数为 0），改为 SafeExec 逐标志物 `test -e`。
- 移除临时诊断代码。

## 3.1.5 — 2027-01-01

- `/radar status` 附带 `[diag]` 运行计数（临时诊断用）。

## 3.1.4 — 2027-01-01

- 恢复自动评分的项目范围限制 `inProjectRoot()`：开启自动打分后，只评当前锁定项目根下的文件（v3 重写时漏掉）。
- 配置目录统一 `getConfigDir()`（不带参，owner 为 toolPkgId），消除 hook 与 UI 模块在不同 owner 上下文下读到两份配置的风险。

## 3.1.3 — 2027-01-01

- 新增斜杠命令 `/radar [status|on|off]`：命令行直接开关自动打分（同一 config.json），可脚本化操作控制台设置。

## 3.1.2 — 2027-01-01

- route 与 route id 用独立名 `code_radar/console`（避开上次失败注册的残留路由冲突）。

## 3.1.1 — 2027-01-01

- 修复导入报错 Duplicate toolpkg ui route id：ToolboxUiModule 与 UiRoute 的 id 分开命名（code_radar_console / code_radar_console_route）。

## 3.1.0 — 2027-01-01

**新增「雷达控制台」可视化面板**（工具箱内 + 聊天输入菜单入口，Compose DSL，同款破甲控制台风格）：

- 总开关：写文件后自动打分（默认关，只提示不跑分）；
- 提示内容：门禁原因开关、非代码文件是否入提示（默认关）；
- 台账目录：按对话锁定开关；每轮最多提示文件数。
- 配置持久化到 `ToolPkg.getConfigDir()/config.json`（VFS 读写，不走 shell），写入后读回校验；hook 每轮 3 秒缓存重读，下一轮生效。

## 3.0.7 — 2027-01-01

- 修复 SafeExec 的 CR_EC 标记剥离：正则误写成字面 `\\s*`，残留标记导致 JSON 解析失败（「no verdict (exit=0)」的真凶）。

## 3.0.6 — 2027-01-01

- 宿主 JS 引擎无 `btoa`：radarB64 手写 UTF-8 安全 base64，roundtrip 验证通过。

## 3.0.5 — 2027-01-01

- **脚本落地改为 base64 管道**：`radarWriteFile` 弃用 heredoc（`printf %s <b64> | base64 -d > path`），消除转义/分隔符冲突这一类问题；三处写入统一走它，写入后 `[ -s ]` 验证。

## 3.0.4 — 2027-01-01

- `__CORE__` 注入标记补进三个模板（此前 build_pack 的替换从未命中，包文件缺 core 定义导致 crLog/radarSq 未定义）；release_check 已含 `node --check`，但函数引用错误要到运行时才炸——3.0.3 的教训：语法检查 ≠ 引用检查。

## 3.0.3 — 2027-01-01

- 修复 `crLog is not defined`：日志 helper 移入 core.js 单一真源（process/score 模板引用但未定义）。

## 3.0.2 — 2027-01-01

- **脚本落地文件丢失自愈**：三个 JS 入口的 `ensure*` 不再只信内存变量——每次调用先 `test -s` 验证脚本文件真实存在，丢失则重新从包资源解出。修复「/tmp 文件被清后工具永久失效」。
- 修复过程：删掉 /tmp 文件后仍返回旧结果 → 揭示 `if (PROCESS_PY) return true` 的假就绪。v3 验收矩阵「hiddenExec 超时后队列能恢复」一项的前置条件。

## 3.0.1 — 2027-01-01

- 打包顺序修复：3.0.0 的 zip 里 process_radar.py 是修补前的旧版（外部项目兼容未生效）。3.0.1 重新同步资源。

## 3.0.0 — 2027-01-01

**架构重构**：JS 三处重复代码收敛到 `src/core.js` 单一真源，`tools/build_pack.py` 生成 dist。

- **SafeExec**：统一 shell 执行入口，argv 引用拼接 + 退出码白名单（FAIL=1/BLOCKED=2 是 CI 约定）。
- **Scope 状态层**：scope = chatId+projectRoot（双 hash 脱敏），上限 64 个；状态文件优先 `ToolPkg.getLocalDataDir()/state/`，不再硬编码 `/storage/...`。
- **ProjectLocator**：显式 dir > 已锁目录 > 标志物探测（含 package.json/pyproject/Cargo.toml）；失败返回 UNAVAILABLE 不猜。
- **外部项目兼容**：版本一致性需 ≥2 个版本源；无 artifact/REQ 不再误拦；无 manifest 的普通 Python 项目可评分（FAIL 32.5 而非 BLOCKED）。
- **发行门禁**：新增 `tools/release_check.py`（26 项检查：版本/sha/zip 内容/资源一致/语法/自测/gitleaks 标记），不通过禁止发布。
- **SECURITY.md**：写明最小权限模型（默认只提示、默认只读、autoScore 需显式开启）。

## 2.2.1 — 2027-01-01

- 补齐 2.2.0 漏掉的两处：`top_errors` 只返回 category+count（patch 中断导致没写入）；外部项目兼容（`_find_any` 发现行）实际未落盘，本次重打补丁并验证。
- `manifest_path` 不参与版本一致性比较；`--no-discover` 显式路径优先。

## 2.2.0 — 2027-01-01

按市场二轮审核 7 条逐项修复：

1. **对话隔离**：RECENT/VERDICTS/评分队列全部以 chatId 为键；取不到对话标识直接跳过记录与注入。
2. **STATE 写入校验**：`--write-state` 写后读回比对，失败抛错；JS 层再验 `[ -s STATE.md ]` 才返回 `verified:true`。
3. **默认只提示不自动评分**：新增 `.code_radar_settings.json`（`autoScore:true` 才开启后台评分）；hint 文案区分两种模式；简介列清计分/门禁/参考三项。
4. **根目录探测不回退**：探测不到标志物就返回空、不锁台账（不再锁进子目录）；显式传入 `project/dir` 时加 `--no-discover` 不再上跳。
5. **外部项目兼容**：manifest 发现支持 `manifest.json/package.json/pyproject.toml/Cargo.toml`；artifact 支持 `*.toolpkg/*.tar.gz/*.zip/*.whl`；双方缺一 sha 门禁不触发。
6. **并发脚本就绪**：共享一次 `AUTO_PROMISE`，两个脚本写入后 `[ -s ]` 验证非空才标记就绪。
7. **日志原文不出上下文**：`top_errors` 只返回 `category + count`（如 `nonzero-exit ×3`），不再带错误原文片段。

## 2.1.1 — 2027-01-01

- **非代码文件不再假高分**：原先 `.sh` / `.txt` / `.md` 上 FixMySlop 扫描 0 行却给 `slop_score=0`，凑出 0.15 权重让 `den>0`，绕过「无评分器」门禁，出现 PASS 100 / 99.38。
- 修复两层：collect.py 对非代码扩展名直接标 `non-code file`；code_radar.py 对 `lines_scanned == 0` 的 FixMySlop 判 unavailable 并重算权重。门禁 `not-scored`，`score=null`。
- hint 对非代码文件改为「非代码文件，不评分（不产生质量分）」，不再报「已自动评分 PASS」。
- 实测：README.md / market-description.txt / /tmp/bigfiles.sh 均 `BLOCKED / not-scored`；good.py 仍 PASS 92.23；`--self-test 7/7`。

## 2.1.0 — 2027-01-01

- **台账目录按对话固定**：从 hook payload 取 `chatId`（生命周期 `runtimeContext.chatId` / finalize `metadata.chatId`），首次写入时由 `detectProjectRoot()` 推导项目根并锁进 `.code_radar_chats.json`（chatId → dir），同对话后续写入复用该目录，不再重算。
- **AI 可自定位置**：`process_radar_score` 新增 `dir` 参数（与 `project` 等价），AI 可自行指定台账目录。
- 跨项目兼容：项目不在 `projects/` 下也能按自身标志物（.git / README / CHANGELOG / manifest / operit-pkg / docs）定位。
- 实测：本对话 chatId `a9e29f6e…` 首次锁定到 code-radar 根，第二次写入无重复锁定。

## 2.0.3 — 2027-01-01

- `process_radar_score` 加载脚本增加 `[proc_auto]` 日志：resource 路径、失败原因；定位到“Terminal session already has a command in progress”是失败主因（工具调用与终端会话争用）。
- 噪声过滤补充该终端冲突签名；修后本项目 PASS 92.5（error_recurrence 1）。

## 2.0.1 — 2027-01-01

- **自动文档自寻项目根**：`discover_root()` 从传入路径往上找（有 `.git` 或有 ≥2 个标志物：README/CHANGELOG/manifest.json/operit-pkg/docs）。传子目录 `operit-pkg/code_radar/packages` 或文件 `docs/PROCESS_RADAR.md` 都能正确落到项目根。
- `STATE.md` 用 `state_path()` 写到根；aggregate 也先解析根再算。实测：传 `packages/` 与 `docs/PROCESS_RADAR.md` 均输出根状态。

## 2.0.0 — 2027-01-01

- **新增过程维度（v2.0）**：新子包 `process_radar_score` + `resources/process_radar.py`，三维 保真度 0.5 / 效率 0.3 / 恢复力 0.2，带硬门禁（版本不一致 / REQ 缺原话 / sha 不一 / 错误复发≥2）。
- **实测**：对本项目跑出 BLOCKED（manifest 2.0.0 vs 文档 1.9.7、sha 不同），同步后转 PASS 92.5（fidelity 65 / efficiency 75 / recovery 100）。
- **新增过程台账**：`REQ.md`（11 条，带原话+验收+证据）、`STATE.md`（自动生成）、`AGENTS.md`（agent 入口）。
- **噪声过滤**：efficiency 只算项目自身错误，embedding HTTP 429 等环境噪声不计（error_recurrence 4→1）。

## 1.9.7 — 2027-01-01

修复自动评分暴露出的 5 个问题：

- **密钥门禁误报**：AILINTER 的 `generic-api-key` 会把 `ailinter.secrets_found` 这类标识符串当密钥（`code_radar.py:250` 自打 BLOCKED）。改为按 `rule_id` 区分：特定 provider 规则（aws-access-token 等）才计门禁，`generic-api-key` 降为 `secrets_low_confidence` 仅参考。实测：真密钥 confident=1、误报词 confident=0，`code_radar.py` 从 BLOCKED → **PASS 82.44**。同时给本文件该行加 `# gitleaks:allow`。
- **hint 带门禁原因**：`buildBlock` 现在列出 `gate reasons`（如 `ailinter secrets_found=1`），不再只有“门禁命中 N 项”。
- **自动评分不再跨项目**：`sameWorkspace()` 过滤掉其他项目路径（`/root/ai_pdf_build` 等），不再把无关文件混进 hint。
- **路径正则收紧**：`SHELL_PATH` 扫描结果排除 URL 残留（`//host/path`）和域名片段。
- **去抖 4s**：`enqueueScore` 对同一文件 4 秒内的重复触发只排一次，避免刚改完就打分。
- 新增 `docs/UPSTREAM.md`：所有采集器与过程设计的上游 / 出处（DORA、Manus、Anthropic、Chroma、LongMemEval、AGENTS.md、spec-kit）。

## 1.9.6 — 2027-01-01

- **自动评分**：`dist/main.js` 检测到写入后在后台队列跑真评分（`enqueueScore` → `pumpScore` → `scoreOne`），verdict 写进下一轮 `<code_radar_hint>`，不再只给提醒。
- **退出码容错**：`code_radar.py` 对 FAIL 按 CI 约定 exit 1，原先被 `hiddenExec` 当异常抛出 → 现在 `scoreOne` 末尾 `; true` 屏蔽退出码、从 stdout 解析 verdict（FAIL/BLOCKED 也正常出分）。
- **实测**：日志 `[cr_auto] queued → verdict`：`/tmp/cr_probe2.py` PASS 99.75；`/root/ai_pdf_build/README.md` PASS 99.38。

## 1.9.5 — 2027-01-01

- **多语言权重修复**：`slop-detector --json <file>` 对 Go/Rust/JS/TS 返回项目形态 JSON（`weighted_deficit_score`），`collect_ai_slop_detector` 原先只读单文件形态 `deficit_score`，导致这些语言上 0.60 主权重静默失效。现在两种形态都接受并记录 `shape`；Rust 实测 `coverage=1`，三项加权全开。
- **采集器语言边界明确**：`slop-detector` 真实支持 Python/JS/TS/Go/Rust，Java/C++ 等返回明确不可用原因；`SLOT_EXT` 与之对齐，不再对不支持的语言白跑。
- **实测矩阵**：Rust/Go/Java/C++/TS/HTML 六语言均可独立打分；Rust/Go/TS 三项加权全覆盖，Java/C++/HTML 由 AILINTER + FixMySlop 加权并依赖重归一化。

## 1.9.4 — 2027-01-01

- **修复 VFS 路径评分失败**：`write_file` 写入的文件路径形如 `/operitapp/outputs/...`（VFS），hint 原样给出但评分工具只在 proot 侧探测，导致「目标不存在」。现在 `resolveTarget` 先试 proot，再回退 `Tools.Files.read` 读出 VFS 内容并落到 RADAR_DIR 临时副本（保留扩展名供语言路由），评分后清理。实测 hint 中的三条 `/operitapp/outputs/...` 路径全部 PASS 100；`/tmp/cr-clean/good.py` PASS 92.23；不存在路径与特殊字符路径回归通过。

## 1.9.3 — 2027-01-01

按市场审核 8 条逐项修复：

- **版本对齐**：manifest / GitHub Release / 市场提交版本统一为 `1.9.3`。
- **相对路径解析**：评分工具不 cd 到脚本目录，先把 `target`/`proveBefore` 按 hiddenExec 真实 cwd 解析成绝对路径并 `test -e`，不存在直接提示。
- **缺依赖显式提示**：`collect.py` 记录 `missing_dependencies`；聚合层在无可用加权器时不再静默 FAIL，改为 `BLOCKED` + `dependencies` 门禁并给出安装命令与 CI 示例。
- **简介口径**：市场与包内文案统一改为「改动后自动提示，可主动调用评分」，明确改文件后只出提示、调用工具才出分。
- **禁止自动下载**：移除 `npx --yes karpeslop@latest`；只跑本机已安装的固定版本，扫描在临时副本中完成，绝不覆盖项目里的 `ai-slop-report.json`。
- **单文件范围**：单文件评分跳过仓库级 `rigour review`，其他文件的问题不会拦下本次评分。
- **加载竞态**：共享单次 `LOAD_PROMISE`，两个脚本全部写完才标记就绪。
- **计分口径透明**：verdict 增加 `scoring`，明列 `weighted` / `reference_only` / `gates_only`，注明 OpenCodeReview 只做预览、不展示不计分，RevHive 无 key 不计入总分。
## 1.9.2 — 2027-01-01

- 版本号三方统一：manifest / GitHub Release / 市场条目版本均为 `1.9.2`。功能与 1.9.0 一致，仅 manifest version 递增以消除市场版本冲突。

## 1.9.0 — 2027-01-01

- **自包含资源**：`collect.py` / `code_radar.py` 通过 `manifest.resources` 内嵌进 ToolPkg；`code_radar_score` 运行时用 `ToolPkg.readResource` 解出内容，写到 proot 可见的 `/tmp/.code_radar_pkg` 执行，彻底去掉开发机项目路径与硬编码 identity 路径。实测在没有任何本地项目目录的前提下 `good.py` PASS 92.23。
- **命令注入防护**：`target` / `proveBefore` / 输出路径 / heredoc 分隔符全部单引号安全引用（`q()` / `sq()`）；hint 只给 JSON 路径不拼可执行命令模板。实测 `a$(whoami).py`、`b\`id\`.py`、`c'quote.py` 均按普通路径处理。
- **回归**：`leak.py` 仍 BLOCKED（rigour FAIL / secrets_found / safe-anything high+critical）。

## 1.8.0 — 2026-12-31

- **权重校准**：24 文件 4 档植入缺陷语料，Spearman ρ：ai_slop_detector −1.00、ailinter −0.95、fixmyslop −0.95、codelens −0.95、jscpd −0.80。旧表 0.40/0.35/0.25 对 tier0/tier1 都打 100.0（无区分度）；新表 `ai_slop_detector 0.60 / ailinter 0.25 / fixmyslop 0.15` 得 100/88.2/73.7/BLOCKED 单调。markup 改 `fixmyslop 1.00`。revhive 移到非加权，coverage 0.65→1.0。
- **CI 入口**：`--fail-under N`（exit 0/1/2）、`--sarif PATH`（2.1.0）、`--target`、`--quiet`。
- self-test 7/7（新增 exit 码断言）。

## 1.7.2 — 2026-12-31

- 采集器并发：`/tmp/p1/dup` 45.97s → 9.93s（4.6×）。
- 终端写入也触发 hint：`TERM_WATCH` + `shellTouched()` + `unwrap()` + `fileExists` 双视图（hiddenExec `test -e` 查 proot 再回退 VFS）。

## 1.6.0 — 2026-12-31

- `slop-detector prove` 自动证据门禁：`--prove-before`，HOLD → BLOCKED。
- 语言路由：按扩展名跳过不适用采集器。

## 1.5.0 — 2026-12-31

- P2：接入 `karpeslop`、`codemetrics`、`detekt`（只支持 `--report sarif:`）。

## 1.4.0 — 2026-12-31

- P1：接入 `jscpd`（重复率）+ `safe-anything`（安全硬门禁）。

## 1.3.0 — 2026-12-31

- P0：接入 `ai_slop_detector`（`deficit_score`）+ `codelens`（health v2），均作 `extra_dimensions`。

## 1.2.x — 2026-12-31

- 评分工具子包 `code_radar_score`：AI 可主动调用。
- hint 指向工具调用，不再手敲命令。
- 双 `Tools.Files.exists` 校验。

## 1.0.0 — 2026-12-29

- Operit ToolPkg 自动注入：`tool_execution_result` 记录 + `before_send_to_model` 注入。
