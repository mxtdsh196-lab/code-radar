# REQ（需求台账）

> 格式：每个需求一段。原话逐字、验收标准、状态、证据。

## R-001 @ 2027-01-01 00:10

- 原话: "市场打回了 4 条"

- 理解: 评分工具不能依赖开发机路径；shell 不能有注入风险；hint 不给可执行命令模板；包介绍正常

- 验收: 1.9.0 自包含 resources + q() 引用

- 状态: delivered

- 证据: sha 4b0228.. / 1.9.0

## R-002 @ 2027-01-01 00:30

- 原话: "把 RADAR_DIR 从硬编码改成动态可移植"

- 理解: 所有外部路径 shell 单引号引用

- 验收: 1.9.2

- 状态: delivered

- 证据: sha aafe8e28

## R-003 @ 2027-01-01 00:50

- 原话: "统一"

- 理解: manifest / GitHub Release / 市场版本号三方一致

- 验收: 1.9.2 统一

- 状态: delivered

- 证据: sha aafe8e28

## R-004 @ 2027-01-01 01:05

- 原话: "提issue那句删了"

- 理解: 从市场描述中删除「欢迎提 issue」

- 验收: 1.9.2

- 状态: delivered

- 证据: docs/MARKET_RELEASE.md

## R-005 @ 2027-01-01 01:40

- 原话: "还有rust等语言有没有支持"

- 理解: 多语言支持实测矩阵

- 验收: 1.9.5 修 slop-detector 项目形态 JSON

- 状态: delivered

- 证据: sha e5347ee2

## R-006 @ 2027-01-01 02:00

- 原话: "哪些还能更完善"

- 理解: 状态外化 + 过程评分设计

- 验收: 设计定稿

- 状态: delivered

- 证据: docs/ 与对话

## R-007 @ 2027-01-01 02:20

- 原话: "为什么不直接升级code radar"

- 理解: 并进同一个包，起 v2.0.0

- 验收: 进行中

- 状态: delivered
- 证据: v2.0.0 manifest 2 子包 2 工具

- 证据: 待做

## R-008 @ 2027-01-01 02:40

- 原话: "能不能自动跑评分"

- 理解: 改文件后后台自动跑，verdict 进 hint

- 验收: 1.9.6

- 状态: delivered

- 证据: sha b9a6095f

## R-009 @ 2027-01-01 03:00

- 原话: "你再想想哪里还有逻辑漏洞"

- 理解: 门禁误报/跨项目/URL/去抖 4 条

- 验收: 1.9.7

- 状态: delivered

- 证据: sha 8170d448

## R-010 @ 2027-01-01 03:20

- 原话: "把用过的上游也代入github"

- 理解: 新增 docs/UPSTREAM.md

- 验收: 1.9.7

- 状态: delivered

- 证据: docs/UPSTREAM.md

## R-011 @ 2027-01-01 03:31

- 原话: "你说的那些升级继续"
- 理解: 做 v2.0.0 过程维度
- 验收: process_radar_score 可调用，三维+门禁输出
- 状态: delivered
- 证据: sha 5803dee3 / PASS 92.5

## R-012 @ 2027-01-01 03:35

- 原话: "洛本地文档"
- 理解: 把过程雷达的使用说明落到本地文档
- 验收: docs/PROCESS_RADAR.md 存在，README/REQ 有链接
- 状态: delivered
- 证据: docs/PROCESS_RADAR.md 76 行

## R-013 @ 2027-01-01 04:00

- 原话: 市场二轮审核 7 条截图
- 理解: 对话隔离/写入校验/默认只提示/根目录探测/外部项目/并发就绪/日志脱敏
- 验收: 7 条全部有代码修复与实测
- 状态: delivered
- 证据: v2.2.0 sha abcd9513 / self-test 通过 / good.py PASS 92.23 / writeState verified

## R-014 @ 2027-01-01 04:20

- 原话: "继续"（7 条修复收尾）
- 理解: 补齐 patch 中断丢失的 #5/#7，统一 2.2.1
- 验收: self-test 通过 + 包内工具实测 PASS
- 状态: delivered
- 证据: sha d8cf273a / 过程雷达 PASS 92.5

## R-015 @ 2027-01-01 05:35

- 原话: "不限token，把已有包全面升级" + "根据自己判断决定实现哪些"
- 理解: v3.0.0 架构重构（SafeExec/scope/locator/release_check/SECURITY）
- 验收: release_check 全绿 + 回归矩阵通过
- 状态: delivered
- 证据: sha e3395c2b

## R-016 @ 2027-01-01 06:05

- 原话: "不限token，把已有包全面升级" + "继续"（v3 架构落地）
- 理解: SafeExec/scope/locator/core 单一真源/release_check/SECURITY，迭代 3.0.0→3.0.7
- 验收: release_check PASS + 包内两工具实测 + writeState verified
- 状态: delivered
- 证据: sha b6c28abf / good.py PASS 92.23 / STATE 3.0.7 verified
