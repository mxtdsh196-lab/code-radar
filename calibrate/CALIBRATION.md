# 权重校准记录（2026-12-31）

## 方法

`gen_corpus.py` 生成 4 个缺陷等级 × 6 个变体 = 24 个 Python 文件（`corpus/tier{0..3}/`）：

| tier | 植入内容 |
|---|---|
| 0 | 干净：类型注解 + docstring + 短函数 |
| 1 | 轻度：去注解/去 docstring、手写循环、多余 import |
| 2 | 中度：深嵌套 3 层、`except: pass`、`return None` 占位、未使用 import |
| 3 | 重度：4 层嵌套、硬编码 `sk-` 密钥、`NotImplementedError` 占位、重复代码块 |

`run_corpus2.py` 用真实采集器（6 线程）打分并存 `corpus_results.json`；`analyze.py` 算 Spearman。

## 结果

**Spearman ρ（对 tier，负 = 健康分越高越干净）**

| 维度 | ρ | 可取范围 |
|---|---:|---:|
| ai_slop_detector | **−1.000** | 17.2 – 100 |
| ailinter | −0.949 | 73 – 100 |
| fixmyslop | −0.949 | 9.3 – 100 |
| codelens | −0.949 | 76.5 – 100 |
| jscpd | −0.799 | 54.8 – 100 |

**按 tier 的平均健康分**

| tier | ailinter | fixmyslop | ai_slop | codelens | jscpd |
|---:|---:|---:|---:|---:|---:|
| 0 | 100.0 | 100.0 | 100.0 | 100.0 | 100.0 |
| 1 | 100.0 | 100.0 | 80.3 | 100.0 | 100.0 |
| 2 | 98.0 | 53.5 | 68.7 | 95.9 | 100.0 |
| 3 | 73.0 | 9.3 | 17.2 | 76.5 | 54.8 |

**关键发现**：旧权重 0.40/0.35/0.25（revhive 无 key 时 renormalize 为 ailinter 0.57 / fixmyslop 0.43）对 tier0 与 tier1 **都给出 100.0**，完全没有区分能力（ailinter/fixmyslop 在 tier1 上都满格）。只有 `ai_slop_detector` 在最低缺陷级就能区分。

**候选权重集的 tier 分离度**

| 权重集 | tier 均值 | 单调 | gap0-3 |
|---|---|---|---:|
| 旧 0.40/0.35/0.25 | 100 / 100 / 80.9 / 48.5 | 否 | 51.5 |
| 等权 ailinter+fixmyslop | 100 / 100 / 75.8 / 41.1 | 否 | 58.9 |
| **新 ai_slop 0.60 / ail 0.25 / slop 0.15** | **100 / 88.2 / 73.7 / 30.0** | **是** | **70.0** |
| ai_slop 0.60 + ail 0.25 + slop 0.15（仅 ai 0.6） | 100 / 88.2 / 73.7 / 30.0 | 是 | 70.0 |

（`ai_slop_detector` 独占 1.0 时 100/80.3/68.7/17.2 也单调，但单一动因不可靠——见下「局限」。）

## 采用

```
default: {ai_slop_detector: 0.60, ailinter: 0.25, fixmyslop: 0.15}
markup:  {fixmyslop: 1.00}   # AILINTER 对 html/css 是空分，ai_slop_detector 不收 html
```

- `revhive` 移到非加权：没 LLM key 永远 unavailable，旧表让它占 0.35 靠 renormalize 归零；现在不声明权重，`coverage` 从 0.65 变成 1.0（可解释）。
- 实测修正后 tier 均值：**100.0 → 88.2 → 73.7 → BLOCKED**，四档有序。
- 旧样本重跑：good.py 100→92.23、leak.py 仍 BLOCKED（3 门禁）、dup 91.5→96.69、js_slop 84.88→93.51。

## 局限（不要当成 bug）

- 语料是**人工植入**的四档，不是真实项目；只能证明「在缺陷密度上这个权重的区分度更好」，不能证明「更接近人类评审」。
- 样本 n=24，全部 Python，单一作者风格；ρ 的置信区间很宽（n=24 时 0.95 的 CI 约 ±0.08）。
- `ai_slop_detector` 占了 0.60 是单一主源，若它某类文件不适用（HTML）就只剩 fixmyslop —— 已在 markup 表里显式处理。
- 下次校准：加 2 个真实项目（含 JS/Kotlin）与 1 个反例（干净但长函数）。
