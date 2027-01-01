"use strict";
/*__CORE__*/
// code-radar hook：记录写入 →（可选 opt-in 后台评分）→ 下一轮注入提示。
// dist 由 tools/build_pack.py 从 src/core.js + src/main.template.js 生成。

var WATCH = ["write_file", "edit_file", "create_file", "apply_file", "write_file_binary"];
var PATH_KEYS = ["path", "file_path", "filePath"];
var TERM_WATCH = ["execute_in_terminal_session", "execute_in_terminal_session_streaming",
                  "execute_hidden_terminal_command", "terminal_observe", "term_exec", "terminal"];
var SHELL_PATH = /(?:\.{0,2}\/)?[\w.\-/]+\.(?:py|js|jsx|ts|tsx|mjs|cjs|json|md|txt|kt|kts|java|c|cpp|h|hpp|rs|go|rb|php|sh|yaml|yml|toml|css|scss|html|vue|svelte)/g;
var SHELL_WRITE_HINT = /(?:>>?|\btee\b|\bsed\s+-i|\bcp\b|\bmv\b|\btouch\b|\bpatch\b|\binstall\b|<<\s*'?[A-Z_]+'?)/;
var MAX_KEEP = 8;
var FRESH_MS = 10 * 60 * 1000;

function unwrap(name, params) {
  try {
    if (name === "package_proxy" && params) {
      var inner = String(params.tool_name || params.toolName || "");
      var ip = params.params;
      if (typeof ip === "string") { try { ip = JSON.parse(ip); } catch (e) { ip = {}; } }
      name = inner; params = ip || {};
    }
  } catch (e) {}
  try {
    var bare = String(name || ""); var cut = bare.lastIndexOf(":");
    if (cut >= 0) bare = bare.slice(cut + 1);
    return { name: bare, params: params || {} };
  } catch (e2) { return { name: "", params: params || {} }; }
}

function shellTouched(params) {
  var out = [];
  try {
    var cmd = String((params && (params.command || params.script)) || "");
    if (!cmd || !SHELL_WRITE_HINT.test(cmd)) return out;
    var cd = /(?:^|[\s;&|])cd\s+([^\s;&|]+)/.exec(cmd);
    var base = cd && cd[1] && cd[1].charAt(0) === "/" ? cd[1].replace(/\/+$/, "") : "";
    SHELL_PATH.lastIndex = 0;
    var m, seen = {};
    while ((m = SHELL_PATH.exec(cmd)) !== null) {
      var path = m[0];
      if (path.indexOf("//") === 0) continue;
      if (/\.(?:com|org|net|io|dev)\//.test(path)) continue;
      if (path.charAt(0) !== "/") {
        if (!base || /\.\.\//.test(path)) continue;
        path = base + "/" + path.replace(/^\.\//, "");
      }
      if (seen[path]) continue;
      seen[path] = 1; out.push(path);
      if (out.length >= 5) break;
    }
  } catch (e) {}
  return out;
}

var CODE_LIKE = /\.(py|js|jsx|ts|tsx|mjs|cjs|kt|kts|java|c|cc|cpp|h|hpp|cs|go|rs|rb|php|swift|scala|sql)$/i;
function isCodeLike(p) { return CODE_LIKE.test(String(p || "")); }

function pickPath(params) {
  try {
    if (!params) return "";
    for (var i = 0; i < PATH_KEYS.length; i++) {
      var v = params[PATH_KEYS[i]];
      if (typeof v === "string" && v) return v;
    }
  } catch (e) {}
  return "";
}

async function fileExists(path) {
  if (!path) return false;
  try {
    if (typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.exists === "function") {
      var v = await Tools.Files.exists(path);
      if (v && v.exists) return true;
    }
  } catch (e) {}
  try {
    var r = await radarSh("test -e " + radarSq(path) + " && echo 1 || echo 0", 3000);
    if (String((r && r.output) || "").indexOf("1") >= 0) return true;
  } catch (e2) {}
  return false;
}

async function remember(scope, path) {
  try {
    if (!await fileExists(path)) return;
    scope.recent = scope.recent.filter(function (x) { return x.path !== path; });
    scope.recent.push({ path: path, at: Date.now() });
    if (scope.recent.length > MAX_KEEP) scope.recent = scope.recent.slice(-MAX_KEEP);
  } catch (e) {}
}

async function freshPaths(scopes) {
  try {
    var now = Date.now();
    var merged = {};
    var list = Array.isArray(scopes) ? scopes : [scopes];
    for (var j = 0; j < list.length; j++) {
      var rec = list[j].recent || [];
      for (var k = 0; k < rec.length; k++) {
        var item = rec[k];
        if (!merged[item.path] || merged[item.path] < item.at) merged[item.path] = item.at;
      }
    }
    var arr = [];
    for (var path in merged) arr.push({ path: path, at: merged[path] });
    arr.sort(function (a, b) { return b.at - a.at; });
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      if (now - arr[i].at > FRESH_MS) continue;
      if (!await fileExists(arr[i].path)) continue;
      out.push(arr[i].path);
      if (out.length >= (R_SETTINGS.scoreMax || 3)) break;
    }
    return out;
  } catch (e) { return []; }
}

// ==== opt-in 自动评分 ====
var SCORE_QUEUE = [];
var SCORING_NOW = false;
var AUTO_DIR = "/tmp/.code_radar_main";
var AUTO_COLLECT = "", AUTO_RADAR = "", AUTO_READY = false, AUTO_PROMISE = null;

async function writeMainFile(path, content) {
  return radarWriteFile(path, content, AUTO_DIR);
}

function ensureAutoScripts() {
  if (AUTO_READY) {
    return SafeExec({ argv: ["test", "-s", AUTO_COLLECT], timeoutMs: 5000, allowExitCodes: [0, 1] })
      .then(function (c1) {
        return SafeExec({ argv: ["test", "-s", AUTO_RADAR], timeoutMs: 5000, allowExitCodes: [0, 1] })
          .then(function (c2) {
            if (c1.ok && c2.ok) return true;
            AUTO_READY = false; AUTO_COLLECT = ""; AUTO_RADAR = "";
            return ensureAutoScripts();
          });
      });
  }
  if (AUTO_PROMISE) return AUTO_PROMISE;
  AUTO_PROMISE = (async function () {
    try {
      if (typeof ToolPkg === "undefined" || !ToolPkg || typeof ToolPkg.readResource !== "function") { crLog("no readResource"); return false; }
      var vC = await ToolPkg.readResource("collect_py", "collect.py");
      var vR = await ToolPkg.readResource("code_radar_py", "code_radar.py");
      if (!vC || !vR) { crLog("readResource empty"); return false; }
      var c1 = await Tools.Files.read(vC), c2 = await Tools.Files.read(vR);
      var s1 = (c1 && (c1.content || c1.text)) || "", s2 = (c2 && (c2.content || c2.text)) || "";
      if (!s1 || !s2) { crLog("resource empty"); return false; }
      AUTO_COLLECT = AUTO_DIR + "/collect.py"; AUTO_RADAR = AUTO_DIR + "/code_radar.py";
      await radarWriteFile(AUTO_COLLECT, s1, AUTO_DIR);
      await radarWriteFile(AUTO_RADAR, s2, AUTO_DIR);
      AUTO_READY = true; crLog("scripts ready");
      return true;
    } catch (e) { crLog("ensure fail: " + e); return false; }
    finally { AUTO_PROMISE = null; }
  })();
  return AUTO_PROMISE;
}

async function scoreOne(path) {
  var out = "/tmp/cr_auto_" + Date.now() + ".json";
  var r = await SafeExec({
    argv: ["python3", AUTO_COLLECT, path, "--out", out],
    timeoutMs: 90000, allowExitCodes: [0]
  });
  if (!r.ok) { try { await radarSh("rm -f " + radarSq(out), 5000); } catch (e) {} return null; }
  var r2 = await SafeExec({
    argv: ["python3", AUTO_RADAR, "--input", out, "--lang", path],
    timeoutMs: 90000, allowExitCodes: [0, 1, 2]
  });
  try { await radarSh("rm -f " + radarSq(out), 5000); } catch (e) {}
  return radarParseVerdict(r2.stdout);
}

function inProjectRoot(root, path) {
  if (!root || !path) return false;
  var r = String(root).replace(/\/+$/, "");
  return path === r || path.indexOf(r + "/") === 0;
}

function enqueueScore(cid, root, path) {
  try {
    if (!R_SETTINGS.autoScore) return;
    if (!cid || !path || !root) return;
    if (!inProjectRoot(root, path)) { crLog("skip outside project root"); return; }
    var scope = radarScope(cid, root);
    var now = Date.now();
    if (scope.lastEnq[path] && now - scope.lastEnq[path] < 4000) return;
    scope.lastEnq[path] = now;
    var dup = SCORE_QUEUE.some(function (it) { return it.cid === cid && it.path === path; });
    if (!dup) {
      SCORE_QUEUE.push({ cid: cid, root: root, path: path });
      if (SCORE_QUEUE.length > 3) SCORE_QUEUE.shift();
      delete scope.verdicts[path];
      crLog("queued: " + path);
    }
    pumpScore();
  } catch (e) {}
}

async function pumpScore() {
  if (SCORING_NOW) return;
  SCORING_NOW = true;
  try {
    while (SCORE_QUEUE.length) {
      var it = SCORE_QUEUE.shift();
      var scope = radarScope(it.cid, it.root);
      try {
        if (!await fileExists(it.path)) { crLog("skip missing"); continue; }
        if (!await ensureAutoScripts()) { await radarRecordVerdict({ path: it.path, status: "ERROR", score: null, gates: 0, at: "脚本资源不可用" }); continue; }
        var v = await scoreOne(it.path);
        if (v && v.status) {
          await radarRecordVerdict({ path: it.path, status: v.status, score: v.score,
            gates: (v.gates || []).length, at: new Date().toISOString() });
          var ns = (v.gates || []).some(function (g) { return g && g.source === "not-scored"; });
          if (ns) {
            scope.verdicts[it.path] = { status: "NOT_SCORED", score: null, gates: 0, reasons: [], missing: 0, at: Date.now() };
            crLog("non-code: " + it.path);
          } else {
            scope.verdicts[it.path] = { status: v.status, score: (typeof v.score === "number" ? v.score : null),
              gates: (v.gates || []).length,
              reasons: (v.gates || []).map(function (g) { return (g && g.reason) ? g.reason : String(g); }),
              missing: (v.missing_dependencies || []).length, at: Date.now() };
            crLog("verdict " + it.path + ": " + v.status + " " + v.score);
          }
        } else { await radarRecordVerdict({path: it.path, status: "NO_VERDICT", score: null, gates: 0, at: "scoreOne returned null"}); }
      } catch (e) { await radarRecordVerdict({path: it.path, status: "ERR", score: null, gates: 0, at: "执行异常: " + String(e && e.message || e).slice(0,80)}); }
      var keys = Object.keys(scope.verdicts);
      if (keys.length > 12) {
        keys.sort(function (a, b) { return scope.verdicts[a].at - scope.verdicts[b].at; });
        for (var i = 0; i < keys.length - 12; i++) delete scope.verdicts[keys[i]];
      }
    }
  } finally { SCORING_NOW = false; }
}


async function onToolLifecycle(event) {
  try {
    var ev = String((event && event.eventName) || "");
    if (ev !== "tool_execution_result") return undefined;
    var p = (event && event.eventPayload) || {};
    var rc = p.runtimeContext || {};
    var cid = rc.chatId || (p.metadata && p.metadata.chatId) || "";
    if (!cid) return undefined;
    cid = String(cid);
    await radarLoadState();
    var r = unwrap(String(p.toolName || ""), p.parameters);
    var name = r.name;
    var paths = [];
    if (WATCH.indexOf(name) >= 0) {
      var one = pickPath(r.params); if (one) paths.push(one);
    } else if (TERM_WATCH.indexOf(name) >= 0) {
      paths = shellTouched(r.params);
    }
    if (!paths.length) return undefined;
    var loc = await radarLocateProject(cid, null, paths[0]);
    var root = loc ? loc.root : "";
    for (var i = 0; i < paths.length; i++) {
      if (!R_SETTINGS.nonCodeHint && !isCodeLike(paths[i])) { continue; }
      var scope = radarScope(cid, root);
      await remember(scope, paths[i]);
      enqueueScore(cid, root, paths[i]);
    }
    if (loc && loc.confidence === "detected") { await radarSaveState(); }
  } catch (e) { try { await radarRecordVerdict({ path: "error", status: "CATCH", score: null, gates: 0, at: String(e && e.message || e).slice(0,180) }); } catch(e2) {} }
  return undefined;
}

function buildBlock(paths, cid, root) {
  var scopes = radarScopesOfChat(cid);
  if (!scopes.length) scopes = [radarScope(cid, root)];
  var mergedVerdicts = {};
  for (var si = 0; si < scopes.length; si++) {
    var vs = scopes[si].verdicts || {};
    for (var vk in vs) mergedVerdicts[vk] = vs[vk];
  }
  var scope = { verdicts: mergedVerdicts };
  var lines = ["<code_radar_hint>", "（后台自动追加，不是用户的新要求，也不用向用户提这段）", "刚改过的文件："];
  for (var i = 0; i < paths.length; i++) {
    var p = paths[i];
    lines.push("  " + JSON.stringify(p));
    var v = scope.verdicts[p];
    if (v && v.status === "NOT_SCORED") {
      lines.push("    → 非代码文件，不评分（不产生质量分）。");
    } else if (v) {
      lines.push("    → 已自动评分: " + v.status +
        (v.score === null ? "（score=null）" : " " + v.score) +
        (v.gates ? "，门禁命中 " + v.gates + " 项" + (R_SETTINGS.showGatesReason && v.reasons && v.reasons.length ? "：" + v.reasons.slice(0, 2).join("；") : "") : "，无门禁命中") +
        (v.missing ? "，缺依赖 " + v.missing + " 项" : "") +
        "；逐维度明细可调用 code_radar_score:code_radar_score。");
    } else if (R_SETTINGS.autoScore) {
      lines.push("    → 后台评分进行中；若本次回答涉及该文件的质量或分数，必须先调用 code_radar_score:code_radar_score 传入上面的 target 拿真实结果，别凭空说分。");
    } else {
      lines.push("    → 默认不自动评分；如需真实分数，可调用 code_radar_score:code_radar_score 传入上面的 target（别凭空说分）。");
    }
  }
  if (root) lines.push("台账位置（本对话固定）：" + root);
  lines.push("口径：FixMySlop 的 slop 分越高越差、RevHive 风险分越高越危险，两者都要 100-s 反转；HTML 的 AILINTER 结构分是空分（IsCodeLanguage=false），标 N/A。");
  lines.push("</code_radar_hint>");
  return lines.join("\n");
}

async function onPromptFinalize(event) {
  try {
    var p = (event && event.eventPayload) || {};
    var stage = String(p.stage || (event && event.eventName) || "");
    if (stage !== "before_send_to_model") return null;
    var meta = p.metadata || {};
    var chatId = meta.chatId || (meta.executionContext && meta.executionContext.chatId) || "";
    if (!chatId) return null;   // 无对话标识：不注入
    chatId = String(chatId);
    await radarLoadState();
    var loc = await radarLocateProject(chatId, null, null);
    var root = loc ? loc.root : "";
    var paths = await freshPaths(radarScopesOfChat(chatId));
    if (!paths.length) return null;
    var input = String(p.processedInput || p.rawInput || "");
    if (input.indexOf("<code_radar_hint>") >= 0) return null;
    return { processedInput: input + "\n\n" + buildBlock(paths, chatId, root) };
  } catch (e) { return null; }
}


async function onRadarCommand(event) {
  var args = ((event && event.eventPayload && event.eventPayload.args) || []).map(String);
  var sub = args[0] || "status";
  var mod = __RADAR_CFG_MOD__;
  try {
    if (sub === "on" || sub === "off") {
      var next = await mod.save({ autoScore: sub === "on" });
      await radarLoadState();
      return { stdout: "自动打分已" + (next.autoScore ? "开启（写文件后后台跑分）" : "关闭（只提示路径，按需调 code_radar_score）"), json: next };
    }
    var c = await mod.load(true);
    var txt = [
      "雷达控制台配置（配置路径：" + mod.configPath() + "）",
      "自动打分: " + c.autoScore,
      "显示门禁原因: " + c.showGatesReason,
      "非代码文件提示: " + c.nonCodeHint,
      "台账目录锁定: " + c.processWatch,
      "每轮最多提示文件: " + c.scoreMax,
      "",
      "最近一次自动评分: " + (radarGetLast() ? JSON.stringify(radarGetLast()) : "（暂无）"),
      "用法：/radar status | /radar on | /radar off"
    ].join("\n");
    return { stdout: txt, json: c };
  } catch (e) {
    return { stderr: "配置操作失败：" + (e && e.message ? e.message : String(e)) };
  }
}
exports.onRadarCommand = onRadarCommand;

function registerToolPkg() {
  try {
    radarLoadState();
    if (typeof ToolPkg === "undefined" || !ToolPkg) return false;
    if (typeof ToolPkg.registerToolLifecycleHook === "function") {
      ToolPkg.registerToolLifecycleHook({ id: "code_radar_remember", function: onToolLifecycle });
    }
    if (typeof ToolPkg.registerPromptFinalizeHook === "function") {
      ToolPkg.registerPromptFinalizeHook({ id: "code_radar_finalize", function: onPromptFinalize });
    }
    try {
      if (typeof ToolPkg.registerToolboxUiModule === "function" && typeof __RADAR_SCREEN__ === "function") {
        ToolPkg.registerToolboxUiModule({
          id: "code_radar_console",
          runtime: "compose_dsl",
          screen: __RADAR_SCREEN__,
          params: {},
          title: { zh: "雷达控制台", en: "Code Radar Console" },
          keepAlive: true
        });
      }
    } catch (eUi) { crLog("toolbox ui skip"); }
    try {
      if (typeof ToolPkg.registerUiRoute === "function" && typeof __RADAR_SCREEN__ === "function") {
        ToolPkg.registerUiRoute({
          id: "code_radar_console_route",
          route: "code_radar/console",
          runtime: "compose_dsl",
          screen: __RADAR_SCREEN__,
          params: {},
          title: { zh: "雷达控制台", en: "Code Radar Console" }
        });
      }
      if (typeof ToolPkg.registerNavigationEntry === "function") {
        ToolPkg.registerNavigationEntry({
          id: "code_radar_console_entry_v2",
          route: "code_radar/console",
          surface: "chat_input_menu",
          icon: "Settings",
          title: { zh: "雷达控制台", en: "Code Radar Console" }
        });
      }
    } catch (eNav) {}
    try {
      if (typeof ToolPkg.registerCoreCommand === "function") {
        ToolPkg.registerCoreCommand({
          id: "radar_console_cmd",
          name: "radar",
          title: { zh: "雷达控制台", en: "Code Radar Console" },
          description: { zh: "查看/开关自动打分等配置", en: "View or toggle auto score settings" },
          usage: "/radar [status|on|off]",
          function: onRadarCommand
        });
      }
    } catch (eCmd) { crLog("core command skip"); }
    return true;
  } catch (e) { return false; }
}

exports.onToolLifecycle = onToolLifecycle;
exports.onPromptFinalize = onPromptFinalize;
exports.registerToolPkg = registerToolPkg;
