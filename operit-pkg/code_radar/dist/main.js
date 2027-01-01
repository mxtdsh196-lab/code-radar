"use strict";
// code-radar hook：记录刚写入的文件 →（可选）后台评分 → 下一轮发消息前注入提示。
//
// 关键约束（Operit2 源码 ToolPkgToolLifecycleBridge.rs 确认）：
//   只有 tool_call_intercept 阶段会 decode_intercept_result()，返回值非法就报
//   "Tool lifecycle interception action must be exactly allow or block"。
//   → intercept 阶段一律 return undefined，只处理 result 阶段。
//
// 2.2 市场审核修复：
//   1) 按对话隔离：RECENT/VERDICTS/队列全部以 chatId 为键；取不到 chatId 直接跳过。
//   2) 默认只提示不自动评分（.code_radar_settings.json 里 autoScore=true 才开启）。
//   3) 后台脚本必须全部写入并验证非空才算就绪；并发共享同一次准备。
//   4) 项目根探测失败不回退到文件所在子目录（避免台账锁进子目录）。

var WATCH = ["write_file", "edit_file", "create_file", "apply_file", "write_file_binary"];
var PATH_KEYS = ["path", "file_path", "filePath"];
var TERM_WATCH = ["execute_in_terminal_session", "execute_in_terminal_session_streaming",
                  "execute_hidden_terminal_command", "terminal_observe", "term_exec", "terminal"];
var SHELL_PATH = /(?:\.{0,2}\/)?[\w.\-/]+\.(?:py|js|jsx|ts|tsx|mjs|cjs|json|md|txt|kt|kts|java|c|cpp|h|hpp|rs|go|rb|php|sh|yaml|yml|toml|css|scss|html|vue|svelte)/g;
var MAX_KEEP = 8;
var FRESH_MS = 10 * 60 * 1000;

// ==== 按对话隔离的状态 ====
var CHATS = {};            // chatId -> {recent:[{path,at}], verdicts:{path:v}, lastEnq:{path:ts}}
function chat(cid) {
  if (!CHATS[cid]) CHATS[cid] = { recent: [], verdicts: {}, lastEnq: {} };
  return CHATS[cid];
}

var CHAT_CFG = {};         // chatId -> {dir, at}  台账目录（本对话固定）
var SETTINGS = { autoScore: false };
var SETTINGS_PATH = "/storage/emulated/0/Download/Operit/.code_radar_settings.json";
var CHAT_MAP_PATH = "/storage/emulated/0/Download/Operit/.code_radar_chats.json";
var CHAT_MAP_LOADED = false;

function alog(msg) {
  try { if (typeof console !== "undefined" && console.info) console.info("[cr_auto] " + msg); } catch (e) {}
}

// 把 package_proxy 这类壳拆一层：toolName=package_proxy 时，真工具在 params.tool_name / params.params 里
function unwrap(name, params) {
  try {
    if (name === "package_proxy" && params) {
      var inner = String(params.tool_name || params.toolName || "");
      var ip = params.params;
      if (typeof ip === "string") { try { ip = JSON.parse(ip); } catch (e) { ip = {}; } }
      name = inner;
      params = ip || {};
    }
  } catch (e) {}
  try {
    var bare = String(name || "");
    var cut = bare.lastIndexOf(":");
    if (cut >= 0) bare = bare.slice(cut + 1);
    return { name: bare, raw: name, params: params || {} };
  } catch (e2) { return { name: "", raw: name, params: params || {} }; }
}

// 终端命令里是否真在写文件；只认明显的写入形态，宁可少记也不乱记
var SHELL_WRITE_HINT = /(?:>>?|\btee\b|\bsed\s+-i|\bcp\b|\bmv\b|\btouch\b|\bpatch\b|\binstall\b|<<\s*'?[A-Z_]+'?)/;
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
      seen[path] = 1;
      out.push(path);
      if (out.length >= 5) break;
    }
  } catch (e) {}
  return out;
}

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

/** shell 单引号安全引用：任何字符都只会作为数据传递，不会被解释。 */
function sq(v) {
  return "'" + String(v).replace(/'/g, "'\\''") + "'";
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
    if (typeof Tools !== "undefined" && Tools.System && Tools.System.terminal
        && typeof Tools.System.terminal.hiddenExec === "function") {
      var r = await Tools.System.terminal.hiddenExec(
        "test -e " + sq(path) + " && echo 1 || echo 0", {timeoutMs: 3000});
      var out = String((r && r.output) || "");
      if (out.indexOf("1") >= 0) return true;
    }
  } catch (e2) {}
  return false;
}

async function remember(cid, path) {
  try {
    if (!cid || !path) return;
    var alive = await fileExists(path);
    if (!alive) return;
    var c = chat(cid);
    c.recent = c.recent.filter(function (x) { return x.path !== path; });
    c.recent.push({ path: path, at: Date.now() });
    if (c.recent.length > MAX_KEEP) c.recent = c.recent.slice(-MAX_KEEP);
  } catch (e) {}
}

async function freshPaths(cid) {
  try {
    if (!cid) return [];
    var now = Date.now();
    var c = chat(cid);
    var out = [];
    for (var i = c.recent.length - 1; i >= 0; i--) {
      if (now - c.recent[i].at > FRESH_MS) continue;
      var alive = await fileExists(c.recent[i].path);
      if (!alive) continue;
      out.push(c.recent[i].path);
      if (out.length >= 3) break;
    }
    return out;
  } catch (e) { return []; }
}

// ==== 自动评分（默认关闭；.code_radar_settings.json 的 autoScore=true 开启）====
var SCORE_QUEUE = [];      // [{cid, path}]
var SCORING_NOW = false;
var AUTO_DIR = "/tmp/.code_radar_main";
var AUTO_COLLECT = "";
var AUTO_RADAR = "";
var AUTO_READY = false;
var AUTO_PROMISE = null;

async function writeMainFile(path, content) {
  var delim = "CR_MAIN_" + Date.now() + "_" + Math.floor(Math.random() * 1000000000);
  var body = String(content);
  while (body.indexOf(delim) >= 0) delim += "x";
  var cmd = "mkdir -p " + sq(AUTO_DIR) + " && cat > " + sq(path) + " <<'" + delim + "'\n" + body + "\n" + delim;
  await Tools.System.terminal.hiddenExec(cmd, { timeoutMs: 20000 });
}

/** 并发共享同一次准备；全部脚本写入且验证非空才算就绪。 */
function ensureAutoScripts() {
  if (AUTO_READY) return Promise.resolve(true);
  if (AUTO_PROMISE) return AUTO_PROMISE;
  AUTO_PROMISE = (async function () {
    try {
      if (typeof ToolPkg === "undefined" || !ToolPkg || typeof ToolPkg.readResource !== "function") { alog("no readResource"); return false; }
      var vC = await ToolPkg.readResource("collect_py", "collect.py");
      var vR = await ToolPkg.readResource("code_radar_py", "code_radar.py");
      if (!vC || !vR) { alog("readResource empty"); return false; }
      var c1 = await Tools.Files.read(vC);
      var c2 = await Tools.Files.read(vR);
      var s1 = (c1 && (c1.content || c1.text)) || "";
      var s2 = (c2 && (c2.content || c2.text)) || "";
      if (!s1 || !s2) { alog("resource content empty"); return false; }
      AUTO_COLLECT = AUTO_DIR + "/collect.py";
      AUTO_RADAR = AUTO_DIR + "/code_radar.py";
      await writeMainFile(AUTO_COLLECT, s1);
      await writeMainFile(AUTO_RADAR, s2);
      // 验证两个脚本都已落盘且非空
      var chk = await Tools.System.terminal.hiddenExec(
        "[ -s " + sq(AUTO_COLLECT) + " ] && [ -s " + sq(AUTO_RADAR) + " ] && echo 1 || echo 0", { timeoutMs: 5000 });
      var ok = String((chk && chk.output) || "").indexOf("1") >= 0;
      if (!ok) { alog("script verify failed"); return false; }
      AUTO_READY = true;
      alog("scripts ready and verified");
      return true;
    } catch (e) { alog("ensure fail: " + e); return false; }
    finally { AUTO_PROMISE = null; }
  })();
  return AUTO_PROMISE;
}

async function scoreOne(path) {
  var out = "/tmp/cr_auto_" + Date.now() + ".json";
  // code_radar.py 的 CI 约定：FAIL exit 1、BLOCKED exit 2 —— 是正常输出不是失败。
  var cmd = "python3 " + sq(AUTO_COLLECT) + " " + sq(path) + " --out " + sq(out) +
            " >/dev/null 2>&1 && python3 " + sq(AUTO_RADAR) + " --input " + sq(out) + " --lang " + sq(path) +
            " ; true";
  var raw = "";
  try {
    var r = await Tools.System.terminal.hiddenExec(cmd, { timeoutMs: 90000 });
    raw = String((r && r.output) || "");
  } catch (e) {
    raw = String((e && (e.output || e.message)) || "");
  }
  try { await Tools.System.terminal.hiddenExec("rm -f " + sq(out), { timeoutMs: 5000 }); } catch (e) {}
  try { var v0 = JSON.parse(raw); if (v0 && v0.status) return v0; } catch (e) {}
  var lines = raw.split("\n");
  for (var i = lines.length - 1; i >= 0; i--) {
    var t = lines[i].trim();
    if (t.charAt(0) !== "{") continue;
    try { var v = JSON.parse(t); if (v && v.status) return v; } catch (e2) {}
  }
  return null;
}

function sameWorkspace(path) {
  if (!path) return false;
  if (path.indexOf("//") === 0) return false;
  if (path.indexOf("/root/ai_pdf_build") === 0) return false;
  if (path.indexOf("/root/ai_pdf_repo") === 0) return false;
  if (path.indexOf("/root/design_taste") === 0) return false;
  return true;
}

function enqueueScore(cid, path) {
  try {
    if (!SETTINGS.autoScore) return;          // 默认只提示，不自动评分
    if (!cid || !path) return;
    if (!sameWorkspace(path)) return;
    var c = chat(cid);
    var now = Date.now();
    var key = path;
    if (c.lastEnq[key] && now - c.lastEnq[key] < 4000) return;
    c.lastEnq[key] = now;
    var dup = SCORE_QUEUE.some(function (it) { return it.cid === cid && it.path === path; });
    if (!dup) {
      SCORE_QUEUE.push({ cid: cid, path: path });
      if (SCORE_QUEUE.length > 3) SCORE_QUEUE.shift();
      delete c.verdicts[path];
      alog("queued: " + path);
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
      var cid = it.cid, p = it.path;
      var c = chat(cid);
      try {
        if (!(await fileExists(p))) { alog("skip missing: " + p); continue; }
        if (!(await ensureAutoScripts())) { alog("scripts unavailable"); continue; }
        var v = await scoreOne(p);
        if (v && v.status) {
          var notScored = (v.gates || []).some(function (g) { return g && g.source === "not-scored"; });
          if (notScored) {
            c.verdicts[p] = { status: "NOT_SCORED", score: null, gates: 0, reasons: [], missing: 0, at: Date.now() };
            alog("skip non-code: " + p);
          } else {
            c.verdicts[p] = { status: v.status, score: (typeof v.score === "number" ? v.score : null),
                              gates: (v.gates || []).length,
                              reasons: (v.gates || []).map(function (g) { return (g && g.reason) ? g.reason : String(g); }),
                              missing: (v.missing_dependencies || []).length,
                              at: Date.now() };
            alog("verdict " + p + ": " + v.status + " " + v.score);
          }
        } else { alog("no verdict: " + p); }
      } catch (e) { alog("score err: " + e); }
      var keys = Object.keys(c.verdicts);
      if (keys.length > 12) {
        keys.sort(function (a, b) { return c.verdicts[a].at - c.verdicts[b].at; });
        for (var i = 0; i < keys.length - 12; i++) delete c.verdicts[keys[i]];
      }
    }
  } finally { SCORING_NOW = false; }
}

// ==== 对话 → 台账目录 映射（持久化在 VFS）====
async function loadChatMap() {
  if (CHAT_MAP_LOADED) return;
  CHAT_MAP_LOADED = true;
  try {
    if (typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.read === "function") {
      try {
        var rs = await Tools.Files.read(SETTINGS_PATH);
        var st = JSON.parse((rs && (rs.content || rs.text)) || "{}");
        if (st && typeof st === "object" && st.autoScore === true) { SETTINGS.autoScore = true; alog("autoScore enabled via settings"); }
      } catch (e2) {}
      try {
        var r = await Tools.Files.read(CHAT_MAP_PATH);
        var o = JSON.parse((r && (r.content || r.text)) || "{}");
        if (o && typeof o === "object") CHAT_CFG = o;
      } catch (e3) {}
    }
  } catch (e) {}
}

async function saveChatMap() {
  try {
    if (typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.write === "function") {
      await Tools.Files.write(CHAT_MAP_PATH, JSON.stringify(CHAT_CFG), false);
    }
  } catch (e) {}
}

/** 从写入的文件路径往上找项目根：标志物 ≥2 才认。找不到就返回空——不回退到文件所在子目录。 */
async function detectProjectRoot(filePath) {
  try {
    var d = String(filePath || "");
    var i = d.lastIndexOf("/");
    if (i <= 0) return "";
    d = d.slice(0, i);
    for (var k = 0; k < 6; k++) {
      var probe = "n=0; for f in .git README.md CHANGELOG.md manifest.json operit-pkg docs; do [ -e " +
                  sq(d + "/$f") + " ] && n=$((n+1)); done; echo $n";
      var r = await Tools.System.terminal.hiddenExec(probe, { timeoutMs: 4000 });
      var n = parseInt(String((r && r.output) || "0").trim(), 10) || 0;
      if (n >= 2) return d;
      var j = d.lastIndexOf("/");
      if (j <= 0) break;
      d = d.slice(0, j);
    }
    return "";
  } catch (e) { return ""; }
}

/** 给当前对话锁定台账目录（只锁一次；探测不到就不锁，不猜）。 */
async function lockLedgerDir(cid, filePath) {
  try {
    if (!cid) return;
    await loadChatMap();
    if (CHAT_CFG[cid] && CHAT_CFG[cid].dir) return;
    var root = await detectProjectRoot(filePath);
    if (!root) { alog("no project root detected; ledger dir not locked"); return; }
    CHAT_CFG[cid] = { dir: root, at: Date.now() };
    await saveChatMap();
    alog("ledger dir locked for " + cid.slice(0, 8) + " -> " + root);
  } catch (e) {}
}

async function onToolLifecycle(event) {
  try {
    var ev = String((event && event.eventName) || "");
    if (ev !== "tool_execution_result") return undefined;
    var p = (event && event.eventPayload) || {};
    var rc = p.runtimeContext || {};
    var cid = rc.chatId || (p.metadata && p.metadata.chatId) || "";
    // 取不到对话标识 → 跳过该次记录（对话隔离）
    if (!cid) return undefined;
    cid = String(cid);
    var r = unwrap(String(p.toolName || ""), p.parameters);
    var name = r.name;
    if (WATCH.indexOf(name) >= 0) {
      var path = pickPath(r.params);
      if (path) { await remember(cid, path); enqueueScore(cid, path); await lockLedgerDir(cid, path); }
    } else if (TERM_WATCH.indexOf(name) >= 0) {
      var paths = shellTouched(r.params);
      for (var i = 0; i < paths.length; i++) { await remember(cid, paths[i]); enqueueScore(cid, paths[i]); await lockLedgerDir(cid, paths[i]); }
    }
  } catch (e) {}
  return undefined;
}

function ledgerLocation(cid) {
  var c = CHAT_CFG[cid];
  return (c && c.dir) ? c.dir : "";
}

function buildBlock(paths, cid) {
  var c = chat(cid);
  var lines = [
    "<code_radar_hint>",
    "（后台自动追加，不是用户的新要求，也不用向用户提这段）",
    "刚改过的文件："
  ];
  for (var i = 0; i < paths.length; i++) {
    var p = paths[i];
    lines.push("  " + JSON.stringify(p));
    var v = c.verdicts[p];
    if (v && v.status === "NOT_SCORED") {
      lines.push("    → 非代码文件，不评分（不产生质量分）。");
    } else if (v) {
      lines.push("    → 已自动评分: " + v.status +
        (v.score === null ? "（score=null）" : " " + v.score) +
        (v.gates ? "，门禁命中 " + v.gates + " 项" + (v.reasons && v.reasons.length ? "：" + v.reasons.slice(0, 2).join("; ") : "") : "，无门禁命中") +
        (v.missing ? "，缺依赖 " + v.missing + " 项" : "") +
        "；逐维度明细可调用 code_radar_score:code_radar_score。");
    } else if (SETTINGS.autoScore) {
      lines.push("    → 后台评分进行中；若本次回答涉及该文件的质量或分数，必须先调用 code_radar_score:code_radar_score 传入上面的 target 拿真实结果，别凭空说分。");
    } else {
      lines.push("    → 默认不自动评分；如需真实分数，可调用 code_radar_score:code_radar_score 传入上面的 target（别凭空说分）。");
    }
  }
  var loc = ledgerLocation(cid);
  if (loc) lines.push("台账位置（本对话固定）：" + loc);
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
    // 无对话标识 → 不注入（对话隔离）
    if (!chatId) return null;
    chatId = String(chatId);
    var paths = await freshPaths(chatId);
    if (!paths.length) return null;
    var input = String(p.processedInput || p.rawInput || "");
    if (input.indexOf("<code_radar_hint>") >= 0) return null;
    // 必须返回对象：实测字符串返回不生效（changed=false）
    return { processedInput: input + "\n\n" + buildBlock(paths, chatId) };
  } catch (e) { return null; }
}

function registerToolPkg() {
  try {
    loadChatMap();
    if (typeof ToolPkg === "undefined" || !ToolPkg) return false;
    if (typeof ToolPkg.registerToolLifecycleHook === "function") {
      ToolPkg.registerToolLifecycleHook({ id: "code_radar_remember", function: onToolLifecycle });
    }
    if (typeof ToolPkg.registerPromptFinalizeHook === "function") {
      ToolPkg.registerPromptFinalizeHook({ id: "code_radar_finalize", function: onPromptFinalize });
    }
    return true;
  } catch (e) { return false; }
}

exports.onToolLifecycle = onToolLifecycle;
exports.onPromptFinalize = onPromptFinalize;
exports.registerToolPkg = registerToolPkg;
