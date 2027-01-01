# AGENTS.md — code-radar

Agent 入口。冷启动只读这 4 个，别翻聊天记录。

1. `STATE.md` — 当前版本 / 制品 sha / 下一步（自动生成）
2. `REQ.md` — 需求台账：原话 / 理解 / 验收 / 状态 / 证据
3. `CHANGELOG.md` 顶部 — 最近改了什么
4. `docs/MARKET_RELEASE.md` — 市场条目与发布状态

## 干活规矩
- 改包前先看 `operit-pkg/code_radar/manifest.json` 的 version，改完必须同步 `CHANGELOG.md`、`docs/MARKET_RELEASE.md`（版本 + sha25）。
- 打包后 sha 必须回写 docs；`process_radar.py --self-test` 与 `code_radar.py --self-test` 必跑。
- 过程评分：`python3 process_radar.py --project . --log <toolpkg.log>`；写 STATE：`--write-state`。
- 交付前把需求写进 `REQ.md`（带原话与证据），漏了会触发 ledger 门禁。

## 别碰
- `/root/ai_pdf_build`、`/root/design_taste` 是别的项目。
- `code_radar.py` 里的 gate 名称串加 `# gitleaks:allow`（否则 AILINTER 误报）。
