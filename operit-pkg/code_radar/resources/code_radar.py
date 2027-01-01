#!/usr/bin/env python3
"""code-radar: normalize + aggregate multi-tool code scores.

Single source of truth for score direction, gate override and language routing.
Reads one collected JSON (see collect.py) and emits one verdict JSON.

Score direction (verified by running the binaries on 2026-12-29):
  AILINTER     : 0-100 quality, higher is BETTER        -> use as-is
  FixMySlop    : 0-100 slop,    higher is WORSE (0=clean)-> 100 - score
  RevHive      : 0-100 risk,    higher is WORSE (0=safe) -> 100 - score
  Rigour       : PASS/FAIL/ERROR gate, NOT a weighted term -> override
  OpenCodeReview: line issues, no total score           -> severity deduction

Stdlib only. `python3 code_radar.py --self-test` runs 6 checks.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# Weight table by language family. Missing / N/A dimensions re-normalize so that
# an absent score never silently becomes a 0.
# Calibrated 2026-12-31 on a 24-file planted-defect corpus
# (calibrate/corpus: 4 tiers x 6 variants, tier = defect load).
#   Spearman rho vs tier   ai_slop_detector -1.00, ailinter -0.95,
#                          fixmyslop -0.95, codelens -0.95, jscpd -0.80
#   Under the old 0.40/0.35/0.25 table tier0 and tier1 both scored 100.0
#   (no separation). Adding ai_slop_detector makes the 4 tiers monotone
#   (100 / 88 / 74 / 30 at 0.25/0.15/0.60) with gap0-3 = 70.0.
# revhive stays declared at 0.35 weight but is unavailable without an
# LLM_API_KEY, so its weight re-normalizes away (coverage drops to 0.65).
WEIGHTS = {
    "default": {"ai_slop_detector": 0.60, "ailinter": 0.25, "fixmyslop": 0.15},
    "markup":  {"fixmyslop": 1.00},
}
# Dimensions that are reported but never enter the weighted score (they are
# gates or evidence only). Kept here so aggregate() can renormalize cleanly.
WEIGHTED_DIMS = ("ailinter", "fixmyslop", "revhive", "ai_slop_detector")
MARKUP_EXT = {".html", ".htm", ".css", ".scss", ".sass", ".less", ".vue", ".svelte", ".astro"}

SEVERITY_DEDUCTION = {"critical": 8.0, "high": 4.0, "medium": 1.5, "low": 0.4, "info": 0.0}
HARD_SEVERITIES = {"critical"}


def clamp(v: float) -> float:
    return max(0.0, min(100.0, v))


def normalize(raw: dict) -> dict:
    """Convert each collector's native score into health semantics (higher=better).

    Missing or explicitly N/A dimensions return available=False, never 0.
    """
    out = {}
    a = raw.get("ailinter") or {}
    q = a.get("quality_score")
    out["ailinter"] = {
        "available": isinstance(q, (int, float)),
        "health": clamp(float(q)) if isinstance(q, (int, float)) else None,
        "raw": q,
        "direction": "higher_better",
    }

    f = raw.get("fixmyslop") or {}
    s = f.get("slop_score")
    out["fixmyslop"] = {
        "available": isinstance(s, (int, float)),
        "health": clamp(100.0 - float(s)) if isinstance(s, (int, float)) else None,
        "raw": s,
        "direction": "lower_better_inverted",
    }

    r = raw.get("revhive") or {}
    risk = r.get("risk_score")
    out["revhive"] = {
        "available": isinstance(risk, (int, float)),
        "health": clamp(100.0 - float(risk)) if isinstance(risk, (int, float)) else None,
        "raw": risk,
        "direction": "lower_better_inverted",
    }

    g = raw.get("rigour") or {}
    verdict = g.get("verdict")
    out["rigour"] = {
        "available": isinstance(verdict, str),
        "verdict": verdict.upper() if isinstance(verdict, str) else None,
    }

    # Extra dimensions: reported for evidence, NOT double-counted with existing
    # weighted buckets (AILINTER + codelens are both composite health scores;
    # FixMySlop + ai-slop-detector are both slop scores).
    a = raw.get("ai_slop_detector") or {}
    d = a.get("deficit_score")
    out["ai_slop_detector"] = {
        "available": a.get("available") is True and isinstance(d, (int, float)),
        "health": clamp(100.0 - float(d)) if isinstance(d, (int, float)) else None,
        "raw": d,
        "direction": "lower_better_inverted",
        "status": a.get("status") or a.get("overall_status"),
    }
    c = raw.get("codelens") or {}
    h = c.get("health_score")
    out["codelens"] = {
        "available": c.get("available") is True and isinstance(h, (int, float)),
        "health": clamp(float(h)) if isinstance(h, (int, float)) else None,
        "raw": h,
        "direction": "higher_better",
        "grade": c.get("grade"),
        "confidence": c.get("confidence"),
    }
    j = raw.get("jscpd") or {}
    p = j.get("duplication_percentage")
    out["jscpd"] = {
        "available": j.get("available") is True and isinstance(p, (int, float)),
        "health": clamp(100.0 - float(p)) if isinstance(p, (int, float)) else None,
        "raw": p,
        "direction": "lower_better_inverted",
        "clones": j.get("clones"),
        "duplicated_lines": j.get("duplicated_lines"),
        "lines": j.get("lines"),
    }
    k = raw.get("karpeslop") or {}
    si = k.get("slop_index_total")
    out["karpeslop"] = {
        "available": k.get("available") is True and isinstance(si, (int, float)),
        "health": clamp(100.0 - float(si)) if isinstance(si, (int, float)) else None,
        "raw": si,
        "direction": "lower_better_inverted",
        "axes": k.get("axes") or {},
    }
    cm = raw.get("codemetrics") or {}
    out["codemetrics"] = {
        "available": cm.get("available") is True,
        "functions": cm.get("functions") or 0,
        "max_cognitive": cm.get("max_cognitive"),
        "max_cyclomatic": cm.get("max_cyclomatic"),
        "avg_cognitive": cm.get("avg_cognitive"),
        "high_complexity_count": len(cm.get("high_complexity_functions") or []),
    }
    dk = raw.get("detekt") or {}
    out["detekt"] = {
        "available": dk.get("available") is True,
        "findings_count": dk.get("findings_count") or 0,
        "by_severity": dk.get("by_severity") or {},
        "rules": (dk.get("rules") or [])[:20],
    }
    pv = raw.get("prove") or {}
    out["prove"] = {
        "available": pv.get("available") is True,
        "acceptance": pv.get("acceptance"),
        "counts": pv.get("counts") or {},
        "new_findings": pv.get("new_findings"),
        "rejected": pv.get("rejected") or [],
    }
    return out


def collect_gates(raw: dict, norm: dict) -> list[dict]:
    """Hard gates are non-overridable; AI scores cannot dilute them."""
    gates = []
    if norm["rigour"]["verdict"] == "FAIL":
        gates.append({"source": "rigour", "reason": "rigour verdict=FAIL"})
    if norm["rigour"]["verdict"] == "ERROR":
        gates.append({"source": "rigour", "reason": "rigour verdict=ERROR (never a pass)"})
    a = raw.get("ailinter") or {}
    if a.get("secrets_found", 0) > 0:
        gates.append({"source": "ailinter", "reason": f"secrets_found={a['secrets_found']}"})
    if a.get("critical_vulns", 0) > 0:
        gates.append({"source": "ailinter", "reason": f"critical_vulns={a['critical_vulns']}"})
    f = raw.get("fixmyslop") or {}
    if f.get("fail_on_hit") is True:
        gates.append({"source": "fixmyslop", "reason": "severity >= fail_on threshold"})
    sa = raw.get("safe_anything") or {}
    if sa.get("available") is True:
        sev = sa.get("by_severity") or {}
        high = int(sev.get("high", 0) or 0)
        crit = int(sev.get("critical", 0) or 0)
        if high + crit > 0:
            gates.append({"source": "safe_anything", "reason": f"high+={high}, critical={crit}"})
    dk = raw.get("detekt") or {}
    dsev = dk.get("by_severity") or {}
    dh = int(dsev.get("error", 0) or 0)
    dw = int(dsev.get("warning", 0) or 0)
    if dh > 0 or dw >= 5:
        gates.append({"source": "detekt", "reason": f"error={dh}, warning={dw}"})
    pv = raw.get("prove") or {}
    if pv.get("available") is True and pv.get("acceptance") == "HOLD":
        counts = pv.get("counts") or {}
        reason = ", ".join(f"{k}={v}" for k, v in counts.items()) or "unverified fix"
        gates.append({"source": "prove", "reason": f"acceptance=HOLD ({reason})"})
    return gates


def deduce_issues(issues: list[dict]) -> tuple[float, bool]:
    """Convert line-level findings (OpenCodeReview etc.) into a soft deduction."""
    penalty = 0.0
    has_hard = False
    for it in issues:
        sev = str(it.get("severity", "info")).lower()
        penalty += SEVERITY_DEDUCTION.get(sev, 0.0)
        if sev in HARD_SEVERITIES and it.get("hard_gate") is True:
            has_hard = True
    return penalty, has_hard


def aggregate(raw: dict, lang: str = "default") -> dict:
    norm = normalize(raw)
    ext = Path(lang).suffix.lower() if "." in lang else ""
    family = "markup" if ext in MARKUP_EXT else "default"
    weights = WEIGHTS[family]

    num = 0.0
    den = 0.0
    for name, w in weights.items():
        d = norm.get(name) or {}
        if d.get("available") and w > 0 and isinstance(d.get("health"), (int, float)):
            num += d["health"] * w
            den += w

    base_score = round(num / den, 2) if den > 0 else None
    penalty, issue_hard = deduce_issues(raw.get("issues") or [])
    final_score = round(clamp(base_score - penalty), 2) if base_score is not None else None

    gates = collect_gates(raw, norm)
    if issue_hard:
        gates.append({"source": "issues", "reason": "critical issue marked hard_gate"})

    missing = raw.get("missing_dependencies") or []
    # A collector that scanned 0 lines (e.g. FixMySlop on .txt/.sh) returns
    # slop_score=0, which would otherwise contribute 0.15 weight and produce a
    # bogus PASS 100. Treat empty scans as unavailable, never as a clean score.
    fm = raw.get("fixmyslop") or {}
    fm_empty = (fm.get("lines_scanned") == 0)
    if fm_empty:
        norm["fixmyslop"]["available"] = False
        norm["fixmyslop"]["health"] = None
        den -= weights.get("fixmyslop", 0) if norm["fixmyslop"].get("available") else 0
        # recompute numerator/denominator cleanly from available dims only
        num = 0.0
        den = 0.0
        for name, w in weights.items():
            d = norm.get(name) or {}
            if d.get("available") and w > 0 and isinstance(d.get("health"), (int, float)):
                num += d["health"] * w
                den += w
        base_score = round(num / den, 2) if den > 0 else None
        final_score = round(clamp(base_score - penalty), 2) if base_score is not None else None
    no_scorer = den <= 0
    if no_scorer and not gates:
        # Never report a bare FAIL when no weighted scorer produced a number.
        non_code = any("non-code file" in str((raw.get(k) or {}).get("reason") or "")
                       for k in raw if isinstance(raw.get(k), dict))
        if non_code:
            gates.append({"source": "not-scored", "reason": "non-code file: no code-quality collector applies (score intentionally null)"})
        else:
            gates.append({
                "source": "dependencies",
                "reason": "no usable weighted scorer; " +
                          (("missing: " + ", ".join(missing) + ". " + (raw.get("install_hint") or "")) if missing
                           else "install ailinter / fixmyslop / slop-detector / codelens / jscpd / safe-anything"),
            })

    status = "BLOCKED" if gates else (
        "PASS" if final_score is not None and final_score >= 75 else
        "WARN" if final_score is not None and final_score >= 55 else "FAIL"
    )

    # Explicitly declare what counts toward the score vs reference/gates only.
    scoring = {
        "weighted": [k for k, w in weights.items() if w > 0 and (norm.get(k) or {}).get("available")],
        "unavailable_weighted": [k for k, w in weights.items() if w > 0 and not (norm.get(k) or {}).get("available")],
        "reference_only": ["codelens", "jscpd", "karpeslop", "codemetrics", "detekt", "prove", "ocr", "safety"],
        "gates_only": ["rigour", "ailinter.secrets_found", "ailinter.critical_vulns",  # gitleaks:allow
                       "fixmyslop.fail_on_hit", "safe_anything", "detekt", "prove", "dependencies"],
        "note": "OpenCodeReview (ocr) is preview-only: neither displayed nor scored. "
                "RevHive risk score is reference-only without LLM_API_KEY and not in the weighted total.",
    }

    return {
        "status": status,
        "score": None if gates else final_score,
        "base_score": base_score,
        "issue_penalty": round(penalty, 2),
        "language_family": family,
        "coverage": round(den, 2),
        "dimensions": norm,
        "extra_dimensions": {
            "ai_slop_detector": norm["ai_slop_detector"],
            "codelens": norm["codelens"],
            "jscpd": norm["jscpd"],
            "safety": {
                "available": (raw.get("safe_anything") or {}).get("available") is True,
                "findings_count": (raw.get("safe_anything") or {}).get("findings_count") or 0,
                "by_severity": (raw.get("safe_anything") or {}).get("by_severity") or {},
                "by_family": (raw.get("safe_anything") or {}).get("by_family") or [],
            },
            "karpeslop": norm["karpeslop"],
            "codemetrics": norm["codemetrics"],
            "detekt": norm["detekt"],
            "prove": norm["prove"],
        },
        "gates": gates,
        "weights": weights,
        "scoring": scoring,
        "missing_dependencies": missing,
        "install_hint": raw.get("install_hint") or "",
    }


def to_sarif(verdict: dict, target: str) -> dict:
    """Render a verdict as SARIF 2.1.0 (gates = error, weak dims = warning)."""
    rules = []
    results = []
    seen = set()

    def add_rule(rule_id: str, name: str, text: str):
        if rule_id in seen:
            return
        seen.add(rule_id)
        rules.append({
            "id": rule_id,
            "name": name,
            "shortDescription": {"text": text},
            "defaultConfiguration": {"level": "error"},
        })

    for g in verdict.get("gates") or []:
        src = str(g.get("source") or "code-radar")
        rid = f"code-radar/gate/{src}"
        add_rule(rid, f"gate:{src}", f"Hard gate from {src}")
        results.append({
            "ruleId": rid,
            "level": "error",
            "message": {"text": f"{src}: {g.get('reason')}"},
            "locations": [{"physicalLocation": {"artifactLocation": {"uri": target}}}],
        })

    score = verdict.get("score")
    status = verdict.get("status")
    if verdict.get("gates"):
        pass
    elif status in ("FAIL", "WARN"):
        rid = "code-radar/score/low"
        add_rule(rid, "low-score", f"code-radar score {score} ({status})")
        results.append({
            "ruleId": rid,
            "level": "error" if status == "FAIL" else "warning",
            "message": {"text": f"code-radar score={score} status={status} family={verdict.get('language_family')}"},
            "locations": [{"physicalLocation": {"artifactLocation": {"uri": target}}}],
        })

    for name, d in (verdict.get("dimensions") or {}).items():
        h = d.get("health")
        if isinstance(h, (int, float)) and h < 55:
            rid = f"code-radar/dimension/{name}"
            add_rule(rid, f"dim:{name}", f"{name} health is low")
            results.append({
                "ruleId": rid,
                "level": "warning",
                "message": {"text": f"{name}: health={h} raw={d.get('raw')} direction={d.get('direction')}"},
                "locations": [{"physicalLocation": {"artifactLocation": {"uri": target}}}],
            })

    return {
        "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
        "version": "2.1.0",
        "runs": [{
            "tool": {"driver": {
                "name": "code-radar",
                "informationUri": "https://github.com/operit/code-radar",
                "rules": rules,
            }},
            "results": results,
            "properties": {
                "status": status,
                "score": score,
                "base_score": verdict.get("base_score"),
                "language_family": verdict.get("language_family"),
                "coverage": verdict.get("coverage"),
            },
        }],
    }


def decide_exit(verdict: dict, fail_under: float | None) -> int:
    """0 = ok, 1 = score below threshold / FAIL, 2 = hard gate (BLOCKED)."""
    if verdict.get("gates"):
        return 2
    status = verdict.get("status")
    score = verdict.get("score")
    if status == "FAIL":
        return 1
    if fail_under is not None and isinstance(score, (int, float)) and score < fail_under:
        return 1
    if fail_under is not None and score is None:
        return 1
    return 0

def self_test() -> None:
    # Weights calibrated 2026-12-31: ai_slop_detector 0.60 / ailinter 0.25 /
    # fixmyslop 0.15 (default), fixmyslop 1.00 (markup). revhive is no longer a
    # weighted term (never available without LLM_API_KEY; evidence only).

    # 1. Direction: slop=90 and risk=90 are WORSE, not better.
    r = aggregate({"ailinter": {"quality_score": 90},
                   "fixmyslop": {"slop_score": 90},
                   "revhive": {"risk_score": 90}})
    assert r["dimensions"]["fixmyslop"]["health"] == 10.0, r
    assert r["dimensions"]["revhive"]["health"] == 10.0, r
    # 0.25*90 + 0.15*10 = 24.0 over den 0.40 = 60.0 (revhive unweighted)
    assert r["score"] == 60.0 and r["status"] == "WARN", r

    # 2. Clean slop=0 / risk=5 + high quality -> high score.
    r = aggregate({"ailinter": {"quality_score": 95},
                   "fixmyslop": {"slop_score": 0},
                   "revhive": {"risk_score": 5}})
    # 0.25*95 + 0.15*100 = 23.75 + 15 = 38.75 over 0.40 = 96.875
    assert r["score"] == 96.88, r
    assert r["status"] == "PASS", r

    # 3. Hard gate beats high AI scores (not diluted).
    r = aggregate({"ailinter": {"quality_score": 99},
                   "fixmyslop": {"slop_score": 0},
                   "revhive": {"risk_score": 0},
                   "rigour": {"verdict": "FAIL"}})
    assert r["status"] == "BLOCKED" and r["score"] is None, r

    # 4. Leaked secret gate.
    r = aggregate({"ailinter": {"quality_score": 90, "secrets_found": 2}})
    assert r["status"] == "BLOCKED", r

    # 5. HTML: AILINTER N/A -> weights re-normalized, not 0.
    r = aggregate({"ailinter": {"quality_score": None},
                   "fixmyslop": {"slop_score": 10},
                   "revhive": {"risk_score": 20}}, lang="page.html")
    assert r["language_family"] == "markup" and r["coverage"] == 1.0, r
    # markup = fixmyslop 1.00 -> health 90
    assert r["score"] == 90.0, r

    # 5b. ai_slop_detector carries the calibrated weight when available.
    r = aggregate({"ailinter": {"quality_score": 100},
                   "fixmyslop": {"slop_score": 0},
                   "ai_slop_detector": {"available": True, "deficit_score": 50}})
    # 0.60*50 + 0.25*100 + 0.15*100 = 30 + 25 + 15 = 70.0, coverage 1.0
    assert r["score"] == 70.0 and r["coverage"] == 1.0, r
    assert r["status"] == "WARN", r

    # 6. Line issues deduct softly; critical+hard_gate blocks.
    r = aggregate({"ailinter": {"quality_score": 90},
                   "issues": [{"severity": "high"}, {"severity": "medium"}]})
    # only ailinter is present -> weight re-normalizes to it, base=90, 90-5.5=84.5
    assert r["issue_penalty"] == 5.5 and r["score"] == 84.5, r
    assert r["coverage"] == 0.25, r  # ailinter is 0.25 of the calibrated table
    r = aggregate({"ailinter": {"quality_score": 90},
                   "issues": [{"severity": "critical", "hard_gate": True}]})
    assert r["status"] == "BLOCKED", r

    # 7. CI exit codes: BLOCKED=2, below threshold=1, ok=0.
    assert decide_exit({"gates": [{"source": "x"}], "status": "BLOCKED", "score": None}, 50) == 2
    assert decide_exit({"gates": [], "status": "PASS", "score": 91.5}, 95) == 1
    assert decide_exit({"gates": [], "status": "PASS", "score": 91.5}, 80) == 0

    print("self-test: 7/7 passed")


def main() -> int:
    p = argparse.ArgumentParser(description="code-radar aggregate scorer")
    p.add_argument("--input", help="collected JSON path (or '-' for stdin)")
    p.add_argument("--lang", default="default", help="file path or extension for language routing")
    p.add_argument("--self-test", action="store_true")
    p.add_argument("--fail-under", type=float, default=None,
                   help="exit 1 when score < N (BLOCKED always exits 2)")
    p.add_argument("--sarif", help="write SARIF 2.1.0 to this path")
    p.add_argument("--target", default="", help="target path for SARIF locations (optional)")
    p.add_argument("--quiet", action="store_true", help="print only the exit-code summary")
    args = p.parse_args()
    if args.self_test:
        self_test()
        return 0
    if not args.input:
        p.error("--input is required unless --self-test")
    text = sys.stdin.read() if args.input == "-" else Path(args.input).read_text(encoding="utf-8")
    raw = json.loads(text)
    verdict = aggregate(raw, args.lang)
    if args.sarif:
        target = args.target or raw.get("target") or args.lang
        Path(args.sarif).write_text(
            json.dumps(to_sarif(verdict, target), ensure_ascii=False, indent=2), encoding="utf-8")
    if args.quiet:
        summary = {"status": verdict["status"], "score": verdict["score"],
                   "gates": verdict["gates"], "exit": decide_exit(verdict, args.fail_under)}
        print(json.dumps(summary, ensure_ascii=False))
    else:
        print(json.dumps(verdict, ensure_ascii=False, indent=2))
    return decide_exit(verdict, args.fail_under)


if __name__ == "__main__":
    raise SystemExit(main())
