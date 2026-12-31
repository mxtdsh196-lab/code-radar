"use strict";
// code-radar 的分数归一化/聚合核心 —— 与 Python 版同一套口径（单一真源）。
//
// 方向（2026-12-29 实跑各工具二进制后确认）：
//   AILINTER  0-100 quality  越高越好  -> 直接用
//   FixMySlop 0-100 slop     越高越糟  -> 100 - s
//   RevHive   0-100 risk     越高越肺部 -> 100 - s
//   Rigour    PASS/FAIL/ERROR 门禁     -> 不进加权，命中即 BLOCKED
//   AILINTER 的 html/css 结构分是空分（IsCodeLanguage=false）-> 必须滤掉

const WEIGHTS = {
  default: { ailinter: 0.40, revhive: 0.35, fixmyslop: 0.25 },
  markup: { ailinter: 0.00, revhive: 0.40, fixmyslop: 0.60 },
};

const MARKUP_EXT = [".html", ".htm", ".css", ".scss", ".sass", ".less", ".vue", ".svelte", ".astro"];
const STRUCTURAL_LANGS = ["python", "go", "java", "kotlin", "c", "cpp", "csharp",
  "javascript", "typescript", "rust", "ruby", "swift", "php", "scala"];

function clamp(v) { return Math.max(0, Math.min(100, Number(v) || 0)); }

function extOf(target) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(target || ""));
  return m ? "." + m[1].toLowerCase() : "";
}

function normalize(raw) {
  const out = {};
  const a = raw.ailinter || {};
  const q = a.quality_score;
  const hasQ = typeof q === "number" && isFinite(q);
  out.ailinter = {
    available: hasQ,
    health: hasQ ? clamp(q) : null,
    raw: hasQ ? q : null,
    direction: "higher_better",
  };

  const f = raw.fixmyslop || {};
  const s = f.slop_score;
  const hasS = typeof s === "number" && isFinite(s);
  out.fixmyslop = {
    available: hasS,
    health: hasS ? clamp(100 - s) : null,
    raw: hasS ? s : null,
    direction: "lower_better_inverted",
  };

  const r = raw.revhive || {};
  const risk = r.risk_score;
  const hasR = typeof risk === "number" && isFinite(risk);
  out.revhive = {
    available: hasR,
    health: hasR ? clamp(100 - risk) : null,
    raw: hasR ? risk : null,
    direction: "lower_better_inverted",
  };

  const g = raw.rigour || {};
  const verdict = typeof g.verdict === "string" ? g.verdict.toUpperCase() : null;
  out.rigour = { available: !!verdict, verdict };
  return out;
}

function collectGates(raw, norm) {
  const gates = [];
  if (norm.rigour.verdict === "FAIL") gates.push({ source: "rigour", reason: "rigour verdict=FAIL" });
  if (norm.rigour.verdict === "ERROR") gates.push({ source: "rigour", reason: "rigour verdict=ERROR (never a pass)" });
  const a = raw.ailinter || {};
  if ((a.secrets_found || 0) > 0) gates.push({ source: "ailinter", reason: "secrets_found=" + a.secrets_found });
  if ((a.critical_vulns || 0) > 0) gates.push({ source: "ailinter", reason: "critical_vulns=" + a.critical_vulns });
  const f = raw.fixmyslop || {};
  if (f.fail_on_hit === true) gates.push({ source: "fixmyslop", reason: "severity >= fail_on threshold" });
  return gates;
}

function aggregate(raw, lang) {
  const norm = normalize(raw || {});
  const ext = extOf(lang);
  const family = MARKUP_EXT.indexOf(ext) >= 0 ? "markup" : "default";
  const weights = WEIGHTS[family];

  let num = 0, den = 0;
  for (const name of Object.keys(weights)) {
    const d = norm[name];
    if (d.available && weights[name] > 0) {
      num += d.health * weights[name];
      den += weights[name];
    }
  }
  const base = den > 0 ? Math.round((num / den) * 100) / 100 : null;
  const gates = collectGates(raw || {}, norm);
  const status = gates.length ? "BLOCKED" : (base === null ? "FAIL" : base >= 75 ? "PASS" : base >= 55 ? "WARN" : "FAIL");

  return {
    status,
    score: gates.length ? null : base,
    base_score: base,
    language_family: family,
    coverage: Math.round(den * 100) / 100,
    dimensions: norm,
    gates,
    weights,
  };
}

module.exports = { normalize, collectGates, aggregate, WEIGHTS, STRUCTURAL_LANGS, clamp, extOf };
