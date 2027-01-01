# 上游与参考（Upstream & Prior Art）

code-radar 的评分体系、采集器接入与过程设计，参考或直接使用以下上游项目与公开资料。

## 采集器（运行时直接调用）

| 项目 | 版本 | 作用 |
|---|---|---|
| [ailinter](https://github.com/ailinter/ailinter) | 1.1.1 | 代码质量分 + 密钥扫描 + 漏洞扫描（含 gitleaks v8） |
| [FixMySlop](https://github.com/MrSpideyNihal/FixMySlop) | 0.6.8 | 确定性 slop 扫描（0=干净，100=最糟） |
| [ai-slop-detector](https://github.com/flamehaven01/AI-SLOP-Detector) | 3.25.0 | 代码 slop 缺陷分（`deficit_score`）+ `prove` 证据门禁 |
| [codelens](https://github.com/DropFan/codelens) | 0.4.3 | 多语言健康分（health v2） |
| [jscpd](https://github.com/kucherenko/jscpd) | 5.5.0 | 复制粘贴 / 重复率 |
| [safe-anything](https://github.com/erkamyaman/safe-anything) | 1.2.1 | SAST + secrets 硬门禁 |
| [codemetrics](https://github.com/richardwooding/codemetrics) | 0.13.1 | 每函数圈复杂度 / 认知复杂度 |
| [detekt](https://github.com/detekt/detekt) | 1.23.8 | Kotlin 静态分析（SARIF） |
| [KarpeSlop](https://github.com/CodeDeficient/KarpeSlop) | latest | JS/TS slop index |
| [Rigour](https://github.com/rigour-labs/rigour) | 7.6.1 | 门禁（PASS/FAIL/ERROR） |
| [RevHive](https://github.com/Jansen003/RevHive) | 0.3.30 | LLM 风险分（需 key，参考维度） |
| [OpenCodeReview](https://github.com/alibaba/open-code-review) | 1.15.7 | 行级评论（预览，不计分） |
| [gitleaks](https://github.com/gitleaks/gitleaks) | 8.30.1（ailinter 内嵌） | 密钥规则与 `# gitleaks:allow` 行内豁免 |

## 过程评分（collab-radar）设计参考

| 来源 | 借用的判据 |
|---|---|
| [DORA 软件交付指标](https://dora.dev/guides/dora-metrics-four-keys/) | 变更前置时间、部署频率、失败恢复时间、变更失败率、返工率；Goodhart 预警 |
| [Manus：Context Engineering for AI Agents](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus) | 文件系统即终极上下文、可恢复压缩、todo.md 注意力锚、保留错误在上下文中 |
| [Anthropic：How we built our multi-agent research system](https://www.anthropic.com/engineering/built-multi-agent-research-system) | 评分 rubric 的偏差、log 分析作为洞察来源、过程/结果分开记 |
| [Chroma：Context Rot](https://research.trychroma.com/context-rot) | 长上下文性能非均匀衰减；最小充分文档 |
| [LongMemEval](https://arxiv.org/abs/2410.10813) | 长期记忆五能力：信息抽取 / 多会话推理 / 时间推理 / 知识更新 / 拒答 |
| [AGENTS.md](https://agents.md/) | agent 专用入口文件（与 README 分离） |
| [GitHub spec-driven development](https://github.blog/ai-and-ml/generative-ai/spec-driven-development-with-ai-get-started-with-a-new-open-source-toolkit/) | 需求 → 验收 → 计划的 spec 分层（REQ.md 的形态参考） |

## GitHub 调研

完整候选清单（448 候选 / 60 README 精读）见 [research/INTEGRATION_RESEARCH.md](../research/INTEGRATION_RESEARCH.md)。

## License

以上项目均按其自身许可分发；code-radar 仅为运行时调用，不修改、不重分发它们的源码。
本仓库自身为 MIT。
