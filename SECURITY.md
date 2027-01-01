# 安全与权限边界

## 执行模型
- 评分脚本内嵌于包内 `resources/`，运行时解出到 proot 临时目录 `/tmp/.code_radar_pkg` / `/tmp/.code_radar_main`，用后不再复用敏感内容。
- 所有 shell 执行经统一 `SafeExec`（argv → 单引号安全引用拼接），退出码白名单校验（FAIL=1 / BLOCKED=2 是 CI 约定不是错误）。
- 外部路径一律单引号引用；已实测 `$()` / 反引号 / 单引号 / 空格路径均按普通数据处理。

## 默认行为（最小权限）
- **默认只提示，不执行评分**：写文件后仅注入 `<code_radar_hint>`；后台自动评分需显式在包数据目录 `state/settings.json` 设 `autoScore:true`。
- **默认只读**：评分不改代码；`process_radar_score` 的 `writeState` 需显式传 `project`，写入后读回校验。
- 自动执行仅限：包自带的两个 Python 脚本（`collect.py` → `code_radar.py`），参数只有用户给的 target 路径。

## 数据存放
- 状态文件（settings/chats 映射）优先写包私有数据目录 `ToolPkg.getLocalDataDir()/state/`，chatId 经 hash 脱敏后作为 key，上限 64 个 scope。
- 台账（REQ.md/STATE.md/AGENTS.md）写在用户显式指定的项目目录，不写其他位置。

## 日志与隐私
- hint 只包含路径、类别化错误（category+count）、分数与门禁原因；**日志原文永不进入模型上下文**。
- 外部服务失败（embedding 429、终端会话冲突等）不计入错误复发。

## 已知边界
- 需要 proot 终端与 Python 3；缺采集器时标 `available:false` 并给出安装提示，不伪造分数。
- VFS 与 proot 是两棵树：脚本内容经内存中转，不依赖路径互通。
