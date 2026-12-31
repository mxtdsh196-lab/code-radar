#!/usr/bin/env python3
"""code-radar auto-hook: run the scorer on the file an AI agent just wrote.

Why this exists: the tools already emit JSON; what was missing is *when* to
call them. This runs as a PostToolUse hook, so nobody has to paste a prompt or
remember to run a command.

Wired by:
  Claude Code : .claude/settings.json -> hooks.PostToolUse[].hooks[].command
  Cursor      : .cursor/hooks.json    -> hooks.afterFileEdit[].command
  Others      : `code-radar score <file>` in a git pre-commit / CI step

Fast path = deterministic only (ailinter + fixmyslop), no LLM key, no git.
Slow tools (rigour, revhive) are skipped here and belong in CI.

Exit codes: 0 = PASS/WARN (silent), 2 = blocking or bad score (stderr = feedback).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import collect  # noqa: E402  (local module)
import code_radar  # noqa: E402

# Below this health score the agent is told to clean up before moving on.
BLOCK_BELOW = 60.0
TRACKED = {".py", ".java", ".kt", ".kts", ".c", ".h", ".cpp", ".hpp",
           ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".go", ".rs", ".rb",
           ".cs", ".swift", ".php", ".scala", ".cshtml"}
MARKUP = {".html", ".htm", ".css", ".scss", ".sass", ".less", ".vue", ".svelte", ".astro"}


def _paths_from_payload(payload: dict) -> list[Path]:
    """Pull the edited file(s) out of a Claude Code / Cursor hook payload."""
    out: list[str] = []
    tool_input = payload.get("tool_input") or {}
    for key in ("file_path", "path", "notebook_path"):
        v = tool_input.get(key) or payload.get(key)
        if isinstance(v, str):
            out.append(v)
    for edit in (tool_input.get("edits") or []):
        if isinstance(edit, dict):
            v = edit.get("file_path") or edit.get("path")
            if isinstance(v, str):
                out.append(v)
    cwd = Path(payload.get("cwd") or Path.cwd())
    return [Path(p) if Path(p).is_absolute() else cwd / p for p in out]


def _emit(msg: str) -> None:
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except (AttributeError, ValueError):
        pass
    print(msg, file=sys.stderr)


def score_one(path: Path) -> tuple[dict, dict] | None:
    """Return (raw, verdict) for one file, or None when it is not scoreable."""
    if not path.is_file():
        return None
    ext = path.suffix.lower()
    if ext not in TRACKED and ext not in MARKUP:
        return None
    cwd = path.parent
    raw = {
        "target": str(path),
        "ailinter": collect.collect_ailinter(path, cwd),
        "fixmyslop": collect.collect_fixmyslop(path, cwd),
        # revhive needs a paid LLM call; rigour needs a git branch. Not per-edit.
        "revhive": {"available": False, "reason": "skipped in hook (needs LLM_API_KEY)"},
        "rigour": {"available": False, "reason": "skipped in hook (needs git branch review)"},
    }
    return raw, code_radar.aggregate(raw, lang=str(path))


def main() -> int:
    payload: dict = {}
    if not sys.stdin.isatty():
        try:
            raw_in = sys.stdin.read()
            payload = json.loads(raw_in) if raw_in.strip() else {}
        except ValueError:
            payload = {}

    paths = [p for p in _paths_from_payload(payload)]
    if not paths and len(sys.argv) > 1:
        paths = [Path(a) for a in sys.argv[1:] if not a.startswith("-")]
    if not paths:
        return 0

    lines: list[str] = []
    worst = 100.0
    for path in dict.fromkeys(paths):
        try:
            scored = score_one(path)
        except Exception as exc:  # a hook must never crash the agent loop
            lines.append(f"code-radar: skipped {path.name} ({exc})")
            continue
        if scored is None:
            continue
        raw, v = scored
        worst = min(worst, v["score"] if v["score"] is not None else 0.0)
        head = f"{path.name}: {v['status']} score={v['score']} base={v['base_score']}"
        if v["gates"]:
            head += " gates=" + ", ".join(f"{g['source']}:{g['reason']}" for g in v["gates"])
        lines.append(head)

        f = raw.get("fixmyslop") or {}
        for issue in (f.get("issues") or [])[:8]:
            lines.append(f"  L{issue['line']} [{issue['severity'].upper()}] {issue['rule_id']}: {issue['title']}")
        a = raw.get("ailinter") or {}
        for name, meta in (a.get("files") or {}).items():
            if meta.get("smells"):
                lines.append(f"  {name}: AILINTER smells {', '.join(meta['smells'])} (score {meta.get('score')})")

    if not lines:
        return 0

    blocked = any("BLOCKED" in l for l in lines)
    warn = any(" FAIL " in l or " WARN " in l for l in lines) or worst < BLOCK_BELOW
    if not (blocked or warn):
        return 0  # clean file: stay silent, never add noise to the agent loop
    _emit("code-radar — AI 刚写的代码自检：\n" + "\n".join(lines))
    _emit("→ 这些是硬门槛或低分。先修再往下走；确属误报就在该行加忽略注释并写明原因。")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
