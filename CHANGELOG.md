# Changelog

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
