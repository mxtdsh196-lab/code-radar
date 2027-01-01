/* METADATA
{
  "name": "code_radar_score",
  "display_name": { "zh": "代码评分", "en": "Code Radar Score" },
  "description": {
    "zh": "主动给文件或目录跑一次综合评分：13 个采集器归一化加权 + 硬门禁，返回 PASS/WARN/FAIL/BLOCKED 与逐维度明细。只读打分，不改代码。",
    "en": "Composite score for a file or directory: 13 collectors, normalized weighting and hard gates. Read-only."
  },
  "category": "Code",
  "enabledByDefault": false,
  "tools": [
    {
      "name": "code_radar_score",
      "description": {
        "zh": "主动给文件或目录打分。返回 status（PASS/WARN/FAIL/BLOCKED）、0-100 健康分 score、逐维度健康分、硬门禁列表与依赖提示。只读，不改代码；约 10 秒（并发采集）。",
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
var LOAD_PROMISE = null;

/** shell 单引号安全引用：任何字符都只会作为数据传递。 */
function q(v) {
  return "'" + String(v).replace(/'/g, "'\\''") + "'";
}

/** 带引号 heredoc 写 proot 侧脚本，分隔符随机防撞。 */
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

/** 两个脚本都写好才标记就绪；并发调用共享同一个 Promise，避免半初始化。 */
function ensureScripts() {
  if (RADAR_PY && COLLECT_PY) return Promise.resolve(true);
  if (LOAD_PROMISE) return LOAD_PROMISE;
  LOAD_PROMISE = (async function () {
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
    } catch (e) {
      RADAR = ""; COLLECT_PY = ""; RADAR_PY = "";
      return false;
    } finally {
      LOAD_PROMISE = null;
    }
  })();
  return LOAD_PROMISE;
}

/**
 * 解析 target：
 * 1) proot 侧直接存在 → 用绝对路径；
 * 2) 相对路径 → 按 hiddenExec 真实 cwd realpath；
 * 3) VFS 路径（write_file 写入的 /operitapp/outputs/...，proot 看不到）→
 *    从 VFS 读出内容，落到 RADAR_DIR 的临时副本（保留扩展名供语言路由）。
 * 返回 { path, temp }，temp=true 时调用方用完需删。
 */
async function resolveTarget(t) {
  var r = await sh("test -e " + q(t) + " && echo 1 || echo 0", 5000);
  if (r && String(r.output || "").indexOf("1") >= 0) {
    if (t.charAt(0) === "/") return { path: t, temp: false };
    var r2 = await sh("realpath " + q(t) + " 2>/dev/null || true", 5000);
    var abs = String((r2 && r2.output) || "").trim().split("\n").pop().trim();
    return (abs.charAt(0) === "/") ? { path: abs, temp: false } : null;
  }
  try {
    if (typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.read === "function") {
      var v = await Tools.Files.read(t);
      var src = (v && (v.content || v.text));
      if (typeof src === "string" && src.length > 0) {
        var base = String(t).split("/").pop() || "target.txt";
        var safe = base.replace(/[^A-Za-z0-9._-]/g, "_");
        var tempPath = RADAR_DIR + "/vfs_" + Date.now() + "_" +
                       Math.floor(Math.random() * 1000000000) + "_" + safe;
        await writeProotFile(tempPath, src);
        return { path: tempPath, temp: true };
      }
    }
  } catch (e) {}
  return null;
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

var parseVerdict = (function () {
  function tryJSON(raw) {
    try {
      var r = JSON.parse(raw);
      if (r && r.status) return r;
    } catch (e) {}
    return null;
  }
  return function (raw) {
    var hit = tryJSON(raw);
    if (hit) return hit;
    var lines = String(raw || "").split("\n");
    for (var i = lines.length - 1; i >= 0; i--) {
      var s = lines[i].trim();
      if (s.charAt(0) !== "{") continue;
      hit = tryJSON(s);
      if (hit) return hit;
    }
    return null;
  };
})();

async function runScore(target, args) {
  var t = String(target || "").trim();
  if (!t) return { success: false, message: "target 为空：请传入文件或目录路径" };

  var resolved = await resolveTarget(t);
  if (!resolved) {
    return {
      success: false,
      message: "目标不存在：" + t + "。相对路径按当前工作目录解析；请确认路径或使用绝对路径。",
      target: t
    };
  }
  var abs = resolved.path;

  var ready = await ensureScripts();
  if (!ready) {
    if (resolved.temp) { try { await sh("rm -f " + q(abs), 5000); } catch (e) {} }
    return { success: false, message: "脚本资源没有加载成功" };
  }

  var out = "/tmp/cr_score_" + Date.now() + ".json";
  var before = String((args && args.proveBefore) || "").trim();
  var proveArg = "";
  if (before) {
    var b = await resolveTarget(before);
    if (!b) {
      if (resolved.temp) { try { await sh("rm -f " + q(abs), 5000); } catch (e) {} }
      return { success: false, message: "proveBefore 快照不存在：" + before };
    }
    proveArg = " --prove-before " + q(b.path);
  }
  // 不 cd 到脚本目录，保证相对路径已按 hiddenExec 真实 cwd 解析
  var cmd = "python3 " + q(COLLECT_PY) + " " + q(abs) + proveArg +
            " --out " + q(out) + " >/dev/null 2>&1 && python3 " + q(RADAR_PY) +
            " --input " + q(out) + " --lang " + q(abs);

  var r = await sh(cmd, 90000);
  var raw = String((r && r.output) || "");
  var verdict = parseVerdict(raw);

  try { await sh("rm -f " + q(out), 5000); } catch (e) {}
  if (resolved.temp) { try { await sh("rm -f " + q(abs), 5000); } catch (e) {} }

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
    scoring: verdict.scoring || {},
    missing_dependencies: verdict.missing_dependencies || [],
    install_hint: verdict.install_hint || "",
    note: verdict.status === "BLOCKED"
      ? "硬门禁命中或缺少评分依赖，score 为 null；先修门禁或补齐依赖再论分。"
      : "分数越高越健康；门禁命中是 BLOCKED，不可被高分稀释。"
  };
}

function code_radar_score(args) {
  return wrap(runScore(args && args.target, args));
}

exports.code_radar_score = code_radar_score;
