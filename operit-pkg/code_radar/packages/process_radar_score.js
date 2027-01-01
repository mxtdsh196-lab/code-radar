/* METADATA
{
  "name": "process_radar_score",
  "display_name": { "zh": "过程评分", "en": "Process Radar Score" },
  "description": {
    "zh": "给项目的‘过程’打分：恢复力（STATE.md）、保真度（版本与 sha 一致性、REQ 台账）、效率（错误复发）。带硬门禁。只读。",
    "en": "Scores project process: recovery (STATE.md), fidelity (version/sha consistency, REQ ledger), efficiency (error recurrence). Hard gates. Read-only."
  },
  "category": "Code",
  "enabledByDefault": false,
  "tools": [
    {
      "name": "process_radar_score",
      "description": {
        "zh": "给项目过程打分：返回 status、score、fidelity/efficiency/recovery 三维与 gates。可选 writeState 重写 STATE.md。",
        "en": "Score project process: status, score, fidelity/efficiency/recovery and gates."
      },
      "parameters": [
        { "name": "project", "description": { "zh": "项目目录路径", "en": "Project directory" }, "type": "string", "required": true },
        { "name": "log", "description": { "zh": "可选：toolpkg.log 路径", "en": "Optional toolpkg.log path" }, "type": "string", "required": false },
        { "name": "writeState", "description": { "zh": "可选：重写 STATE.md", "en": "Optional: rewrite STATE.md" }, "type": "boolean", "required": false }
        ,{ "name": "dir", "description": { "zh": "可选：台账目录，AI 可指定；不传自动推项目根", "en": "Optional ledger dir" }, "type": "string", "required": false }
      ]
    }
  ]
}
*/
"use strict";

var RADAR_DIR = "/tmp/.code_radar_pkg";
var PROCESS_PY = "";
var LOAD_PROMISE = null;

function alog(m) { try { if (typeof console !== "undefined" && console.info) console.info("[proc_auto] " + m); } catch (e) {} }
function q(v) { return "'" + String(v).replace(/'/g, "'\\''") + "'"; }
function sh(cmd, t) { return Tools.System.terminal.hiddenExec(cmd, { timeoutMs: t || 60000 }); }
function wrap(p) {
  return Promise.resolve(p).then(function (r) { complete(r); }).catch(function (e) {
    complete({ success: false, message: String((e && e.message) || e) });
  });
}

async function writeProotFile(path, content) {
  var body = String(content);
  var delim = "CR_PROC_" + Date.now() + "_" + Math.floor(Math.random() * 1000000000);
  while (body.indexOf(delim) >= 0) delim += "x";
  var cmd = "mkdir -p " + q(RADAR_DIR) + " && cat > " + q(path) + " <<'" + delim + "'\n" + body + "\n" + delim;
  var r = await sh(cmd, 20000);
  if (r && r.exitCode && r.exitCode !== 0) throw new Error("write failed");
}

function ensureScript() {
  if (PROCESS_PY) return Promise.resolve(true);
  if (LOAD_PROMISE) return LOAD_PROMISE;
  LOAD_PROMISE = (async function () {
    try {
      if (typeof ToolPkg === "undefined" || !ToolPkg || typeof ToolPkg.readResource !== "function") { alog("no ToolPkg.readResource"); return false; }
      if (typeof Tools === "undefined" || !Tools.Files || typeof Tools.Files.read !== "function") { alog("no Tools.Files.read"); return false; }
      var v = await ToolPkg.readResource("process_py", "process_radar.py");
      if (!v) { alog("readResource returned empty"); return false; }
      alog("resource path: " + v);
      var c = await Tools.Files.read(v);
      var src = (c && (c.content || c.text)) || "";
      if (!src) { alog("read file returned empty for " + v); return false; }
      PROCESS_PY = RADAR_DIR + "/process_radar.py";
      await writeProotFile(PROCESS_PY, src);
      alog("scripts ready: " + PROCESS_PY + " bytes=" + src.length);
      return true;
    } catch (e) { alog("ensure err: " + e); PROCESS_PY = ""; return false; }
    finally { LOAD_PROMISE = null; }
  })();
  return LOAD_PROMISE;
}

function tryJSON(raw) {
  try { var r = JSON.parse(raw); if (r && r.dimensions) return r; } catch (e) {}
  return null;
}
async function run(args) {
  var proj = String((args && args.project) || (args && args.dir) || "").trim();
  if (!proj) return { success: false, message: "project 为空" };
  var ok = await ensureScript();
  if (!ok) return { success: false, message: "脚本资源没有加载成功" };
  var cmd = "python3 " + q(PROCESS_PY);
  if (args.writeState) cmd += " --write-state --project " + q(proj);
  else cmd += " --project " + q(proj);
  if (args.log) cmd += " --log " + q(String(args.log));
  // 显式传入的 project/dir 优先：不让 discover_root 再往上跳（审核 #4）
  if (args.project || args.dir) cmd += " --no-discover";
  var r = await sh(cmd, 60000);
  var raw = String((r && r.output) || "");
  if (args.writeState) {
    // 必须确认 STATE.md 真的写到了指定项目目录，才返回成功
    var stateFile = (proj.replace(/\/+$/, "")) + "/STATE.md";
    var chk = await sh("[ -s " + q(stateFile) + " ] && echo 1 || echo 0", 5000);
    var verified = String((chk && chk.output) || "").indexOf("1") >= 0;
    if (!verified || (r && r.exitCode && r.exitCode !== 0)) {
      return { success: false, message: "STATE.md 写入未确认（project=" + proj + "）", output: raw.slice(0, 600) };
    }
    return { success: true, wrote: true, project: proj, verified: true, output: raw.slice(0, 1500) };
  }
  var v = tryJSON(raw);
  if (!v) return { success: false, message: "no verdict (exit=" + (r && r.exitCode) + ")", output: raw.slice(0, 600) };
  return { success: true, project: proj, status: v.status, score: v.score, gates: v.gates || [], dimensions: v.dimensions || {}, scoring: v.scoring || {} };
}

function process_radar_score(args) { return wrap(run(args)); }
exports.process_radar_score = process_radar_score;
