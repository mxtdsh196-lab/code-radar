# code-radar

给 AI 写代码打综合分：13 个采集器各自输出结构化结果，归一化加权 + 硬门禁，得到一个 0-100 的健康分。

改动文件后自动提示，可主动调用评分出分，不靠手打 prompt。包形态是 Operit ToolPkg：改文件后在下一轮消息前自动附上 `<code_radar_hint>`，同时暴露 `code_radar_score` 工具让 AI 自己跑。

```
改代码 ──► 采集 13 个工具 ──► 归一化（同向化）──► 门禁 ──► 加权 ──► verdict JSON
            collect.py              code_radar.py
```

## 功能

- **一句话跑分**：`code_radar_score(target)` → `status` / `score` / 各维度健康分 / `gates`
- **13 个采集器**：AILINTER、FixMySlop、RevHive、Rigour、OpenCodeReview、slop-detector、codelens、jscpd、safe-anything、KarpeSlop、codemetrics、detekt、prove
- **硬门禁不可稀释**：密钥、严重漏洞、Rigour FAIL、安全高危、Kotlin error、`prove` HOLD → `BLOCKED`，`score=null`
- **不会静默变 0**：某维度 unavailable 时权重重新归一化，`coverage` 报告实际覆盖
- **多语言**：Python / Java / Kotlin / C-C++ / Go / Rust / JS-TS / HTML-CSS
  - 三项加权全覆盖（`ai_slop_detector` + AILINTER + FixMySlop）：Python / JS-TS / Go / Rust
  - AILINTER + FixMySlop 加权 + 其余参考维度：Java / C-C++ / Kotlin
  - 标记语言（`fixmyslop 1.00`）：HTML / CSS / Vue / Svelte
  - `slop-detector` 真实支持 Python/JS/TS/Go/Rust；不支持的语言明确标 unavailable，不白跑
- **CI 入口**：`--fail-under N`、`--sarif PATH`、`--quiet`，exit 0/1/2
- **权重有校准依据**：24 文件 4 档植入缺陷语料，见 [calibrate/CALIBRATION.md](calibrate/CALIBRATION.md)

## 安装

> **v3.1.20**：脚本已内嵌在包内 `resources/`，评分工具运行时解出到 `/tmp/.code_radar_pkg` 执行，**不依赖开发机项目路径**；所有外部路径经 shell 单引号安全引用，防止命令注入。

Operit 内（推荐）：从市场搜索「AI 代码评分雷达」安装，
或直接导入 release 附件 `code_radar.toolpkg`。

```bash
# 1. 导入并启用容器包
operit2 package import /path/to/code_radar.toolpkg
operit2 package enable com.operit.code_radar
# 2. 启用两个子包（工具在子包里；新装默认已开启，如关闭请手动开）
operit2 package enable code_radar_score
operit2 package enable process_radar_score
# 3. 确认工具可见（应出现 code_radar_score 与 process_radar_score）
operit2 package show com.operit.code_radar
```

依赖（可选，按需装；缺的采集器会标 `available:false` 并给出提示，不会打断其他工具）：
`ailinter`、`fixmyslop`、`rigour`、`slop-detector`、`codelens`、`jscpd`、`safe-anything`、`codemetrics`；`detekt` 需 Java 21。

命令行使用：

```bash
python3 collect.py /path/to/repo --out raw.json
python3 code_radar.py --input raw.json --lang /path/to/repo
```


## 使用

### 自动提示（Operit，默认只提示不跑分）

修改文件（`write_file` / `edit_file` / 终端写入）后，下一轮消息前会自动附加：

```
<code_radar_hint>
刚改过的文件：/path/to/file.py
可调用工具 code_radar_score:code_radar_score 传 {'target': '/path/to/file.py'} 真跑一次评分
</code_radar_hint>
```

不拦截工具调用，不阻塞回复。

**默认不自动跑分**（安全）：hint 只列路径，需要分数时调用 `code_radar_score`。
想让它后台自动跑，可在控制台「雷达控制台」打开「写文件后自动打分」，或命令 `/radar on`（开关存在 `config.json` 的 `autoScore`）；开启后下一轮 hint 直接带 verdict。

### AI 主动打分

```
code_radar_score:code_radar_score {"target": "/abs/path/to/project/src/app.py"}
```

> `target` 建议用**项目根下的绝对路径**（或直接传项目根目录）。相对路径按当前终端工作目录解析；同名文件请带项目路径以避免歧义。

返回：

```json
{"status": "PASS", "score": 92.23, "base_score": 92.23,
 "language_family": "default", "coverage": 1.0,
 "gates": [],
 "extra_dimensions": {"codelens": {"health": 98.0, "grade": "A"}, ...}}
```

可选 `proveBefore`：传入修复前的 slop-detector 快照，验证修复是否真实。

### CI 门禁

```bash
python3 code_radar.py --input raw.json --fail-under 80 --sarif out.sarif --quiet
```

| 退出码 | 含义 |
|---|---|
| 0 | 通过 |
| 1 | 分数低于阈值 / FAIL |
| 2 | 硬门禁命中（BLOCKED） |

## 评分口径

| 工具 | 原始分 | 方向 | 处理 |
|---|---|---|---|
| AILINTER | 0-100 quality | 越高越好 | 直接用 |
| FixMySlop | 0-100 slop | **越高越糟** | `100 - s` |
| ai_slop_detector | 0-100 deficit | **越高越糟** | `100 - s` |
| RevHive | 0-100 risk | **越高越危险** | `100 - s`（无 key 时不参与） |
| Rigour | PASS/FAIL/ERROR | 门禁 | 不参与加权 |
| codelens | 0-100 health | 越高越好 | 参考维度 |
| jscpd | 重复行 % | **越高越糟** | `100 - p` |

**加权**（2026-12-31 校准）：

- 默认语言：`ai_slop_detector 0.60 / AILINTER 0.25 / FixMySlop 0.15`
- 标记语言（html/css/vue/svelte…）：`FixMySlop 1.00`（AILINTER 对 HTML 空分，ai_slop_detector 不收 HTML）
- 某维度 unavailable → 权重重新归一化，`coverage` 报告覆盖

**硬门禁**（任一命中 → `BLOCKED`，`score=null`）：

- `rigour verdict = FAIL/ERROR`
- `ailinter secrets_found > 0` 或 `critical_vulns > 0`
- `safe_anything` high/critical > 0
- `detekt` warning ≥ 5 或 error > 0
- `prove acceptance = HOLD`（警告被改名/隐藏而不是真修）

## 目录结构

```
code_radar.py       归一化 + 门禁 + 加权，输出 verdict；--self-test 7/7
collect.py          并发调用 13 个采集器（ThreadPoolExecutor），落盘一份 raw JSON
score_hook.py       Claude Code / Cursor 的 hook 入口（快路径）
install_hooks.py    往仓库写 .claude/settings.json / .cursor/hooks.json（幂等）
operit-pkg/        Operit ToolPkg：自动提示钩子 + code_radar_score 工具 + 内嵌资源
  code_radar/dist/main.js               prompt 注入 hook
  code_radar/packages/code_radar_score.js 评分工具子包
  code_radar/resources/{collect.py,code_radar.py} 包内自包含脚本
  artifacts/code_radar.toolpkg          成品
calibrate/          权重校准：语料生成 + 结果 + CALIBRATION.md
research/           外部项目调研（GitHub 全量扫描，448 候选）
```

## 依赖与 CI 示例

```bash
# 本机固定版本，不自动下载；缺失的采集器标 available=false 并给出提示
ailinter check <path> --format json
fixmyslop scan <path> -f json
slop-detector --json <path>
codelens health -f json --health-model v2 <path>
jscpd <path> --min-lines 3 --min-tokens 10 --reporters json --output /tmp/cr_jscpd
safe-anything --offline --json --fail-on never <path>

# CI：低于阈值 exit 1，硬门禁 exit 2，附 SARIF
python3 code_radar.py --input raw.json --fail-under 80 --sarif out.sarif --quiet
```

`verdict.scoring` 明确列出计分项（`weighted`）、参考项（`reference_only`，含 OpenCodeReview 预览与 RevHive）与门禁项（`gates_only`）。单文件评分跳过仓库级 `rigour`，不因同仓库其他文件的问题被拦下。

## 注意事项

- **AILINTER 对 HTML/CSS 是空分**（`IsCodeLanguage=false` 时给 100）—— 必须标 N/A，不能让它盖掉真实信号
- **slop-detector 的 JSON 字段是 `deficit_score`**，不是 `score`
- **codelens 对 HTML 返回 `score=0` 但 `assessment=insufficient-data`** —— 必须判 `scored`，否则吃一个假 0
- **`slop-detector prove` 能区分真修与藏告警**：真修 `REVIEWABLE/FIXED_CANDIDATE`，改名隐藏 `HOLD/symbol_removed`
- 权重校准语料是人造的（n=24，全 Python），结论只覆盖缺陷密度维度，不代表人类评审意见

## 过程维度（v2.0）

`process_radar_score` 给项目过程打分，完全复用同一套 verdict 结构：

| 维度 | 权重 | 实测什么 |
|---|---|---|
| 保真度 fidelity | 0.5 | manifest/CHANGELOG/README/docs 版本号一致 + 制品 sha 一致 + REQ 台账完整 |
| 效率 efficiency | 0.3 | 从 `toolpkg.log` 算错误签名复发（外部服务 429 等噪声已过滤） |
| 恢复力 recovery | 0.2 | `STATE.md` 存在且含版本号与下一步（≤ 80 行） |

硬门禁：版本不一致 / REQ 缺原话或验收 / sha 不匹配 / 错误复发 ≥ 2。
详细用法见 [docs/PROCESS_RADAR.md](docs/PROCESS_RADAR.md)。

台账目录按对话固定：首次写入时自动定位项目根并记入 `.code_radar_chats.json`（chatId → dir）；AI 也可通过的 `dir` 参数自行指定。

台账文件：`REQ.md`（原话/理解/验收/状态/证据）、`STATE.md`（自动生成）、`AGENTS.md`（agent 入口）。

## 上游与参考

采集器、过程评分设计的来源与出处见 [docs/UPSTREAM.md](docs/UPSTREAM.md)。

## 安全模型

最小权限设计见 [SECURITY.md](SECURITY.md)。

## License

MIT
