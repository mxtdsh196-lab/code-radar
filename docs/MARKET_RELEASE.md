# 市场发布说明（code-radar）

> 发布 Operit 市场时直接复制。字段对应市场条目：`title / description / author / categoryId / 资源包`

---

## title

```
AI 代码评分雷达
```

## categoryId

```
dev_code
```

## author

```
mxtdsh196-lab
```

---

## description（市场短描述，直接粘贴）

```
改动后自动提示，可主动调用评分：13 个采集器（AILINTER / FixMySlop / slop-detector / codelens / jscpd / safe-anything / detekt 等）归一化加权，硬门禁一票否决。改文件后下一轮自动提示，也可当工具主动调。给出 PASS/WARN/FAIL/BLOCKED + 0-100 健康分 + 逐维度明细，带 SARIF 与 CI 退出码。
```

---

## detail（市场长描述，直接粘贴）

```markdown
# 改动后自动提示，按需主动评分

AI 写完代码，你只能靠肉眼看。这个包把它变成一条确定性的流水线：
13 个工具各自跑出结构化结果，归一化成「越高越健康」，加权成一个 0-100 的分，再拿硬门禁一票否决。

---

## 能做什么

- **改动后自动提示，可主动调用评分**——不拦截工具、不阻塞回复，只在下一轮消息前附上 `<code_radar_hint>`，告诉你刚改了哪个文件、怎么跑分
- **`code_radar_score` 工具**——AI 可自己调，传 `target` 返回 verdict
- **硬门禁不可稀释**——密钥、严重漏洞、Rigour FAIL、安全高危、Kotlin error、
  `prove` HOLD，任一命中就 `BLOCKED`，`score=null`
- **不会静默变 0**——某维度 unavailable 时权重重新归一化，`coverage` 报告实际覆盖了多少权重
- **CI 入口**——`--fail-under N` + `--sarif out.sarif` + `--quiet`，exit 0/1/2

---

## 评分口径

| 工具 | 原始分 | 方向 | 处理 |
|---|---|---|---|
| AILINTER | 0-100 quality | 越高越好 | 直接用 |
| FixMySlop | 0-100 slop | 越高越糟 | `100 - s` |
| ai_slop_detector | 0-100 deficit | 越高越糟 | `100 - s` |
| RevHive | 0-100 risk | 越高越危险 | `100 - s`（无 key 不参与） |
| Rigour | PASS/FAIL/ERROR | 门禁 | 不参与加权 |
| codelens | 0-100 health | 越高越好 | 参考维度 |
| jscpd | 重复行 % | 越高越糟 | `100 - p` |

**加权**（实测校准，不是拍脑袋）：

- 默认：`ai_slop_detector 0.60 / AILINTER 0.25 / FixMySlop 0.15`
- 标记语言（html/css/vue/svelte…）：`FixMySlop 1.00`

校准语料：24 个文件 4 档植入缺陷，Spearman ρ：ai_slop_detector −1.00、ailinter −0.95、
fixmyslop −0.95、codelens −0.95、jscpd −0.80。
**旧权重 0.40/0.35/0.25 对 tier0 与 tier1 都打 100.0（完全无区分度）**，新表给出 100 / 88.2 / 73.7 / BLOCKED。

---

## 硬门禁

- `rigour verdict = FAIL/ERROR`
- `ailinter secrets_found > 0` 或 `critical_vulns > 0`
- `safe-anything` high/critical > 0
- `detekt` warning ≥ 5 或 error > 0
- `prove acceptance = HOLD`（警告被改名/隐藏，不是真修）

---

## 13 个采集器

AILINTER、FixMySlop、RevHive、Rigour、OpenCodeReview、
slop-detector（AI slop + prove）、codelens（65+ 语言健康分）、
jscpd（220+ 语言重复率）、safe-anything（安全+agent 配置）、
KarpeSlop（TS/JS slop index）、codemetrics（每函数认知复杂度）、
detekt（Kotlin）、prove（修复真实性）。

缺失的采集器标 `available: false`，不会打断其他工具。

---

## 多语言

Python / Java / Kotlin / C-C++ / Go / Rust / JS-TS / HTML-CSS。

---

## 两个真坑（已修）

- **AILINTER 对 HTML/CSS 是空分**（`IsCodeLanguage=false` 时给 100 分）——必须标 N/A，否则盖掉真实信号
- **codelens 对 HTML 返回 `score=0` 但 `assessment=insufficient-data`**——必须判 `scored`，否则吃一个假 0
- OpenCodeReview 只采集预览，不展示、不计分；RevHive 无 key 时不计入总分；实际计分项见 `verdict.scoring.weighted`

---

## 快速开始

```
用 code_radar_score 给 src/app.py 打个分
```

或者改完文件后按需主动调用评分：

```
这个改动怎么样？
```

（自动提示会把路径和调用方式告诉你）

---

## 已知限制

- 权重校准语料是人造的（n=24，全 Python），结论只覆盖缺陷密度，不代表人类评审意见
- RevHive 没 LLM_API_KEY 时永远 unavailable
- `prove` 需要先手动 `slop-detector snapshot` 存快照

---

代码开源：https://github.com/mxtdsh196-lab/code-radar```

---

## 资源文件

```
operit-pkg/artifacts/code_radar.toolpkg
大小：NNNNN 字节
sha256：8cede8f9fdfc2b06a5dcb98234b11c42c4eae0f0c814b9072ca57e0a129582ab
Release：v3.1.20 — https://github.com/mxtdsh196-lab/code-radar/releases/tag/v3.1.20
```

> 注意：`type` 必须是 `package` 而非 `toolpkg`；`formatVer` 才是 `toolpkg_v2`。

## 提交参数

```bash
operit2 market publish artifact package \
  "AI 代码评分雷达" \
  @market-description.txt \
  @market-detail.txt \
  dev_code \
  true \
  3.1.20 \
  toolpkg_v2 \
  @market-changelog.txt \
  code-radar \
  com.operit.code_radar \
  github_release_asset \
  https://github.com/mxtdsh196-lab/code-radar/releases/download/v3.1.20/code_radar.toolpkg \
  mxtdsh196-lab \
  code-radar \
  v3.1.20 \
  code_radar.toolpkg \
  8cede8f9fdfc2b06a5dcb98234b11c42c4eae0f0c814b9072ca57e0a129582ab \
  2.0.1
```

## 提交步骤（网页端）

1. 打开 Operit 市场发布页
2. 类型选 **package（ToolPkg）**
3. 填 title、description（上面那段）、categoryId `dev_code`
4. 上传 `operit-pkg/artifacts/code_radar.toolpkg`
5. 关联仓库填 `https://github.com/mxtdsh196-lab/code-radar`
6. 提交审核

## 发布状态（2027-01-02）

- v1.8.0 条目 `package-code-radar-artifact-1-8-0` 曾被驳回（security-risk，8 条）。
- v3.1.20 已按 8 条逐项修复并提交市场：`stateCode=pending`、`reasonCodes=[]`、版本 `package-code-radar-artifact-1-8-0-v-3-1-20`。
- 关键修复：按 chatId 隔离文件/评分/台账；默认只提示不自动跑分；简介列清计分项/门禁项/参考项；根目录探测不回退子目录；外部项目可用自己的版本/制品文件；并发评分等同一份脚本就绪；README 补启用与依赖步骤、示例改绝对路径；日志只回错误类别与复发次数。
- 仓库：https://github.com/mxtdsh196-lab/code-radar
- Release：https://github.com/mxtdsh196-lab/code-radar/releases/tag/v3.1.20
