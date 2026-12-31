# code-radar 外部项目整合调研（2026-12-31）

来源：GitHub API 实测（token 配额 5000/h），35 组关键词/topic（15 关键词 + 10 topic + 10 定向关键词），去重 448 个候选，深读 48 个 README。

## 分类总表

| 项目 | ★ | 语言 | 输出/分数语义 | 可接入性 | 建议角色 |
|---|---:|---|---|---|---|
| `flamehaven01/AI-SLOP-Detector` | 139 | Python | 0-100 每文件警告分，越高越差；57 规则；snapshot/prove 验证警告是否真修；JSON/MCP | 高：pip 可装，Python/JS/TS/Go/Rust | **替换/补强 FixMySlop；prove 可作「修复真实性」门禁** |
| `DropFan/codelens` | 8 | Rust | A-F / 0-100 健康分，六维；JSON/SARIF/OpenMetrics；--fail-under / --baseline 回归门禁 | 高：Rust 单二进制，65+ 语言，MCP | **强候选：补结构质量/重复/热点/趋势；避免与 AILINTER 同维重复加权** |
| `davisweredev/kodeaudit` | 2 | Python | 确定性 0-100 项目健康分，分类扣分；JSON/HTML | 中：Python stdlib，AST 仅 Python | Python 项目结构/测试/依赖维度补充 |
| `pooriyayt/codepulse` | 22 | JavaScript | 0-100 健康分，complexity 30 / dup 25 / size 20 / deps 15 / nesting 10 | 中：Web 服务，ZIP/folder 上传 | 多语言覆盖广但需自托管服务，适合离线健康面板 |
| `bhvbhushan/vibecop` | 58 | TypeScript | 22 条确定性 detector，JSON；PostToolUse/afterFileEdit hooks | 高：ast-grep，零 LLM | 补 AI 代码反模式规则，hook 形态与 code-radar 一致 |
| `saikatkumardey/python-doctor` | 26 | Python | 0-100 Python 健康分 + 分类 + delta 状态 | 高：CLI JSON | Python 专项维度，带趋势 |
| `rsionnach/sloppylint` | 93 | Python | TOTAL SLOP SCORE（pts，越高越差）+ 三轴 Lies/Soul/Noise；--ci --max-score | 高：pip，Python only | Python AI slop 深度规则，替代或叠加 FixMySlop |
| `CodeDeficient/KarpeSlop` | 40 | TypeScript | slop index Noise/Lies/Soul 三轴 + Total（越高越差），对数按 kLOC 归一 | 高：npx，TS/JS | TS/JS 专项 slop 维度；补 FixMySlop 对 JS/TS 盲区 |
| `dmmulroy/anti-slop` | 6860 | TypeScript | Oxlint 规则集，无总分；已被 cloudflare/oxlint-config 吸收 | 中：需 vendored + oxlint | 规则库，不进加权；可作 TS/JS 规则源 |
| `Vinay-O/slopscore` | 4 | JavaScript | Slop Score 严重度×置信度按 kLOC 归一；85 detectors；SARIF | 高：npx 零依赖 | JS/TS/通用 slop 补充，自带 agent output |
| `duriantaco/skylos` | 1111 | Python | 质量/安全/重复/覆盖/技术债评分；--gate；JSON/SARIF | 高：Python CLI | **强候选：AI 改动门禁 + 技术债分 + 测试篡改检测** |
| `Heyosseus/sloppy` | 245 | PHP | 34 规则 PHP debt，Claude hooks | 仅 PHP | PHP 专项，非当前主流语言 |
| `smixs/code-quality` | 22 | TypeScript | 测试篡改/red flag 检测，非分数 | 中：git hooks | 门禁层：拦测试跳过/基线刷新 |
| `endrilickollari/debtdrone-cli` | 13 | Go | 复杂度/技术债 JSON；--fail-on | 高：Go CLI，11+ 语言 | 复杂度/技术债门禁 |
| `richardwooding/codemetrics` | 6 | Go | cyclomatic + cognitive 每函数；17 语言；--diff | 高：Go CLI | 复杂度维度，适合 diff 门禁 |
| `rebelopsio/boundary` | 6 | Rust | DDD/六边形架构 adherence score；JSON | 中：Rust | 架构维度（可选插件） |
| `stefkotidis-prog/ai-slop-detector-java` | 4 | Java | Java AST slop score 0-100%；exit 0/1/2 | 中：Java jar | Java 专项 slop |
| `codewithasnari/nongeneric` | 11 | JavaScript | 82-rule UI anti-slop 静态检测 | 中：Node 脚本 | **补 HTML/CSS/UI 审美维度（AILINTER 空分区）** |
| `Armur-Ai/Trishul` | 109 | Go | AI 生成代码安全扫描；SARIF 2.1；block/warn hooks；MCP | 高：Go，支持 Claude/Codex/OpenCode | 安全门禁候选，补 secrets 之外漏洞面 |
| `awslabs/automated-security-helper` | 729 | Python | SAST/SCA/IaC 编排，SARIF/flat JSON；阈值门禁 | 高：Python，MCP | 重型安全层，适合 CI 而非每次编辑 |
| `argus-code-scanning/argus-codescan-mcp` | 30 | Python | SAST/SCA/secrets/IaC 统一报告 + SARIF + baseline diff | 高：CLI/MCP | 重型安全层，baseline diff 有价值 |
| `cdmx-in/security-review` | 54 | Python | 编排 Semgrep/gitleaks/TruffleHog/Trivy/osv-scanner/ZAP | 中：skill | 安全工具编排参考 |
| `allsmog/vuln-scout` | 27 | Python | Semgrep/CodeQL/Joern + STRIDE；SARIF/HTML；--fail-on | 中：Claude plugin | 深度安全门禁，非轻量 |
| `Aletheore/Aletheore` | 767 | Python | 13 语言证据图/依赖/变更影响/漏洞/密钥；air.json；MCP | 高：Python | 上下文层而非评分器，可为评分提供证据 |
| `JNZader/ghagga` | 3 | TypeScript | 17 静态工具 + 多模型投票；SARIF；commit anchor | 中：TS | 架构参考：多引擎投票 + anchor |
| `robertmeisner/hornbook` | 102 | JavaScript | 第二 AI 代理审查 + checks pass 才合并 | 中：需 Claude/Codex | 流程层参考，不是评分器 |
| `PrimeFoldTools/Andon` | 173 | Python | Stop hooks 阻止「未验证就宣称完成」 | 高：Python hooks | **「完成证据」门禁，防 AI 谎报 done** |
| `amElnagdy/guard-skills` | 1353 | None | 代码/测试/文档第二遍质量 gate skills | 中：skills | 方法论参考，不注入 |

## 不纳入 / 仅参考

- `FeedHive/ai-slop-detector` — 文案 slop 模式库，不是代码评分器（已在 README 记录）。
- `flamehaven01/AI-SLOP-Detector` 与 `FeedHive` 同名，前者才是代码工具。
- `dmmulroy/anti-slop` 已声明优先用 `cloudflare/oxlint-config`，自身仅作规则源。
- 大量 LLM PR-review bot（kodus-ai/openreview/openqodex/revora 等）是平台型，输出评论而非稳定可加权分数，适合做第二意见而非聚合维度。

## 优先增强顺序（按投入产出）

1. **P0 验证并接入 `flamehaven01/AI-SLOP-Detector`**：0-100 方向明确、JSON 稳定、有 `prove` 防假修，能直接补 FixMySlop 的语言与证据缺口。
2. **P0 验证并接入 `DropFan/codelens`**：65+ 语言、健康分、回归门禁、MCP；先以独立 `health` 维度报告，避免与 AILINTER 同维重复加权。
3. **P1 安全层补 `Armur-Ai/Trishul` 或 `awslabs/automated-security-helper`**：当前只有 secrets/critical_vulns，缺 SAST/SCA/IaC 广度。
4. **P1 防测试篡改与假完成：`duriantaco/skylos` / `PrimeFoldTools/Andon` / `smixs/code-quality`**：都是确定性门禁，适合 BLOCKED 而非加权。
5. **P2 语言专项**：Python `sloppylint` / `python-doctor`，TS/JS `KarpeSlop` / `slopscore`，Java `ai-slop-detector-java`，HTML/CSS `nongeneric` 82-rule。
6. **P2 复杂度/架构**：`richardwooding/codemetrics`、`endrilickollari/debtdrone-cli`、`rebelopsio/boundary`。

## 关键设计提醒

- 所有新工具的分数方向必须先实跑确认；slop/risk 类一律 `100 - s`，health/quality 类直接用。
- 不要把多个「综合健康分」同时塞进同一加权桶（AILINTER + codelens + codepulse 会三重计分），应分「结构质量 / AI slop / 安全 / 架构与债务 / 证据门禁」五类，每类选 1 个主源。
- 门禁类（prove/test-tamper/完成证据）只做 BLOCKED/WARN，不参与分数。
- 任何新工具接入前先跑 `--help` / 样例输出，确认 JSON schema 与 exit 语义（AILINTER `--quiet` 吞 JSON 的坑）。

## 第二轮 topic 广搜补充（高星/基础设施层）

第二轮按 GitHub topic + 星数门槛检索（`topic:code-quality stars:>500`、`topic:static-analysis stars:>1000`、`topic:ai-slop stars:>10` 等 10 组），又发现以下高价值项目：

| 项目 | ★ | 语言 | 定位 | 角色建议 |
|---|---:|---|---|---|
| `kucherenko/jscpd` | 6768 | Rust | 220+ 语言重复代码检测；SARIF/HTML/badge；MCP server + AI reporter | **P1 补「重复率」维度**（当前缺失），单二进制可装 |
| `erkamyaman/safe-anything` | 1408 | Rust | 110 规则 · 9 语言 · 15 lockfile + OSV.dev；扫描 agent 配置/hooks/skills；JSON/SARIF/MCP | **P1 安全+agent 配置门禁**，比 Trishul 覆盖更宽 |
| `millionco/react-doctor` | 15383 | TypeScript | React 确定性检查：state/effects/性能/架构/安全/a11y/可维护性 | P2 React 专项（有 React 项目时接入） |
| `detekt/detekt` | 7157 | Kotlin | Kotlin 静态分析，复杂度/代码味道报告 + SARIF | **P1 Kotlin 专项**（补齐当前 Kotlin 弱覆盖） |
| `stylelint/stylelint` | 11585 | JavaScript | CSS linter，含重复选择器等问题 | **P2 CSS/HTML 补强**（AILINTER 空分区） |
| `Super-Linter/super-linter` | 10717 | Shell | 多 linter 聚合（Docker） | 仅 CI 参考，移动端太重 |
| `reviewdog/reviewdog` | 9846 | Go | 任意分析器结果统一到 PR review / SARIF | 架构参考：统一报告层 |
| `semgrep/semgrep` | 18615 | C | 多语言模式化 SAST | 重型安全层，CI 可选 |
| `SonarSource/sonarqube` | 11305 | Java | Quality Gate + 可维护性/结构问题 + MCP | 重型平台，不作本地轻量源 |
| `AhmadHassan-BTed/CoDiver` | 4584 | Python | 统一代码质量/架构指标平台（Python AST + Java smells） | 参考聚合设计 |
| `phpmetrics/PhpMetrics` | 2627 | PHP | 复杂度/耦合/可维护性地图 + 架构漂移失败 | PHP 专项 |
| `coala/coala` | 3599 | Python | 统一 lint 聚合 CLI | 历史项目，维护活跃度需核实 |
| `Bearer/bearer` | 2826 | Go | 安全/隐私 SAST | P2 安全补充 |
| `miqdadbadjuber/anti-slop` | 12141 | Python | AI 生成 UI/文案/代码过滤规则 | 规则参考，不进评分 |
| `hyhmrright/brooks-lint` | 1635 | JavaScript | 6 个 Agent Skill（review/architecture/debt/test/health） | 方法论参考，不注入 |


## P0 实跑核验（2026-12-31，本机安装实测）

### `flamehaven01/AI-SLOP-Detector` → PyPI `ai-slop-detector` 3.25.0
- 安装：`pip install --break-system-packages --ignore-installed ai-slop-detector`（拉入 radon/pydantic/rich 等；与 langsmith/langgraph-sdk 的 websockets 版本有警告，不影响 CLI）。
- 单文件 `slop-detector --json <file>`：**没有 `score` 字段**，真字段是 `deficit_score`（0-100，越高越糟）；`status` 是 `clean` 或 `deficit`，**与分数语义独立**（`finding_summary.score_semantics: independent_of_weighted_deficit_status`）。
- 目录 `slop-detector --json --project <dir>`：主分 `weighted_deficit_score` / `avg_deficit_score`，并给 `finding_summary.severity.{critical,high,medium,low}`、`scan_coverage`、`file_results`、`js_file_results`/`go_file_results`/`rust_file_results`。
- **之前文档写的「0-100 score per file」在 JSON 里实际叫 `deficit_score`**；接入时不可读 `d.get("score")`，会全空。
- `snapshot` / `prove` 真跑通过：修掉 `empty_except` → `acceptance=REVIEWABLE, state=FIXED_CANDIDATE, reason=finding_gone`；把函数改名隐藏同一告警 → `acceptance=HOLD, state=HOLD, reason=symbol_removed`。**这是当前工具链里唯一能证明「警告是真修还是被藏起来」的确定性证据**，应做证据门禁而非加权分。

### `DropFan/codelens` → 0.4.3 aarch64 Linux 预编译二进制
- 本机无 cargo；直接取 release `codelens-0.4.3-aarch64-unknown-linux-gnu.tar.gz` 装到 `/usr/local/bin/codelens`。
- `codelens health -f json --health-model v2 <target>`：0-100 分（越高越健康，A-F），六维 `Complexity / FuncSize / CommentRatio / FileSize / NestingDepth / Duplication`；`confidence.coverage`、`assessment=scored|insufficient-data`。
- 实测：`good.py` 98.0 A；`leak.py` 97.5 A（**结构健康分高，但 rigour/secrets 仍是 BLOCKED** → 证明它不能替代安全门禁）；`Main.kt` 86.9 B；`util.c` 89.5 B。
- **关键坑**：`index.html` 虽在 `--list-languages` 中，但 `health v2` 返回 `score=0.0, grade=F, assessment=insufficient-data, dimensions=[]`。**必须按 `assessment == "scored"` 判可用**，否则 HTML 会吃一个假 0 分（和 AILINTER 假 99 是同一类陷阱）。
- 有 `--baseline` + `--fail-on-regression`（只拦新增退化，不翻旧账）和 `--fail-under`，适合做独立回归门禁。

### v1.3.0 接入落地状态（2026-12-31）

- 已完成：`collect.py` 增加 `collect_ai_slop_detector` / `collect_codelens`；`code_radar.py` 以 `extra_dimensions` 输出（方向已反转），不参与原加权桶；`code_radar_score.js` 转发 `extra_dimensions`；manifest 升 `1.3.0`，工具包已导入启用（md5 `bf8f429e2dd32dfc1856627d8b6e2034`）。
- 已实测：Operit 内 `package exec code_radar_score:code_radar_score` 对 `good.py` / `leak.py` 均返回含 `extra_dimensions` 的 verdict；`--self-test` 6/6；`package issues: 0`。
- P1 已完成：`kucherenko/jscpd` 重复率 + `safe-anything` 安全门禁（v1.4.0）；`Trishul` 实测依赖不全未采用。待后续：`prove` 自动门禁、P2 语言专项。

### 接入结论
- `ai-slop-detector` 的 `deficit_score` 可进 **AI slop** 维度（`100 - s` 反转），与 FixMySlop 同桶二选一或按语言择主；`prove` 做 **证据门禁**。
- `codelens health v2` 可进 **结构质量/债务** 维度，但**不要与 AILINTER 同桶加权**；建议先在 verdict 里以 `extra_dimensions.codelens_health` 报告 + 回归门禁，实测相关性后再决定是否替换 AILINTER 权重。

## P1 实跑核验（2026-12-31，本机安装实测）

### `kucherenko/jscpd` → v5.5.0 `jscpd-linux-arm64-musl.tar.gz`
- 安装 `/usr/local/bin/jscpd`。**GNU 构建下载反复 RemoteDisconnected，musl 构建一次成功**；两个都是 aarch64 Linux。
- `--reporters json --output <dir>` 写 `<dir>/jscpd-report.json`，主数在 `statistics.total.percentage`（重复行占比，越高越糟）、`clones`、`duplicatedLines`、`lines`、`formats`。
- **默认阈值对短文件太粗**：两文件 8 行重复克隆默认报 0；加 `--min-lines 3 --min-tokens 10` 后报 `percentage=57.142857, clones=2, duplicatedLines=8`（health=42.86）。
- 单文件无可比较对象时会输出 `Warning: jscpd analyzed no files` 且 `total.lines=0` → 必须标 `available=false`，不可当 0% 重复（满分）误报健康。

### `erkamyaman/safe-anything` → v1.2.1 `aarch64-unknown-linux-gnu`
- 安装 `/usr/local/bin/safe-anything`。`--offline --json --fail-on never <target>` 纯离线、JSON 稳定、约 160ms。
- 实测 `leak.py`：`findings` 2 条（`secret.hardcoded-password` high + `secret.openai-key` critical，CWE-798/OWASP A07）；`good.py` 0 条。支持 `--baseline` 与 `--sarif`。
- 定位：**硬门禁**（high/critical 即 BLOCKED），不进加权分。

### `Armur-Ai/Trishul` → v0.2.2 `trishul-ci`（实测后不作主门禁）
- 安装 `/usr/local/bin/trishul-ci`。实测对 `/tmp/cr-fixture` 输出 `scan_errors`：`ansible-lint` / `detect-secrets` / `bearer` / `secretlint` 四个底层工具未安装，且对 `leak.py` 报 0 findings（`total=0`）。
- 结论：**当前环境依赖不全，静默漏报风险高**，不作为主安全门禁；仅留作 PR diff/基线模式备选（需补齐依赖后重评）。

### v1.4.0 已接入状态
- `collect.py` 新增 `collect_jscpd` / `collect_safe_anything`；`code_radar.py` 在 `extra_dimensions` 输出 `jscpd`（反转健康分）与 `safety`（计数/分布），`safe_anything` high+critical 进硬门禁；`manifest` 升 `1.4.0`，工具包已导入启用（md5 `0a20348ca908e5fbdd6ff014c8f65ec8`）。
- 实测：Operit 内 `package exec` 对 `/tmp/p1/dup` 返回 `jscpd health=42.86` 但主分 91.5（独立信号）；`leak.py` 三条门禁（rigour + secrets_found + safe_anything）。

## P2 实跑核验（2026-12-31，本机安装实测）

又跑 6 组定向词（`slop index` / `vibe code quality score` / `AI generated code linter` / `claude code quality hook` / `code slop score CLI` / `cognitive complexity gate`），深读 12 个 README。

### 接入（v1.5.0）
- **CodeDeficient/KarpeSlop**（40★，TS/JS）：`npx --yes karpeslop@latest <dir>` 默认写 `ai-slop-report.json`；`--report` / `--fail-on` **实测报 unknown option**；`slopIndex.total` 按千行归一（Noise/Lies/Soul 三轴）。实测 JS slop 夹具 total 44.73 → health 55.27。
- **richardwooding/codemetrics** 0.13.1（aarch64 Linux release）：`-f json` 输出每函数 cyclomatic/cognitive（17 语言），无总分；仅作 `extra_dimensions.codemetrics` 证据，cognitive≥15 标热点（`Main.kt` findAll=16）。
- **detekt/detekt** 1.23.8（`detekt-cli-1.23.8-all.jar`，本机 Java 21）：**`--report json:` 不生效，只有 `sarif:`**（`txt/xml/html/md/sarif`）；exit 2 有 finding 属正常。实测 `Main.kt` 7 warning（NestedBlockDepth/EmptyCatchBlock/SwallowedException/MagicNumber 等）→ `warning>=5` 硬门禁。

### 实测后否决 / 备选
- `be-wise-be-kind/thai-lint` 0.25.1：`dry`/`nesting` 对重复夹具与 `Main.kt` 均报 0，信号弱，不接。
- `rohaquinlop/cognity` 0.1.0：aarch64 二进制缺动态库，`cannot execute: required file not found`，不接。
- `rebelopsio/boundary` 0.27.0：无 DDD 分层的项目 `overall=0.0` 是「无结构」而非真低分，`layer_conformance=100` 与 overall 冲突，容易误判，不接。
- `skew202/antislop`、`zeroFhacker/vibeguard`、`tisankanj/slop-check`、`WhiteBite/stop-ai-slop`、`Seinarukiro2/wraith`、`perrystreetsoftware/Harmonize`：规则/语言覆盖与已接入工具重叠或需特定生态，留作参考。

### 当前工具链（v1.5.0，12 个采集器）
`ailinter` / `fixmyslop` / `revhive` / `rigour` / `ocr` / `slop-detector` / `codelens` / `jscpd` / `safe-anything` / `karpeslop` / `codemetrics` / `detekt`。
其中进入原加权桶的仍是 5 个（AILINTER/FixMySlop/RevHive + Rigour 门禁 + ocr 证据），其余全部在 `extra_dimensions` 或硬门禁中报告，**无重复加权**。

## v1.6.0 收尾（2026-12-31）

- `slop-detector prove` 接入为自动证据门禁：`collect.py --prove-before`，`code_radar_score` 可选参数 `proveBefore`；`acceptance=HOLD` → `BLOCKED`。实测未修 `PERSISTS=1`、真修 `REVIEWABLE/FIXED_CANDIDATE=1`、改名藏告警 `HOLD/symbol_removed`。
- `target_exts()` 语言路由：按扩展名集合跳过 `karpeslop`（无 JS/TS）、`detekt`（无 Kotlin）、`ai_slop_detector`（无 Py/JS/TS/Go/Rust）；混合目录不裁剪。
- 13 个采集器（`ailinter/fixmyslop/revhive/rigour/ocr/ai_slop_detector/codelens/jscpd/safe_anything/karpeslop/codemetrics/detekt/prove`），原加权桶仍只含 5 个，其余为 `extra_dimensions` 或硬门禁。

## v1.7.2 性能与覆盖（2026-12-31）

- `collect.py` 并发：ThreadPoolExecutor 并行 13 采集器，`/tmp/p1/dup` 45.97s → 9.93s（4.6×），verdict 不变（PASS 91.5）。
- 终端写入触发注入：`TERM_WATCH` 6 个工具名 + `shellTouched()` 从 command 识别写入形态与路径（支持 `cd X && echo > a.py`）+ `unwrap()` 拆 package_proxy 与 package 前缀 + `fileExists` 先 hiddenExec `test -e` 查 proot 再回退 VFS。实测 `_term_probe7.txt` 注入成功。
- 对应坑：只加 TERM_WATCH 不够——①`SHELL_WRITE_HINT` 的正则曾被 Python 转义写坏（`` 变退格符，`cat -A` 显示 `^H`），修回后要 node 实测；②`Tools.Files.exists` 只查 VFS，proot 侧文件必须 `test -e`。

## v1.8.0 CI 入口 + 权重校准（2026-12-31）

- CI：`--fail-under N`（1=低分、2=BLOCKED）、`--sarif PATH`（2.1.0，门禁 error + 低分维度 warning）、`--target PATH`、`--quiet`。实测 exit 0/1/2 与 4 rules / 4 results 正确。
- 权重校准：24 文件 4 档植入缺陷语料（`calibrate/`），Spearman ρ：ai_slop_detector −1.00、ailinter −0.95、fixmyslop −0.95、codelens −0.95、jscpd −0.80。**旧表 tier0/tier1 都是 100.0（无区分度）**；新表 `ai_slop_detector 0.60 / ailinter 0.25 / fixmyslop 0.15` 得 100/88.2/73.7/BLOCKED，单调。markup 改 `fixmyslop 1.00`。revhive 移到非加权，coverage 0.65→1.0。
- 限制：语料是人造四档、n=24、全 Python；ρ CI 约 ±0.08；ai_slop_detector 单源 0.60 偏重。下次加真实项目与反例。
