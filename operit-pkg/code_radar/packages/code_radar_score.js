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

// 脚本由包自身提供（manifest.resources）解出到 proot 可见的临时目录，
// 不依赖开发机路径，也不依赖 VFS 与 proot 的路径映射关系。
var RADAR = "";
var COLLECT_PY = "";
var RADAR_PY = "";
var RADAR_DIR = "/tmp/.code_radar_pkg";

/** shell 单引号安全引用：任何字符都只会作为数据传递。 */
function q(v) {
  return "'" + String(v).replace(/'/g, "'\\''") + "'";
}

/** 用带引号的 heredoc 把资源内容写入 proot 侧，分隔符随机且防撞。 */
async function writeProotFile(path, content) {
  var body = String(content);
  var delim = "CR_EOF_" + Date.now() + "_" + Math.floor(Math.random() * 1000000000);
  while (body.indexOf(delim) >= 0) delim += "x";
  var cmd = "mkdir -p " + q(RADAR_DIR) + " && cat > " + q(path) + " <<'" + delim + "'\n" +
            body + "\n" + delim;
  var r = await sh(cmd, 20000);
  if (r && r.exitCode && r.exitCode !== 0) {
    throw new Error("write failed: " + ((r && r.output) || r.exitCode));
  }
}

async function ensureScripts() {
  if (RADAR_PY) return true;
  try {
    if (typeof ToolPkg === "undefined" || !ToolPkg || typeof ToolPkg.readResource !== "function") return false;
    if (typeof Tools === "undefined" || !Tools.Files || typeof Tools.Files.read !== "function") return false;

    var vCollect = await ToolPkg.readResource("collect_py", "collect.py");
    var vRadar = await ToolPkg.readResource("code_radar_py", "code_radar.py");
    if (!vCollect || !vRadar) return false;

    var cr = await Tools.Files.read(vCollect);
    var rr = await Tools.Files.read(vRadar);
    var collectSrc = (cr && (cr.content || cr.text)) || "";
    var radarSrc = (rr && (rr.content || rr.text)) || "";
    if (!collectSrc || !radarSrc) return false;

    COLLECT_PY = RADAR_DIR + "/collect.py";
    RADAR_PY = RADAR_DIR + "/code_radar.py";
    RADAR = RADAR_DIR;
    await writeProotFile(COLLECT_PY, collectSrc);
    await writeProotFile(RADAR_PY, radarSrc);
    return true;
  } catch (e) { return false; }
}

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

  var ready = await ensureScripts();
  if (!ready) return { success: false, message: "脚本资源没有加载成功" };

  var out = "/tmp/cr_score_" + Date.now() + ".json";
  var before = String((args && args.proveBefore) || "").trim();
  var proveArg = before ? " --prove-before " + q(before) : "";
  // 所有外部传入值一律单引号引用，避免路径里的特殊字符被 shell 解释
  var cmd = "cd " + q(RADAR) + " && python3 " + q(COLLECT_PY) + " " + q(t) + proveArg +
            " --out " + q(out) + " >/dev/null 2>&1 && python3 " + q(RADAR_PY) +
            " --input " + q(out) + " --lang " + q(t);

  var r = await sh(cmd, 90000);
  var raw = String((r && r.output) || "");
  var verdict = parseVerdict(raw);

  try { await sh("rm -f " + q(out), 5000); } catch (e) {}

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
