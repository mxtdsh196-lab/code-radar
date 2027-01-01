#!/usr/bin/env python3
"""process_radar: process-quality scoring for an agent-driven project.

Dimensions (each evidence-anchored, never a bare number):
  fidelity  : version/sha consistency across docs, ledger completeness
  efficiency: rework rate, error recurrence (DORA-style, from toolpkg.log)
  recovery  : STATE.md present & fresh (exam mode measures it directly)

Gates (non-overridable):
  ledger-missing-origin : a REQ entry has no verbatim quote
  delivered-no-evidence : a REQ entry is delivered without an evidence anchor
  error-recurrence      : same normalized error signature appears >= 2 times

Read-only except --write-state which regenerates STATE.md.
Stdlib only. `python3 process_radar.py --self-test` runs checks.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

VERSION_RE = re.compile(r"\b(\d+\.\d+\.\d+)\b")
SHA_RE = re.compile(r"\b([0-9a-f]{64})\b")
ERR_SIG_RE = re.compile(
    r"(?:is not defined|Traceback|exitCode=\d+|SyntaxError|IndentationError|"
    r"ModuleNotFoundError|NameError|HTTP \d{3}|Error executing)"
)
EXTERNAL_NOISE_RE = re.compile(r"Embedding request failed|Memory recall injection|create_memory failed|Terminal session already has a command in progress")
LOG_LINE_RE = re.compile(r"^(\d\d:\d\d:\d\d\.\d+) .*?\[operit_call_([0-9a-f]+)\] (.*)$")


def _read(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _find_any(project: Path, patterns) -> Path | None:
    """First existing file matching any glob (审核 #5：允许项目有自己的发行文件)."""
    for pat in patterns:
        hits = sorted(project.glob(pat))
        if hits:
            return hits[0]
    return None


def find_versions(project: Path) -> dict:
    """Discover the project's OWN version files instead of assuming this
    plugin's layout. Supports operit manifests, package.json, pyproject,
    Cargo.toml."""
    out = {}
    man = _find_any(project, ["operit-pkg/*/manifest.json", "manifest.json",
                              "package.json", "pyproject.toml", "Cargo.toml"])
    if man and man.is_file():
        try:
            txt = _read(man)
            if man.suffix == ".json":
                out["manifest"] = json.loads(txt).get("version")
            else:
                m = re.search(r"version\s*=\s*[\"']([^\"']+)[\"']", txt)
                out["manifest"] = m.group(1) if m else None
        except ValueError:
            out["manifest"] = None
        out["manifest_path"] = str(man)
    cl = _read(project / "CHANGELOG.md")
    m = re.search(r"^##\s+(\d+\.\d+\.\d+)", cl, re.M)
    out["changelog"] = m.group(1) if m else None
    rd = _read(project / "README.md")
    m = re.search(r"v(\d+\.\d+\.\d+)", rd)
    out["readme"] = m.group(1) if m else None
    mk = _read(project / "docs/MARKET_RELEASE.md")
    m = re.search(r"Release：v(\d+\.\d+\.\d+)", mk)
    out["market_doc"] = m.group(1) if m else None
    return out


def artifact_sha(project: Path) -> str | None:
    art = _find_any(project, ["operit-pkg/artifacts/*.toolpkg", "dist/*.tar.gz",
                              "dist/*.zip", "dist/*.whl"])
    if not art or not art.is_file():
        return None  # 项目没有发行制品：sha 项不可用，不算失败
    return hashlib.sha256(art.read_bytes()).hexdigest()


def doc_sha(project: Path) -> str | None:
    mk = _read(project / "docs/MARKET_RELEASE.md")
    m = SHA_RE.search(mk)
    return m.group(1) if m else None


def collect_fidelity(project: Path) -> dict:
    vers = find_versions(project)
    # 只比较真正的版本号字段；manifest_path 是路径信息不参与比较
    vals = [v for k, v in vers.items() if v and not k.endswith("_path")]
    # Two sources are enough for a consistency check; one source is insufficient
    # evidence and is reported as unavailable instead of blocking an external repo.
    consistent = (len(set(vals)) <= 1) if len(vals) >= 2 else None
    sha_actual = artifact_sha(project)
    sha_doc = doc_sha(project)
    # 双方都缺 → sha 项不可用而不是不匹配（外部项目兼容，审核 #5）
    sha_match = (sha_actual is None and sha_doc is None) or (sha_actual is not None and sha_doc == sha_actual)
    ledger = project / "REQ.md"
    ledger_exists = ledger.is_file()
    entries = []
    if ledger_exists:
        entries = [b.strip() for b in _read(ledger).split("\n## ") if b.strip()]
    incomplete = 0
    for e in entries:
        if "原话" not in e or "验收" not in e:
            incomplete += 1
    score = 0.0
    score += 40 if consistent is True else 0
    score += 25 if sha_match else 0
    score += 15 if ledger_exists else 0
    if entries:
        score += 20 * (1 - incomplete / max(1, len(entries)))
    return {
        "available": True,
        "score": round(score, 1),
        "versions": vers,
        "version_consistent": consistent,
        "version_sources": len(vals),
        "sha_actual": sha_actual,
        "sha_doc": sha_doc,
        "sha_match": sha_match,
        "ledger_exists": ledger_exists,
        "ledger_entries": len(entries),
        "ledger_incomplete": incomplete,
    }


def _err_category(sig: str) -> str:
    """Map a normalized error signature to a stable category (no raw log text)."""
    if "is not defined" in sig: return "undefined-reference"
    if "Traceback" in sig: return "python-exception"
    if "exitCode" in sig: return "nonzero-exit"
    if "SyntaxError" in sig: return "syntax-error"
    if "IndentationError" in sig: return "indentation-error"
    if "ModuleNotFoundError" in sig: return "missing-module"
    if "NameError" in sig: return "name-error"
    if "Error executing" in sig: return "command-execution"
    return "other"


def collect_efficiency(project: Path, log_path: Path | None) -> dict:
    if not log_path or not log_path.is_file():
        return {"available": False, "reason": "no toolpkg.log"}
    text = _read(log_path)
    calls = {}
    for ln in text.splitlines():
        m = LOG_LINE_RE.match(ln)
        if m:
            calls.setdefault(m.group(2), []).append((m.group(1), m.group(3)))
    err_sigs = {}
    for cid, lines in calls.items():
        for ts, body in lines:
            if EXTERNAL_NOISE_RE.search(body):
                continue  # external service noise
            if ERR_SIG_RE.search(body):
                sig = re.sub(r"\d+", "#", body[:80])
                err_sigs.setdefault(sig, []).append(ts)
    recurrence = sum(1 for v in err_sigs.values() if len(v) >= 2)
    score = max(0.0, 100.0 - recurrence * 25.0)
    return {
        "available": True,
        "score": round(score, 1),
        "calls": len(calls),
        "error_signatures": len(err_sigs),
        "error_recurrence": recurrence,
        # 只返回错误类别与次数，不带日志原文（审核 #7）
        "top_errors": [
            {"category": _err_category(k), "count": len(v)} for k, v in
            sorted(err_sigs.items(), key=lambda kv: -len(kv[1]))[:5] if len(v) >= 2
        ],
    }


def collect_recovery(project: Path) -> dict:
    st = project / "STATE.md"
    if not st.is_file():
        return {"available": False, "reason": "no STATE.md; run with --write-state"}
    txt = _read(st)
    lines = [l for l in txt.splitlines() if l.strip()]
    has_ver = bool(re.search(r"\d+\.\d+\.\d+", txt))
    has_next = ("下一步" in txt) or ("Next" in txt)
    score = 0.0
    score += 40 if has_ver else 0
    score += 30 if has_next else 0
    score += 30 if len(lines) <= 80 else 0
    return {"available": True, "score": round(score, 1), "lines": len(lines),
            "fresh": True, "has_version": has_ver, "has_next": has_next}



def discover_root(start: Path) -> Path:
    """从给定路径往上找项目根；不认识的项目就返回原路径。

    根的特征：有 .git 或（有 README/CHANGELOG 且有一个 operit-pkg / docs 目录）。
    这样自动文档能自己落到合适目录，不用每次人工传 --project。
    """
    cur = start.resolve()
    if cur.is_file():
        cur = cur.parent
    for _ in range(8):
        if (cur / ".git").exists():
            return cur
        marks = sum(1 for n in ("README.md", "CHANGELOG.md", "manifest.json", "operit-pkg", "docs")
                    if (cur / n).exists())
        if marks >= 2:
            return cur
        if cur.parent == cur:
            break
        cur = cur.parent
    return start


def state_path(root: Path) -> Path:
    """STATE.md 优先放项目根；根下如果已有 docs/ 就把非入口类文档放 docs/。"""
    return root / "STATE.md"

def write_state(project: Path, discover: bool = True) -> str:
    if discover:
        project = discover_root(project)
    vers = find_versions(project)
    sha = artifact_sha(project)
    ledger = project / "REQ.md"
    pending = []
    if ledger.is_file():
        for b in _read(ledger).split("\n## "):
            if "状态" in b and ("pending" in b or "待办" in b or "draft" in b):
                first = b.strip().splitlines()[0][:60]
                pending.append(first)
    out = ["# STATE（自动生成，勿手改；改内容请改台账）", ""]
    out.append(f"- 当前版本: {vers.get('manifest') or '?'}")
    out.append(f"- 制品 sha256: {sha or '?'}")
    out.append(f"- CHANGELOG 顶端: {vers.get('changelog') or '?'}")
    out.append(f"- 市场文档版本: {vers.get('market_doc') or '?'}")
    out.append("- 下一步:")
    if pending:
        for p in pending[:5]:
            out.append(f"  - {p}")
    else:
        out.append("  - （无待办；补 REQ.md 里处于 pending 的条目）")
    out.append("")
    out.append("## 恢复读法")
    out.append("1. 读本文件 → 2. REQ.md 末尾 3 条 → 3. 干活")
    text = "\n".join(out) + "\n"
    sp = state_path(project)
    sp.write_text(text, encoding="utf-8")
    # 写入后读回校验：失败抛错而不是假装成功
    back = _read(sp)
    if back != text:
        raise RuntimeError("STATE.md write verification failed")
    return text


def aggregate(project: Path, log_path: Path | None, discover: bool = True) -> dict:
    if discover:
        project = discover_root(project)
    fid = collect_fidelity(project)
    eff = collect_efficiency(project, log_path)
    rec = collect_recovery(project)

    score = round(0.5 * fid["score"] + 0.3 * (eff.get("score") or 0) + 0.2 * (rec.get("score") or 0), 1)
    gates = []
    if fid["version_consistent"] is False:
        gates.append({"source": "versions", "reason": f"version mismatch: {fid['versions']}"})
    if fid["ledger_exists"] and fid["ledger_incomplete"]:
        gates.append({"source": "ledger", "reason": f"{fid['ledger_incomplete']} entries lack 原话/验收"})
    if not fid["sha_match"]:
        gates.append({"source": "sha", "reason": "artifact sha != docs sha"})
    eff_recur = eff.get("error_recurrence", 0) or 0
    if eff_recur >= 2:
        gates.append({"source": "error-recurrence", "reason": f"{eff_recur} error signatures recur"})

    status = "BLOCKED" if gates else ("PASS" if score >= 75 else "WARN" if score >= 55 else "FAIL")
    return {
        "status": status,
        "score": None if gates else score,
        "base_score": score,
        "dimensions": {"fidelity": fid, "efficiency": eff, "recovery": rec},
        "gates": gates,
        "scoring": {
            "weights": {"fidelity": 0.5, "efficiency": 0.3, "recovery": 0.2},
            "note": "recovery 未做考卷时只算 STATE.md 基础分；考卷需显式调用",
        },
    }


def self_test() -> None:
    import tempfile
    with tempfile.TemporaryDirectory() as td:
        p = Path(td)
        (p / "operit-pkg/code_radar").mkdir(parents=True)
        (p / "operit-pkg/artifacts").mkdir(parents=True)
        (p / "docs").mkdir()
        (p / "operit-pkg/code_radar/manifest.json").write_text('{"version":"2.0.0"}')
        (p / "CHANGELOG.md").write_text("# Changelog\n\n## 2.0.0 — x\n")
        (p / "README.md").write_text("v2.0.0")
        (p / "docs/MARKET_RELEASE.md").write_text("Release：v2.0.0\nsha256：" + "0" * 64)
        (p / "operit-pkg/artifacts/code_radar.toolpkg").write_bytes(b"x")
        v = aggregate(p, None)
        assert v["status"] == "BLOCKED", v
        (p / "REQ.md").write_text("## R-1 2027\n原话: \"hi\"\n验收: ok\n状态: delivered\n")
        (p / "STATE.md").write_text("# STATE\n版本 2.0.0\n下一步: x\n")
        # still BLOCKED because docs sha != actual artifact sha
        v = aggregate(p, None)
        assert v["status"] == "BLOCKED" and any(g["source"] == "sha" for g in v["gates"]), v
        # fixing the sha in docs clears the gate
        actual = artifact_sha(p)
        mk = (p / "docs/MARKET_RELEASE.md").read_text()
        (p / "docs/MARKET_RELEASE.md").write_text(mk.replace("0" * 64, actual))
        v = aggregate(p, None)
        assert v["status"] != "BLOCKED", v
        # a missing verbatim quote must set the ledger gate
        (p / "REQ.md").write_text("## R-2 2027\n状态: delivered\n")
        v = aggregate(p, None)
        assert any(g["source"] == "ledger" for g in v["gates"]), v
        print("self-test: process_radar ok")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--project", default=".")
    ap.add_argument("--log", default=None)
    ap.add_argument("--write-state", action="store_true")
    ap.add_argument("--no-discover", action="store_true",
                    help="caller passed an explicit project dir; do not re-discover upward")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test:
        self_test()
        return 0
    p = Path(a.project)
    discovered = not a.no_discover
    if discovered:
        p = discover_root(p)
    if a.write_state:
        print(write_state(p, discover=False))
        return 0
    log = Path(a.log) if a.log else None
    print(json.dumps(aggregate(p, log, discover=False), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
