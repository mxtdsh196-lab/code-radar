#!/usr/bin/env python3
"""Wire code-radar into an agent's lifecycle so nobody has to remember to run it.

Usage:
  python3 install_hooks.py /path/to/repo            # Claude Code + Cursor, if either is present
  python3 install_hooks.py /path/to/repo --claude   # only Claude Code
  python3 install_hooks.py /path/to/repo --cursor   # only Cursor

Idempotent: running twice changes nothing. Writes only into the repo you name.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
HOOK = str(HERE / "score_hook.py")


def install_claude(root: Path) -> str:
    path = root / ".claude" / "settings.json"
    settings: dict = {}
    if path.exists():
        try:
            settings = json.loads(path.read_text(encoding="utf-8") or "{}")
        except ValueError:
            return f"skipped {path}: not valid JSON"
    post = settings.setdefault("hooks", {}).setdefault("PostToolUse", [])
    already = any(
        HOOK in (hook.get("command") or "")
        for entry in post if isinstance(entry, dict)
        for hook in (entry.get("hooks") or []) if isinstance(hook, dict)
    )
    if already:
        return "Claude Code hook already installed"
    post.append({
        "matcher": "Write|Edit|MultiEdit|NotebookEdit",
        "hooks": [{"type": "command", "command": f"python3 {HOOK}"}],
    })
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(settings, indent=2) + "\n", encoding="utf-8")
    return f"added PostToolUse hook to {path}"


def install_cursor(root: Path) -> str:
    path = root / ".cursor" / "hooks.json"
    data: dict = {"version": 1, "hooks": {}}
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8") or "{}")
        except ValueError:
            return f"skipped {path}: not valid JSON"
    data.setdefault("hooks", {})
    entries = data["hooks"].setdefault("afterFileEdit", [])
    if any(HOOK in (e.get("command") or "") for e in entries if isinstance(e, dict)):
        return "Cursor hook already installed"
    entries.append({"command": f"python3 {HOOK}"})
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return f"added afterFileEdit hook to {path}"


def main() -> int:
    ap = argparse.ArgumentParser(description="install code-radar agent hooks")
    ap.add_argument("repo", nargs="?", default=".")
    ap.add_argument("--claude", action="store_true")
    ap.add_argument("--cursor", action="store_true")
    args = ap.parse_args()
    root = Path(args.repo).resolve()
    if not root.is_dir():
        print(f"not a directory: {root}")
        return 1

    explicit = args.claude or args.cursor
    do_claude = args.claude or (not explicit and ((root / ".claude").exists() or (root / "CLAUDE.md").exists()))
    do_cursor = args.cursor or (not explicit and ((root / ".cursor").exists() or (root / ".cursorrules").exists()))
    if not do_claude and not do_cursor:
        print("no .claude/ or .cursor/ found — pass --claude / --cursor explicitly")
        return 1
    if do_claude:
        print(install_claude(root))
    if do_cursor:
        print(install_cursor(root))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
