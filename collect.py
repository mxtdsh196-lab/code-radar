#!/usr/bin/env python3
"""code-radar collector: run each tool, emit ONE raw JSON for code_radar.aggregate.

Everything here was checked against the real binaries on 2026-12-29:
  ailinter  : `check <f|dir> --format json`; dict for a single file, list for a dir.
              secret_scan / vulnerability_scan are separate arrays at the top level.
  fixmyslop : `scan <f|dir> -f json`; slop_score (0 clean .. 100 slop). exit 1 = fail-on hit.
  revhive   : needs LLM_API_KEY; `revhive demo` returns canned 91 -> never scored.
  rigour    : `review --json`; status PASS/FAIL/ERROR + score; needs a git repo.
  ocr       : native review needs a model endpoint; `delegate preview` works offline.

Absence of a collector is recorded as available=false, never as a 0 score.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
import subprocess
import concurrent.futures
from pathlib import Path

TIMEOUT = 300


def _run(argv: list[str], cwd: Path) -> tuple[int, str, str]:
    try:
        p = subprocess.run(argv, cwd=str(cwd), capture_output=True, text=True, timeout=TIMEOUT)
        return p.returncode, p.stdout, p.stderr
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 127, "", str(exc)


def _exe(name: str) -> str | None:
    return shutil.which(name)


JS_TS_EXT = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"}
KOTLIN_EXT = {".kt", ".kts"}
SLOT_EXT = {".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".go", ".rs"}  # slop-detector supported only


def target_exts(target: Path) -> set[str] | None:
    """Extensions present in target (None = mixed/unknown, do not gate)."""
    if target.is_file():
        return {target.suffix.lower()}
    found: set[str] = set()
    try:
        for p in target.rglob("*"):
            if p.is_file():
                found.add(p.suffix.lower())
    except OSError:
        return None
    return found or None


def collect_prove(target: Path, cwd: Path, before: str | None) -> dict:
    """slop-detector prove: verify a fix is real, vs renamed/hidden warning.

    Requires a snapshot taken BEFORE the fix (--prove-before <path>). Verified
    2026-12-31: REVIEWABLE/FIXED_CANDIDATE on a real fix, HOLD/symbol_removed
    when the warning was hidden by renaming the function, HOLD/PERSISTS when
    nothing changed. Read-only; writes nothing.
    """
    exe = _exe("slop-detector")
    if not exe:
        return {"available": False, "reason": "slop-detector not installed"}
    if not before:
        return {"available": False, "reason": "no --prove-before snapshot"}
    if not Path(before).is_file():
        return {"available": False, "reason": f"snapshot missing: {before}"}
    if target.is_file():
        return {"available": False, "reason": "prove needs a project directory"}
    code, out, err = _run(
        [exe, "prove", str(target), "--before", before, "--format", "json"], cwd
    )
    try:
        data = json.loads(out)
    except ValueError:
        return {"available": False, "reason": f"non-JSON (exit {code}): {err.strip()[:160]}"}
    items = data.get("items") or []
    changed = data.get("changed") or {}
    return {
        "available": True,
        "acceptance": data.get("acceptance"),
        "before_sha256": data.get("before_sha256"),
        "counts": changed.get("counts") or {},
        "new_findings": changed.get("new_findings"),
        "rejected": data.get("rejected") or [],
        "items": [
            {"state": i.get("state"), "reason": i.get("reason"),
             "rule": i.get("rule"), "file": i.get("file"), "symbol": i.get("symbol")}
            for i in items[:50]
        ],
    }


def collect_ailinter(target: Path, cwd: Path) -> dict:
    exe = _exe("ailinter")
    if not exe:
        return {"available": False, "reason": "ailinter not installed"}
    code, out, err = _run([exe, "check", str(target), "--format", "json"], cwd)
    try:
        data = json.loads(out)
    except ValueError:
        return {"available": False, "reason": f"non-JSON (exit {code}): {err.strip()[:160]}"}

    cq = data.get("code_quality")
    rows = [cq] if isinstance(cq, dict) else (cq if isinstance(cq, list) else [])
    files = {}
    for row in rows:
        files[Path(row.get("file_path", "?")).name] = {
            "score": row.get("score"),
            "language": row.get("language"),
            "lines": row.get("lines_of_code"),
            "smells": [s.get("name") for s in (row.get("smells") or [])],
        }
    secrets = data.get("secret_scan") or []
    vulns = data.get("vulnerability_scan") or []
    # AILINTER's generic-api-key rule fires on identifier-like strings and short
    # fragments (e.g. "ailinter.secrets_found", a date literal).  The `secret`
    # field is redacted ("AKIA...MPLE"), so length/shape cannot separate real
    # from noise. Use rule_id instead: provider-specific rules (aws-access-token,
    # ghp_, etc.) are high confidence; generic-api-key alone is low confidence
    # and must not gate.
    def _secret_confident(s) -> bool:
        return str(s.get("rule_id") or "") != "generic-api-key"
    confident_secrets = [s for s in secrets if _secret_confident(s)]
    low_conf_secrets = [s for s in secrets if not _secret_confident(s)]

    vulns = data.get("vulnerability_scan") or []
    scores = [r["score"] for r in rows if isinstance(r.get("score"), (int, float))]

    # AILINTER treats html/css as non-code; its structural score there is not a
    # quality verdict. Mark it N/A so the aggregator re-normalizes instead of
    # stacking a meaningless 99 on top of real signals.
    structural_langs = {"python", "go", "java", "kotlin", "c", "cpp", "csharp",
                        "javascript", "typescript", "rust", "ruby", "swift", "php"}
    structured = [r for r in rows if (r.get("language") or "") in structural_langs]
    struct_scores = [r["score"] for r in structured if isinstance(r.get("score"), (int, float))]

    return {
        "available": bool(rows),
        "quality_score": round(sum(struct_scores) / len(struct_scores), 2) if struct_scores else None,
        "all_files_score": round(sum(scores) / len(scores), 2) if scores else None,
        "structural_files": len(structured),
        "secrets_found": len(confident_secrets),
        "secrets_low_confidence": len(low_conf_secrets),
        "secrets_low_confidence_items": [
            {"rule": x.get("rule_id"), "line": x.get("line"), "secret": x.get("secret")}
            for x in low_conf_secrets[:10]
        ],
        "vulns_found": len(vulns),
        "critical_vulns": sum(1 for v in vulns if str(v.get("severity", "")).lower() in ("critical", "alert")),
        "files": files,
        "secret_files": sorted({Path(s.get("file_path", "?")).name for s in secrets if s.get("file_path")}),
        "vuln_files": sorted({Path(v.get("file_path", "?")).name for v in vulns if v.get("file_path")}),
    }


def collect_fixmyslop(target: Path, cwd: Path) -> dict:
    exe = _exe("fixmyslop")
    if not exe:
        return {"available": False, "reason": "fixmyslop not installed"}
    code, out, err = _run([exe, "scan", str(target), "-f", "json"], cwd)
    try:
        data = json.loads(out)
    except ValueError:
        return {"available": False, "reason": f"non-JSON (exit {code}): {err.strip()[:160]}"}

    issues = data.get("issues") or []
    per_file: dict[str, dict] = {}
    sev: dict[str, int] = {}
    for issue in issues:
        name = Path(issue.get("file_path", "?")).name
        slot = per_file.setdefault(name, {"issues": 0, "by_severity": {}, "rules": []})
        slot["issues"] += 1
        key = str(issue.get("severity", "LOW")).upper()
        sev[key] = sev.get(key, 0) + 1
        slot["by_severity"][key] = slot["by_severity"].get(key, 0) + 1
        slot["rules"].append(issue.get("rule_id"))

    return {
        "available": True,
        "slop_score": data.get("slop_score"),
        "grade": data.get("grade"),
        "lines_scanned": data.get("lines_scanned"),
        "scanned_files": data.get("scanned_files"),
        "issues_count": len(issues),
        "by_severity": sev,
        "fail_on_hit": code == 1,
        "files": per_file,
        "issues": [
            {
                "file": Path(i.get("file_path", "?")).name,
                "line": i.get("line_start"),
                "severity": str(i.get("severity", "")).lower(),
                "rule_id": i.get("rule_id"),
                "title": i.get("title"),
            }
            for i in issues
        ],
    }


def collect_ai_slop_detector(target: Path, cwd: Path) -> dict:
    """flamehaven01/AI-SLOP-Detector (PyPI ai-slop-detector 3.25.0).

    Verified 2026-12-31: single-file JSON has ``deficit_score`` (0-100, higher is
    WORSE), NOT ``score``; status is independent of the score. Project JSON has
    ``weighted_deficit_score`` and ``finding_summary``.
    """
    exe = _exe("slop-detector")
    if not exe:
        return {"available": False, "reason": "slop-detector not installed"}
    argv = [exe, "--json"]
    if target.is_dir():
        argv += ["--project", str(target)]
    else:
        argv += [str(target)]
    code, out, err = _run(argv, cwd)
    try:
        data = json.loads(out)
    except ValueError:
        reason = (err.strip() or out.strip() or "non-JSON")[:160]
        return {"available": False, "reason": f"non-JSON (exit {code}): {reason}"}

    if target.is_dir():
        score = data.get("weighted_deficit_score")
        if score is None:
            score = data.get("avg_deficit_score")
        summary = data.get("finding_summary") or {}
        sev = summary.get("severity") or {}
        return {
            "available": score is not None,
            "deficit_score": score,
            "avg_deficit_score": data.get("avg_deficit_score"),
            "overall_status": data.get("overall_status"),
            "total_files": data.get("total_files"),
            "deficit_files": data.get("deficit_files"),
            "by_severity": sev,
            "scan_coverage": data.get("scan_coverage"),
            "priority_hotspots": data.get("priority_hotspots") or [],
        }

    # For some languages (Rust / Go / Java / C++ ...) slop-detector --json <file>
    # returns the PROJECT shape (weighted_deficit_score) instead of the single-file
    # shape (deficit_score). Accept both so the 0.60 calibrated weight never
    # silently disappears on those languages.
    score = data.get("deficit_score")
    if score is None:
        score = data.get("weighted_deficit_score")
    if score is None:
        score = data.get("avg_deficit_score")
    return {
        "available": score is not None,
        "deficit_score": score,
        "status": data.get("status") or data.get("overall_status"),
        "shape": "single_file" if "deficit_score" in data else "project",
        "ldr_score": (data.get("ldr") or {}).get("ldr_score"),
        "ddc_grade": (data.get("ddc") or {}).get("grade"),
        "pattern_issues": data.get("pattern_issues") or [],
        "warnings": data.get("warnings") or [],
    }


def collect_codelens(target: Path, cwd: Path) -> dict:
    """DropFan/codelens 0.4.3 health v2 (0-100, higher is BETTER).

    Verified 2026-12-31: HTML/CSS are in --list-languages but health v2 returns
    score=0, assessment='insufficient-data', dimensions=[]. Only accept results
    with assessment == 'scored'; otherwise mark N/A to avoid a fake zero.
    """
    exe = _exe("codelens")
    if not exe:
        return {"available": False, "reason": "codelens not installed"}
    code, out, err = _run(
        [exe, "health", "-f", "json", "--health-model", "v2", str(target)], cwd
    )
    try:
        data = json.loads(out)
    except ValueError:
        return {"available": False, "reason": f"non-JSON (exit {code}): {err.strip()[:160]}"}
    if data.get("assessment") != "scored" or data.get("score") is None:
        return {
            "available": False,
            "reason": "insufficient-data" if data.get("assessment") == "insufficient-data" else "no score",
            "assessment": data.get("assessment"),
            "confidence": data.get("confidence"),
        }
    return {
        "available": True,
        "health_score": data.get("score"),
        "grade": data.get("grade"),
        "model": data.get("model"),
        "dimensions": data.get("dimensions") or [],
        "confidence": data.get("confidence"),
        "tail_risk": data.get("tail_risk"),
        "worst_files": data.get("worst_files") or [],
    }


def collect_jscpd(target: Path, cwd: Path) -> dict:
    """kucherenko/jscpd 5.5.0 copy/paste detector (220+ languages).

    Verified 2026-12-31: `--min-lines 3 --min-tokens 10` detects real clones;
    defaults are too coarse for small fixtures. ``statistics.total.percentage``
    is duplicated-line %, NOT a health score (higher = more duplication).
    """
    exe = _exe("jscpd")
    if not exe:
        return {"available": False, "reason": "jscpd not installed"}
    out_dir = Path("/tmp") / f"cr_jscpd_{os.getpid()}"
    shutil.rmtree(out_dir, ignore_errors=True)
    code, out, err = _run(
        [exe, str(target), "--min-lines", "3", "--min-tokens", "10",
         "--reporters", "json", "--output", str(out_dir)], cwd
    )
    report = out_dir / "jscpd-report.json"
    try:
        data = json.loads(report.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"available": False, "reason": f"no JSON report (exit {code}): {err.strip()[:160]}"}
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)
    total = data.get("statistics", {}).get("total") or {}
    if not total.get("lines"):
        return {"available": False, "reason": "jscpd analyzed no files", "total": total}
    return {
        "available": True,
        "duplication_percentage": total.get("percentage"),
        "duplication_tokens_percentage": total.get("percentageTokens"),
        "clones": total.get("clones"),
        "duplicated_lines": total.get("duplicatedLines"),
        "lines": total.get("lines"),
        "sources": total.get("sources"),
        "formats": list((data.get("statistics", {}).get("formats") or {}).keys()),
    }


def collect_safe_anything(target: Path, cwd: Path) -> dict:
    """erkamyaman/safe-anything 1.2.1 SAST + secrets + agent setup scanner.

    Verified 2026-12-31: `--offline --json --fail-on never <target>` returns
    findings[] with severity/rule/family/cwe/owasp, and never fails on missing
    network. Used as a hard gate, NOT as a weighted score.
    """
    exe = _exe("safe-anything")
    if not exe:
        return {"available": False, "reason": "safe-anything not installed"}
    code, out, err = _run(
        [exe, "--offline", "--json", "--fail-on", "never", str(target)], cwd
    )
    try:
        data = json.loads(out)
    except ValueError:
        return {"available": False, "reason": f"non-JSON (exit {code}): {err.strip()[:160]}"}
    findings = data.get("findings") or []
    sev: dict[str, int] = {}
    for f in findings:
        k = str(f.get("severity", "unknown")).lower()
        sev[k] = sev.get(k, 0) + 1
    return {
        "available": True,
        "findings_count": len(findings),
        "by_severity": sev,
        "by_family": sorted({str(f.get("family", "")) for f in findings if f.get("family")}),
        "files_scanned": data.get("files_scanned"),
        "dependency_check": data.get("dependency_check"),
        "findings": [
            {
                "rule": f.get("rule"),
                "severity": str(f.get("severity", "")).lower(),
                "family": f.get("family"),
                "file": f.get("path"),
                "line": f.get("line"),
                "cwe": f.get("cwe"),
                "owasp": f.get("owasp"),
            }
            for f in findings[:80]
        ],
    }


def collect_karpeslop(target: Path, cwd: Path) -> dict:
    """CodeDeficient/KarpeSlop slop index for JS/TS (higher = worse).

    Only runs a locally installed FIXED version (`karpeslop` on PATH or
    /usr/local/lib/node_modules/karpeslop), never downloads via npx.
    Runs in an isolated temp copy so existing ai-slop-report.json files in the
    user's project are never overwritten, and no report is left behind.
    """
    exe = _exe("karpeslop")
    if not exe:
        fixed = Path("/usr/local/lib/node_modules/karpeslop/bin/karpeslop.js")
        if fixed.exists() and _exe("node"):
            exe = None  # resolved as argv below
        else:
            return {"available": False,
                    "reason": "karpeslop not installed locally (fixed version required; no auto-download)"}
    ext = target.suffix.lower() if target.is_file() else ""
    if target.is_file() and ext not in (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"):
        return {"available": False, "reason": "KarpeSlop only scans JS/TS"}
    argv0 = [exe] if exe else [_exe("node"), str(fixed)]
    with tempfile.TemporaryDirectory(prefix="cr_karpeslop_") as td:
        tmp = Path(td) / ("target" + (target.suffix if target.is_file() else ""))
        if target.is_file():
            shutil.copy2(target, tmp)
        else:
            shutil.copytree(target, tmp, ignore=shutil.ignore_patterns(
                "node_modules", ".git", "dist", "build", "ai-slop-report.json"))
        _run(argv0 + [str(tmp)], cwd=tmp)
        report = tmp / "ai-slop-report.json"
        if not report.exists():
            report = tmp.parent / "ai-slop-report.json"
        try:
            data = json.loads(report.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            return {"available": False, "reason": f"no valid report in temp copy: {str(exc)[:120]}"}
    idx = data.get("slopIndex") or {}
    return {
        "available": True,
        "slop_index_total": idx.get("total"),
        "application_lines": idx.get("applicationLines"),
        "axes": {str(a.get("axis")): a.get("score") for a in (idx.get("axes") or [])},
        "by_severity": data.get("bySeverity") or {},
        "total_occurrences": data.get("totalOccurrences"),
    }


def collect_codemetrics(target: Path, cwd: Path) -> dict:
    """richardwooding/codemetrics 0.13.1 per-function cyclomatic/cognitive.

    Verified 2026-12-31: `-f json <target>` returns an array of functions with
    ``cyclomatic`` and ``cognitive``; no score, so used as an evidence metric
    with a threshold gate (cognitive >= 15 flagged), never a weighted score.
    """
    exe = _exe("codemetrics")
    if not exe:
        return {"available": False, "reason": "codemetrics not installed"}
    code, out, err = _run([exe, "-f", "json", str(target)], cwd)
    try:
        rows = json.loads(out)
    except ValueError:
        return {"available": False, "reason": f"non-JSON (exit {code}): {err.strip()[:160]}"}
    if not isinstance(rows, list):
        return {"available": False, "reason": "unexpected JSON shape"}
    cog = [r.get("cognitive") for r in rows if isinstance(r.get("cognitive"), (int, float))]
    cyc = [r.get("cyclomatic") for r in rows if isinstance(r.get("cyclomatic"), (int, float))]
    hot = [r for r in rows if float(r.get("cognitive") or 0) >= 15]
    return {
        "available": bool(rows),
        "functions": len(rows),
        "max_cognitive": max(cog) if cog else None,
        "max_cyclomatic": max(cyc) if cyc else None,
        "avg_cognitive": round(sum(cog) / len(cog), 2) if cog else None,
        "high_complexity_functions": [
            {"file": Path(r.get("file", "?")).name, "function": r.get("function"),
             "cognitive": r.get("cognitive"), "cyclomatic": r.get("cyclomatic")}
            for r in hot[:20]
        ],
    }


def collect_detekt(target: Path, cwd: Path) -> dict:
    """detekt 1.23.8 Kotlin static analysis (JSON report).

    Verified 2026-12-31: detekt 1.23.8 CLI supports `--report sarif:<path>`
    (NOT `json:`); exit 2 on findings is normal and does NOT mean the report
    is missing. SARIF results[].level maps to warning/error/note.
    """
    jar = Path("/usr/local/share/detekt-cli.jar")
    if not jar.exists():
        return {"available": False, "reason": "detekt-cli.jar not installed"}
    ext = target.suffix.lower() if target.is_file() else ""
    if ext not in (".kt", ".kts") and target.is_file():
        return {"available": False, "reason": "detekt only scans Kotlin"}
    out = Path("/tmp") / f"cr_detekt_{os.getpid()}.sarif"
    try:
        _run(["java", "-jar", str(jar), "--input", str(target),
              "--report", f"sarif:{out}"], cwd)
        if not out.exists():
            return {"available": False, "reason": "no detekt SARIF report"}
        data = json.loads(out.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        return {"available": False, "reason": str(exc)[:160]}
    finally:
        out.unlink(missing_ok=True)
    findings = (data.get("runs") or [{}])[0].get("results") or []
    sev: dict[str, int] = {}
    for f in findings:
        k = str(f.get("level", "unknown")).lower()
        sev[k] = sev.get(k, 0) + 1
    return {
        "available": True,
        "findings_count": len(findings),
        "by_severity": sev,
        "rules": sorted({str(f.get("ruleId", "")) for f in findings}),
    }


def collect_revhive(target: Path, cwd: Path) -> dict:
    exe = _exe("revhive")
    if not exe:
        return {"available": False, "reason": "revhive not installed"}
    if not os.environ.get("LLM_API_KEY"):
        return {"available": False, "reason": "no LLM_API_KEY (demo output is canned, never scored)"}
    code, out, err = _run([exe, "review", "--file", str(target), "--format", "json"], cwd)
    try:
        data = json.loads(out)
    except ValueError:
        return {"available": False, "reason": f"no JSON (exit {code}): {err.strip()[:160]}"}
    if data.get("failed") or data.get("risk_score_withheld") or data.get("risk_score") is None:
        return {"available": False, "reason": data.get("error") or "risk score withheld"}
    return {
        "available": True,
        "risk_score": data["risk_score"],
        "total_findings": data.get("total_findings"),
        "provenance": data.get("provenance") or {},
        "findings": [
            {
                "file": Path(f.get("file_path") or "").name or None,
                "severity": f.get("severity"),
                "agent": f.get("agent"),
                "title": f.get("title"),
                "line": f.get("line"),
            }
            for f in (data.get("findings") or [])[:80]
        ],
    }


def collect_rigour(target: Path, cwd: Path) -> dict:
    exe = _exe("rigour")
    if not exe:
        return {"available": False, "reason": "rigour not installed"}
    code, out, err = _run([exe, "review", "--json"], cwd)
    try:
        data = json.loads(out)
    except ValueError:
        return {"available": False, "reason": f"no JSON (exit {code}): {err.strip()[:160]}"}
    status = data.get("status")
    if not status:
        return {"available": False, "reason": data.get("error") or "no verdict"}
    return {
        "available": True,
        "verdict": status,
        "score": data.get("score"),
        "ai_health_score": data.get("ai_health_score"),
        "structural_score": data.get("structural_score"),
        "total_failures": data.get("total_failures"),
        "filtered_failures": data.get("filtered_failures"),
        "failures": [
            {
                "gate": f.get("gate"),
                "severity": f.get("severity"),
                "file": f.get("file"),
                "line": f.get("line"),
                "message": f.get("message"),
            }
            for f in (data.get("failures") or [])[:50]
        ],
    }


def collect_ocr(target: Path, cwd: Path) -> dict:
    """OpenCodeReview: preview-only offline; NOT displayed or scored."""
    exe = _exe("ocr")
    if not exe:
        return {"available": False, "reason": "ocr not installed (preview only, not scored)"}
    code, out, err = _run([exe, "delegate", "preview"], cwd)
    if code != 0:
        return {"available": False, "reason": f"delegate preview failed (exit {code}); preview only, not scored"}
    files = [l.strip()[2:].strip() for l in out.splitlines() if l.strip().startswith("- `")]
    return {
        "available": bool(files),
        "mode": "delegate-preview",
        "scored": False,
        "displayed": False,
        "note": "preview only; native review needs an LLM endpoint, so OpenCodeReview is neither displayed nor scored",
        "files": files,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="code-radar collector")
    ap.add_argument("target", help="file or directory to score")
    ap.add_argument("--out", default="-")
    ap.add_argument("--prove-before", help="slop-detector snapshot JSON taken before the fix")
    args = ap.parse_args()

    raw_target = Path(args.target)
    # Resolve relative paths against the caller's real cwd (NOT the script directory).
    if not raw_target.exists():
        print(json.dumps({"error": "target_not_found", "target": str(raw_target),
                          "hint": "Path does not exist relative to current working directory; use an absolute path."},
                         ensure_ascii=False), file=sys.stderr)
        return 2
    target = raw_target.resolve()
    cwd = target.parent if target.is_file() else target
    exts = target_exts(target)
    has_js_ts = exts is None or bool(exts & JS_TS_EXT)
    has_kotlin = exts is None or bool(exts & KOTLIN_EXT)
    has_slot = exts is None or bool(exts & SLOT_EXT)
    skip = lambda reason: {"available": False, "reason": reason}

    # Hard dependencies needed for a meaningful score. Missing ones are reported
    # explicitly instead of falling silently to FAIL.
    required = ["ailinter", "fixmyslop", "slop-detector", "codelens", "jscpd", "safe-anything"]
    missing_deps = [name for name in required if not _exe(name)]

    jobs = {
        "ailinter": lambda: collect_ailinter(target, cwd),
        "fixmyslop": lambda: collect_fixmyslop(target, cwd),
        "revhive": lambda: collect_revhive(target, cwd),
        # Single-file scoring must not run repo-wide rigour review -- other
        # files in the same repository would block scoring of this file.
        "rigour": (lambda: skip("single-file scoring: repo-wide rigour skipped")) if target.is_file()
                  else (lambda: collect_rigour(target, cwd)),
        "ocr": lambda: collect_ocr(target, cwd),
        "ai_slop_detector": (lambda: collect_ai_slop_detector(target, cwd)) if has_slot else (lambda: skip("no slop-detector language in target")),
        "codelens": lambda: collect_codelens(target, cwd),
        "jscpd": lambda: collect_jscpd(target, cwd),
        "safe_anything": lambda: collect_safe_anything(target, cwd),
        "karpeslop": (lambda: collect_karpeslop(target, cwd)) if has_js_ts else (lambda: skip("no JS/TS in target")),
        "codemetrics": lambda: collect_codemetrics(target, cwd),
        "detekt": (lambda: collect_detekt(target, cwd)) if has_kotlin else (lambda: skip("no Kotlin in target")),
        "prove": lambda: collect_prove(target, cwd, args.prove_before),
    }
    # If the target is a file with no supported code extension, do not fabricate a
    # score: every collector returns available=false / NOT_SCORED so the aggregator
    # never emits PASS 100 for a document, config or shell script.
    CODE_EXT = {".py",".js",".jsx",".ts",".tsx",".mjs",".cjs",".go",".rs",".java",".kt",".kts",
                ".c",".cc",".cpp",".h",".hpp",".cs",".rb",".php",".swift",".scala",".lua",".pl",".r",".m",".mm",
                ".html",".htm",".css",".scss",".sass",".less",".vue",".svelte",".astro",".sql"}
    if target.is_file() and target.suffix.lower() not in CODE_EXT:
        reason = "non-code file (" + target.suffix.lower() + "): no code-quality collector applies"
        jobs = {k: (lambda r=reason: skip(r)) for k in jobs}

    raw = {"target": str(target), "missing_dependencies": missing_deps,
           "install_hint": ("Install missing tools: " + ", ".join(missing_deps)) if missing_deps else ""}
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        futures = {pool.submit(fn): name for name, fn in jobs.items()}
        for fut in concurrent.futures.as_completed(futures):
            name = futures[fut]
            try:
                raw[name] = fut.result()
            except Exception as exc:
                raw[name] = skip(f"collector error: {exc}"[:160])
    raw = {k: raw[k] for k in ["target", "missing_dependencies", "install_hint"] + list(jobs) if k in raw}
    text = json.dumps(raw, ensure_ascii=False, indent=2)
    if args.out == "-":
        print(text)
    else:
        Path(args.out).write_text(text, encoding="utf-8")
        print(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
