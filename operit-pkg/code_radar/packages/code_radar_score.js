/* METADATA
{
  "name": "code_radar_score",
  "display_name": { "zh": "代码评分", "en": "Code Radar Score" },
  "description": {
    "zh": "给文件或目录跑综合评分：13 个采集器归一化加权 + 硬门禁，返回 PASS/WARN/FAIL/BLOCKED 与逐维度明细。只读打分，不改代码。",
    "en": "Composite score for a file or directory: 13 collectors, normalized weighting and hard gates. Read-only."
  },
  "category": "Code",
  "enabledByDefault": false,
  "tools": [
    {
      "name": "code_radar_score",
      "description": {
        "zh": "给文件或目录打分。返回 status（PASS/WARN/FAIL/BLOCKED）、0-100 健康分 score、逐维度健康分、硬门禁列表。只读，不改代码；约 10 秒（并发采集）。",
        "en": "Score a file or directory. Returns status (PASS/WARN/FAIL/BLOCKED), a 0-100 health score, per-dimension scores and hard gates. Read-only; about 10 seconds."
      },
      "parameters": [
        {
          "name": "proveBefore",
          "description": { "zh": "可选：修复前的 slop-detector 快照路径。传入后验证修复是真的改了代码还是只隐藏了警告（HOLD 即 BLOCKED）。", "en": "Optional pre-fix slop-detector snapshot path; verifies the fix is real (HOLD blocks)." },
          "type": "string",
          "required": false
        },
        {
          "name": "target",
          "description": { "zh": "要评分的文件或目录路径", "en": "File or directory path" },
          "type": "string",
          "required": true
        }
      ]
    }
  ]
}
*/

"use strict";

var RADAR = "/sdcard/Download/Operit/projects/code-radar";

function wrap(p) {
  return Promise.resolve(p).then(function (r) {
    complete(r);
  }).catch(function (e) {
    complete({ success: false, message: String((e && e.message) || e) });
  });
}

function sh(cmd, timeoutMs) {
  return Tools.System.terminal.hiddenExec(cmd, { timeoutMs: timeoutMs || 60000 });
}

function parseVerdict(raw) {
  try {
    var r = JSON.parse(raw);
    if (r && r.status) return r;
  } catch (e) {}
  // 取最后一行 JSON（脚本可能夹带其他输出）
  var lines = String(raw || "").split("\n");
  for (var i = lines.length - 1; i >= 0; i--) {
    var s = lines[i].trim();
    if (s.charAt(0) !== "{") continue;
    try {
      var o = JSON.parse(s);
      if (o && o.status) return o;
    } catch (e2) {}
  }
  return null;
}

async function runScore(target, args) {
  var t = String(target || "").trim();
  if (!t) return { success: false, message: "target 为空：请传入文件或目录路径" };

  var out = "/tmp/cr_score_" + Date.now() + ".json";
  var before = String((args && args.proveBefore) || "").trim();
  var proveArg = before ? " --prove-before " + JSON.stringify(before) : "";
  var cmd = "cd " + RADAR + " && python3 collect.py " + JSON.stringify(t) + proveArg +
            " --out " + out + " >/dev/null 2>&1 && python3 code_radar.py --input " + out +
            " --lang " + JSON.stringify(t);

  var r = await sh(cmd, 90000);
  var raw = String((r && r.output) || "");
  var verdict = parseVerdict(raw);

  try { await sh("rm -f " + out, 5000); } catch (e) {}

  if (!verdict) {
    return {
      success: false,
      message: "评分没有产出 verdict（exit=" + (r && r.exitCode) + "）",
      output: raw.slice(0, 800)
    };
  }

  var dims = {};
  var d = verdict.dimensions || {};
  for (var k in d) {
    dims[k] = { available: d[k].available, health: d[k].health, raw: d[k].raw, verdict: d[k].verdict };
  }

  return {
    success: true,
    target: t,
    status: verdict.status,
    score: verdict.score,
    base_score: verdict.base_score,
    language_family: verdict.language_family,
    coverage: verdict.coverage,
    gates: verdict.gates || [],
    dimensions: dims,
    extra_dimensions: verdict.extra_dimensions || {},
    note: verdict.status === "BLOCKED"
      ? "硬门禁命中，score 为 null；先修门禁再论分。"
      : "分数越高越健康；门禁命中是 BLOCKED，不可被高分稀释。"
  };
}

function code_radar_score(args) {
  return wrap(runScore(args && args.target, args));
}

exports.code_radar_score = code_radar_score;
