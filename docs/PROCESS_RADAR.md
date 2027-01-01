# 过程雷达（process_radar_score）使用文档

> 给「项目的过程」打分：能恢复、可信、不返工。完全复用 code-radar 的 verdict 结构。

## 三维与权重

| 维度 | 权重 | 实测什么 | 数据源 |
|---|---|---|---|
| 保真度 fidelity | 0.5 | 版本一致性 + 制品 sha 一致 + REQ 台账完整 | manifest / CHANGELOG / README / docs / REQ.md |
| 效率 efficiency | 0.3 | 错误签名复发次数（DORA 返工率变体） | `toolpkg.log` |
| 恢复力 recovery | 0.2 | STATE.md 存在 + 含版本号 + 含下一步 + ≤ 80 行 | `STATE.md` |

硬门禁（不可稀释）：
- 任一主文档版本号互异常（manifest / CHANGELOG / README / docs）
- REQ.md 缺失，或任一条缺「原话 / 验收」
- 制品 sha256 与 docs 里写的不切
- 错误签名复发 ≥ 2（外部服务噪声已过滤）

## 用法

`process_radar_score` 支持 `dir` 参数由 AI 自指定台账目录；不传则自动推项目根。

```bash
# 命令行
python3 process_radar.py --project . \
  --log /data/user/.../logs/toolpkg.log

# 重写 STATE.md（自动生成，勿手改）
python3 process_radar.py --project . --write-state

# 自测
python3 process_radar.py --self-test
```

包内工具（Operit）：
```
process_radar_score:process_radar_score {
  "project": "/path/to/project",
  "log": "/path/to/toolpkg.log",
  "writeState": false
}
```

## 输出示例（实测本项目）

```json
{
  "status": "PASS",
  "score": 92.5,
  "dimensions": {
    "fidelity":   {"score": 65.0, "version_consistent": true, "sha_match": true, "ledger_entries": 11},
    "efficiency": {"score": 75.0, "error_recurrence": 1, "calls": 6529},
    "recovery":   {"score": 100.0, "lines": 9, "has_version": true, "has_next": true}
  },
  "gates": []
}
```

首跑实际抓到过：manifest 2.0.0 vs CHANGELOG/README/docs 1.9.7、sha 不一致 → BLOCKED；同步后 PASS 92.5。

## 台账文件（随项目落盘）

| 文件 | 谁维护 | 内容 |
|---|---|---|
| `REQ.md` | 人/agent 写，收口时补 | 每条需求：原话 / 理解 / 验收 / 状态 / 证据 |
| `STATE.md` | `--write-state` 自动生成 | 当前版本 / 制品 sha / 下一步（恢复入口） |
| `AGENTS.md` | 手写模板 | agent 冷启动读法 + 干活规矩 + 别碰清单 |

## 噪声过滤

`EXTERNAL_NOISE_RE` 跳过：`Embedding request failed` / `Memory recall injection` / `create_memory failed`。
这些是外部服务失败，不是本项目的回归。

## 已知限制

- `recovery` 基础分只看 STATE.md 是否合规；真正的恢复考卷（拿答案键跑子代理）需要显式调用，目前未自动化。
- 依赖落盘文档，无文档时大部分维度 unavailable（不会伪造数据）。
- 需要 toolpkg.log 才有 efficiency；不打日志的环境会标 unavailable。
