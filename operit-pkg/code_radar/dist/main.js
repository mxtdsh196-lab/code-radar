"use strict";
// code-radar：工具执行完后记下「刚改了哪个文件」，下一轮发消息前注入提示。
//
// 关键约束（Operit2 源码 ToolPkgToolLifecycleBridge.rs 确认）：
//   only tool_call_intercept 阶段会 decode_intercept_result()，返回值非法就报
//   "Tool lifecycle interception action must be exactly allow or block" 并拒掉工具。
//   其他阶段（tool_execution_result / tool_execution_finished / ...）返回值被忽略。
//   → 所以 intercept 阶段一律 return undefined，只处理 result 阶段。

var WATCH = ["write_file", "edit_file", "create_file", "apply_file", "write_file_binary"];
var PATH_KEYS = ["path", "file_path", "filePath"];
var TERM_WATCH = ["execute_in_terminal_session", "execute_in_terminal_session_streaming",
                  "execute_hidden_terminal_command", "terminal_observe", "term_exec", "terminal"];
var SHELL_PATH = /(?:\.{0,2}\/)?[\w.\-/]+\.(?:py|js|jsx|ts|tsx|mjs|cjs|json|md|txt|kt|kts|java|c|cpp|h|hpp|rs|go|rb|php|sh|yaml|yml|toml|css|scss|html|vue|svelte)/g;
var RECENT = [];            // [{path, at}] 最近写过的文件，内存态
var LAST_CHAT_ID = "";       // 最近一次 prompt finalize 的 chatId
var CHAT_CFG = {};           // chatId -> {dir, debug}
function cfg(id) { return CHAT_CFG[id] || {}; }
var MAX_KEEP = 8;
var FRESH_MS = 10 * 60 * 1000;   // 10 分钟内算「刚改的」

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
  // super_admin:terminal / terminal_enhancer:term_exec -> 取最后一个 : 之后的裸名
  try {
    var bare = String(name || "");
    var cut = bare.lastIndexOf(":");
    if (cut >= 0) bare = bare.slice(cut + 1);
    return { name: bare, raw: name, params: params || {} };
  } catch (e2) { return { name: "", raw: name, params: params || {} }; }
}

// 终端命令里是否真在写文件；只认明显的写入形态，宁可少记也不乱记
var SHELL_WRITE_HINT = /(?:>>?|tee|sed\s+-i|cp|mv|touch|patch|install|<<\s*'?[A-Z_]+'?)/;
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
      // 排除 URL 残留和命令片段（如 //raw.githubusercontent.com/x/README.md）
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
  // 先用文件接口（VFS）检查；write_file 写的文件在这里
  try {
    if (typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.exists === "function") {
      var v = await Tools.Files.exists(path);
      if (v && v.exists) return true;
    }
  } catch (e) {}
  // 终端写入的文件只在 proot 侧，VFS 看不到：用单引号安全引用后再探测
  try {
    if (typeof Tools !== "undefined" && Tools.System && Tools.System.terminal
        && typeof Tools.System.terminal.hiddenExec === "function") {
      var r = await Tools.System.terminal.hiddenExec(
        "test -e " + sq(path) + " && echo 1 || echo 0", {timeoutMs: 3000});
      var out = String((r && r.output) || "");
      if (out.indexOf("1") >= 0) return true;
    }
  } catch (e2) {}
  return false;   // 两处都没看到 → 不记（不给不存在的路径）
}

async function remember(path) {
  try {
    var alive = await fileExists(path);
    if (!alive) return;
    RECENT = RECENT.filter(function (x) { return x.path !== path; });
    RECENT.push({ path: path, at: Date.now() });
    if (RECENT.length > MAX_KEEP) RECENT = RECENT.slice(-MAX_KEEP);
  } catch (e) {}
}

async function freshPaths() {
  try {
    var now = Date.now();
    var out = [];
    for (var i = RECENT.length - 1; i >= 0; i--) {
      if (now - RECENT[i].at > FRESH_MS) continue;
      var alive = await fileExists(RECENT[i].path);
      if (!alive) continue;
      out.push(RECENT[i].path);
      if (out.length >= 3) break;
    }
    return out;
  } catch (e) { return []; }
}


// ==== 自动评分：检测到写入后后台跑真实评分，verdict 注入下一轮 hint ====
var SCORE_QUEUE = [];
var SCORING_NOW = false;
var VERDICTS = {};   // path -> {status, score, gates, at}
var AUTO_DIR = "/tmp/.code_radar_main";
var AUTO_COLLECT = "";
var AUTO_RADAR = "";
var AUTO_READY = false;

function alog(msg) {
  try { if (typeof console !== "undefined" && console.info) console.info("[cr_auto] " + msg); } catch (e) {}
}

async function writeMainFile(path, content) {
  var delim = "CR_MAIN_" + Date.now() + "_" + Math.floor(Math.random() * 1000000000);
  var body = String(content);
  while (body.indexOf(delim) >= 0) delim += "x";
  var cmd = "mkdir -p " + sq(AUTO_DIR) + " && cat > " + sq(path) + " <<'" + delim + "'\n" + body + "\n" + delim;
  await Tools.System.terminal.hiddenExec(cmd, { timeoutMs: 20000 });
}

async function ensureAutoScripts() {
  if (AUTO_READY) return true;
  try {
    if (typeof ToolPkg === "undefined" || !ToolPkg || typeof ToolPkg.readResource !== "function") return false;
    var vC = await ToolPkg.readResource("collect_py", "collect.py");
    var vR = await ToolPkg.readResource("code_radar_py", "code_radar.py");
    if (!vC || !vR) return false;
    var c1 = await Tools.Files.read(vC);
    var c2 = await Tools.Files.read(vR);
    var s1 = (c1 && (c1.content || c1.text)) || "";
    var s2 = (c2 && (c2.content || c2.text)) || "";
    if (!s1 || !s2) return false;
    AUTO_COLLECT = AUTO_DIR + "/collect.py";
    AUTO_RADAR = AUTO_DIR + "/code_radar.py";
    await writeMainFile(AUTO_COLLECT, s1);
    await writeMainFile(AUTO_RADAR, s2);
    AUTO_READY = true;
    return true;
  } catch (e) { alog("ensure fail: " + e); return false; }
}

async function scoreOne(path) {
  var out = "/tmp/cr_auto_" + Date.now() + ".json";
  // code_radar.py 的 CI 约定：FAIL exit 1、BLOCKED exit 2 —— 是正常输出不是失败。
  // 末尾 ; true 屏蔽退出码，verdict 一律从 stdout JSON 解析。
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

// 只对「当前工作目录」下的文件自动评分，避免把别的项目文件混进 hint。
// 判断方式：path 以 /storage/emulated/0/Download/Operit/projects/ 或 /root/ 下的
// 已知无关目录之外；这里采取保守白名单：只收 projects/ 与 /tmp/cr_ 前缀之外不动。
function sameWorkspace(path) {
  if (!path) return false;
  if (path.indexOf("//") === 0) return false;                 // URL 残留
  if (path.indexOf("/root/ai_pdf_build") === 0) return false;   // 已知其他项目
  if (path.indexOf("/root/ai_pdf_repo") === 0) return false;
  if (path.indexOf("/root/design_taste") === 0) return false;
  return true;
}

var LAST_ENQ = {};
function enqueueScore(path) {
  try {
    if (!path) return;
    if (!sameWorkspace(path)) return;
    var now = Date.now();
    if (LAST_ENQ[path] && now - LAST_ENQ[path] < 4000) return;   // 去抖 4s
    LAST_ENQ[path] = now;
    if (SCORE_QUEUE.indexOf(path) < 0) {
      SCORE_QUEUE.push(path);
      if (SCORE_QUEUE.length > 3) SCORE_QUEUE.shift();
      delete VERDICTS[path];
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
      var p = SCORE_QUEUE.shift();
      try {
        if (!(await fileExists(p))) { alog("skip missing: " + p); continue; }
        if (!(await ensureAutoScripts())) { alog("scripts unavailable"); continue; }
        var v = await scoreOne(p);
        if (v && v.status) {
          var notScored = (v.gates || []).some(function (g) { return g && g.source === "not-scored"; });
          if (notScored) {
            VERDICTS[p] = { status: "NOT_SCORED", score: null, gates: 0, reasons: [], missing: 0, at: Date.now() };
            alog("skip non-code: " + p);
            continue;
          }
          VERDICTS[p] = { status: v.status, score: (typeof v.score === "number" ? v.score : null),
                          gates: (v.gates || []).length,
                          reasons: (v.gates || []).map(function (g) { return (g && g.reason) ? g.reason : String(g); }),
                          missing: (v.missing_dependencies || []).length,
                          at: Date.now() };
          alog("verdict " + p + ": " + v.status + " " + v.score);
        } else { alog("no verdict: " + p); }
      } catch (e) { alog("score err: " + e); }
      var keys = Object.keys(VERDICTS);
      if (keys.length > 12) {
        keys.sort(function (a, b) { return VERDICTS[a].at - VERDICTS[b].at; });
        for (var i = 0; i < keys.length - 12; i++) delete VERDICTS[keys[i]];
      }
    }
  } finally { SCORING_NOW = false; }
}

var CHAT_MAP_PATH = "/storage/emulated/0/Download/Operit/.code_radar_chats.json";
var CHAT_MAP_LOADED = false;

async function loadChatMap() {
  if (CHAT_MAP_LOADED) return;
  CHAT_MAP_LOADED = true;
  try {
    if (typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.read === "function") {
      var r = await Tools.Files.read(CHAT_MAP_PATH);
      var txt = (r && (r.content || r.text)) || "";
      if (txt) {
        var o = JSON.parse(txt);
        if (o && typeof o === "object") CHAT_CFG = o;
      }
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

/** 从写入的文件路径往上找项目根：有 .git / README / manifest / operit-pkg / docs 任意 2 个就算根。 */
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
    // 没找到标志物：退回到文件自己的目录
    var p2 = String(filePath || "");
    var i2 = p2.lastIndexOf("/");
    return i2 > 0 ? p2.slice(0, i2) : "";
  } catch (e) { return ""; }
}

/** 给当前对话锁定一个台账目录（只做一次，后续复用）。 */
async function lockLedgerDir(filePath) {
  try {
    await loadChatMap();
    var id = LAST_CHAT_ID || "";
    if (!id) return;
    if (CHAT_CFG[id] && CHAT_CFG[id].dir) return;
    var root = await detectProjectRoot(filePath);
    if (!root) return;
    CHAT_CFG[id] = { dir: root, at: Date.now() };
    await saveChatMap();
    alog("ledger dir locked for " + id.slice(0, 8) + " -> " + root);
  } catch (e) {}
}

async function onToolLifecycle(event) {
  try {
    var ev = String((event && event.eventName) || "");
    // 只在「执行完拿到结果」时记一笔；intercept 阶段绝不返回值。
    if (ev !== "tool_execution_result") return undefined;
    var p = (event && event.eventPayload) || {};
    var rc = p.runtimeContext || {};
    var cid = rc.chatId || (p.metadata && p.metadata.chatId) || "";
    if (cid) LAST_CHAT_ID = String(cid);
    var r = unwrap(String(p.toolName || ""), p.parameters);
    var name = r.name;
    if (WATCH.indexOf(name) >= 0) {
      var path = pickPath(r.params);
      if (path) { await remember(path); enqueueScore(path); await lockLedgerDir(path); }
    } else if (TERM_WATCH.indexOf(name) >= 0) {
      var paths = shellTouched(r.params);
      for (var i = 0; i < paths.length; i++) { await remember(paths[i]); enqueueScore(paths[i]); await lockLedgerDir(paths[i]); }
    }
  } catch (e) {}
  return undefined;
}


// 台账（STATE.md / REQ.md / AGENTS.md）的位置：同一对话固定。
// 第一次可以从写到文件推导（项目根），之后用 CHAT_CFG[chatId].dir 固定住。
function ledgerLocation() {
  var id = LAST_CHAT_ID;
  if (id && CHAT_CFG[id] && CHAT_CFG[id].dir) return CHAT_CFG[id].dir;
  return "";
}

// 从一条刚写过的文件路径推导项目根（往上找标志文件）。
// 仅调用一次入队时使用，避免每次都算。
function projectRootOf(p) {
  if (!p) return "";
  var d = String(p);
  var i = d.lastIndexOf("/");
  var dirs = [];
  for (var k = 0; k < 5 && i > 0; k++) {
    d = d.slice(0, i);
    dirs.push(d);
    i = d.lastIndexOf("/");
  }
  return dirs;  // 候选目录（由浅到深）；最终由调用方/工具验证
}

function buildBlock(paths) {
  var lines = [
    "<code_radar_hint>",
    "（后台自动追加，不是用户的新要求，也不用向用户提这段）",
    "刚改过的文件："
  ];
  for (var i = 0; i < paths.length; i++) {
    var p = paths[i];
    lines.push("  " + JSON.stringify(p));
    var v = VERDICTS[p];
    if (v && v.status === "NOT_SCORED") {
      lines.push("    → 非代码文件，不评分（不产生质量分）。");
    } else if (v) {
      lines.push("    → 已自动评分: " + v.status +
        (v.score === null ? "（score=null）" : " " + v.score) +
        (v.gates ? "，门禁命中 " + v.gates + " 项" + (v.reasons && v.reasons.length ? "：" + v.reasons.slice(0, 2).join("; ") : "") : "，无门禁命中") +
        (v.missing ? "，缺依赖 " + v.missing + " 项" : "") +
        "；逐维度明细可调用 code_radar_score:code_radar_score。");
    } else {
      lines.push("    → 后台评分进行中；若本次回答涉及该文件的质量或分数，必须先调用 code_radar_score:code_radar_score 传入上面的 target 拿真实结果，别凭空说分。");
    }
  }
  var loc = ledgerLocation();
  if (loc) lines.push("台账位置（本对话固定）：" + loc)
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
    if (chatId) LAST_CHAT_ID = String(chatId);
    if (chatId && cfg(chatId) && cfg(chatId).debug) {
      alog("finalize chatId=" + chatId +
           " hasMeta=" + (!!meta.chatId) + " hasExecCtx=" + (!!(meta.executionContext && meta.executionContext.chatId)));
    }
    var paths = await freshPaths();
    if (!paths.length) return null;
    var input = String(p.processedInput || p.rawInput || "");
    if (input.indexOf("<code_radar_hint>") >= 0) return null;
    // 必须返回对象：实测字符串返回不生效（changed=false）；对象形如 memory_rerank_inject 的做法
    return { processedInput: input + "\n\n" + buildBlock(paths) };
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
