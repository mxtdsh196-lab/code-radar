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
        "zh": "给项目过程打分：返回 status、score、fidelity/efficiency/recovery 三维与 gates。可选 writeState 重写 STATE.md（需显式 project）。",
        "en": "Score project process: status, score, fidelity/efficiency/recovery and gates."
      },
      "parameters": [
        { "name": "project", "description": { "zh": "项目目录路径", "en": "Project directory" }, "type": "string", "required": true },
        { "name": "log", "description": { "zh": "可选：toolpkg.log 路径", "en": "Optional toolpkg.log path" }, "type": "string", "required": false },
        { "name": "writeState", "description": { "zh": "可选：重写 STATE.md", "en": "Optional: rewrite STATE.md" }, "type": "boolean", "required": false },
        { "name": "dir", "description": { "zh": "可选：台账目录，AI 可指定；不传自动推项目根", "en": "Optional ledger dir" }, "type": "string", "required": false }
      ]
    }
  ]
}
*/
"use strict";

var __RADAR_CFG_MOD__ = (function(){
var __exports__ = {};
// 配置读写：UI 与 hook 共用，走 VFS Tools.Files（不用 shell）。
// 存储位置：ToolPkg.getConfigDir()/config.json
"use strict";

var DEFAULTS = {
  autoScore: false,          // 写文件后后台自动评分（默认只提示不跑分）
  processWatch: true,        // 锁定台账目录
  nonCodeHint: false,        // 非代码文件是否写进提示（默认不提示）
  scoreMax: 3,               // 每轮最多提示几个文件
  showGatesReason: true      // hint 中显示门禁原因
};

var cache = null;
var cacheAt = 0;
var TTL = 3000;

function configDir() {
  try {
    if (typeof ToolPkg !== "undefined" && ToolPkg && typeof ToolPkg.getConfigDir === "function") {
      var d = ToolPkg.getConfigDir();
      if (typeof d === "string" && d.length > 0) return d.replace(/\/+$/, "");
    }
  } catch (e) {}
  return "";
}

function configPath() {
  var d = configDir();
  return d ? d + "/config.json" : "";
}

function normalize(o) {
  var out = {};
  for (var k in DEFAULTS) out[k] = DEFAULTS[k];
  if (o && typeof o === "object") {
    for (var k2 in DEFAULTS) {
      if (Object.prototype.hasOwnProperty.call(o, k2)) out[k2] = o[k2];
    }
  }
  out.autoScore = out.autoScore === true;
  out.processWatch = out.processWatch !== false;
  out.nonCodeHint = out.nonCodeHint === true;
  out.showGatesReason = out.showGatesReason !== false;
  var n = parseInt(out.scoreMax, 10);
  out.scoreMax = (n >= 1 && n <= 5) ? n : 3;
  return out;
}

async function load(force) {
  var now = Date.now();
  if (!force && cache && now - cacheAt < TTL) return cache;
  var data = {};
  var p = configPath();
  if (p && typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.read === "function") {
    try {
      var r = await Tools.Files.read(p);
      var txt = (r && (r.content || r.text)) || "";
      if (txt) data = JSON.parse(txt) || {};
    } catch (e) {}
  }
  cache = normalize(data);
  cacheAt = now;
  return cache;
}

async function save(patch) {
  var p = configPath();
  if (!p) throw new Error("拿不到配置目录 ToolPkg.getConfigDir()");
  var cur = await load(true);
  var next = normalize(Object.assign({}, cur, patch || {}));
  if (typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.mkdir === "function") {
    try { await Tools.Files.mkdir(configDir(), true); } catch (e) {}
  }
  await Tools.Files.write(p, JSON.stringify(next, null, 2), false);
  // 读回校验
  var r = await Tools.Files.read(p);
  var back = JSON.parse((r && (r.content || r.text)) || "{}");
  var bn = normalize(back);
  for (var k in next) { if (bn[k] !== next[k]) throw new Error("配置写入校验失败: " + k); }
  cache = next; cacheAt = Date.now();
  return next;
}

__exports__ = { DEFAULTS: DEFAULTS, load: load, save: save, configPath: configPath, normalize: normalize };

return __exports__;
})();
function __RADAR_CFG_LOAD__(force) { return __RADAR_CFG_MOD__.load(force); }

// ==== radar core（单一真源；dist 产物由 tools/build_pack.py 生成）====
// SafeExec / Scope / ProjectLocator / 资源落地 / verdict 解析

function crLog(m) { try { if (typeof console !== "undefined" && console.info) console.info("[cr] " + m); } catch (e) {} }

function radarSq(v) {
  return "'" + String(v).replace(/'/g, "'\\''") + "'";
}
var radarSqAlias = radarSq;   // 兼容旧名 q

function radarSh(cmd, timeoutMs) {
  return Tools.System.terminal.hiddenExec(cmd, { timeoutMs: timeoutMs || 60000 });
}

/**
 * SafeExec：唯一的 shell 执行入口。
 * argv 逐个经 sq() 引用后拼 接；allowExitCodes 之外的退出码视为失败。
 * 失败时 stdout 不进入 prompt；调用方只拿到结构化结果。
 */
async function SafeExec(opt) {
  var argv = opt.argv || [];
  var cmd = argv.map(radarSq).join(" ");
  var allow = opt.allowExitCodes || [0];
  var allowStr = allow.join(",");
  var full = cmd + "; ec=$?; echo CR_EC:$ec";
  var r = await radarSh(full, opt.timeoutMs || 60000);
  var out = String((r && r.output) || "");
  var ec = 0;
  var m = /CR_EC:(\d+)/.exec(out);
  if (m) {
    ec = parseInt(m[1], 10) || 0;
    out = out.replace(/CR_EC:\d+\s*/g, "").trim();
  }
  return {
    ok: allow.indexOf(ec) >= 0,
    exitCode: ec,
    stdout: out,
    stderr: String((r && (r.error || r.stderr)) || "")
  };
}

/** 带验证的文件写入（proot 侧）：exitCode + [ -s file ] 双重确认。 */
var radarB64 = (function () {
  var T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  return function (str) {
    var utf8 = unescape(encodeURIComponent(String(str)));
    var out = "";
    for (var i = 0; i < utf8.length; i += 3) {
      var b1 = utf8.charCodeAt(i) & 0xff;
      var b2 = i + 1 < utf8.length ? utf8.charCodeAt(i + 1) & 0xff : 0;
      var b3 = i + 2 < utf8.length ? utf8.charCodeAt(i + 2) & 0xff : 0;
      out += T.charAt(b1 >> 2) + T.charAt(((b1 & 3) << 4) | (b2 >> 4));
      out += (i + 1 < utf8.length) ? T.charAt(((b2 & 15) << 2) | (b3 >> 6)) : "=";
      out += (i + 2 < utf8.length) ? T.charAt(b3 & 63) : "=";
    }
    return out;
  };
})();

async function radarWriteFile(path, content, dir) {
  // base64 落地：绕开 heredoc 的转义/分隔符冲突
  var body = String(content);
  // 宿主 JS 引擎没有 btoa：手写 base64（UTF-8 安全）
  var b64 = radarB64(body);
  var head = dir ? ("mkdir -p " + radarSq(dir) + " && ") : "";
  var r = await radarSh(head + "printf %s " + radarSq(b64) + " | base64 -d > " + radarSq(path), 30000);
  if (r && r.exitCode && r.exitCode !== 0) throw new Error("write failed: " + r.exitCode + " " + String(r.output || "").slice(0, 120));
  var chk = await radarSh("[ -s " + radarSq(path) + " ] && echo 1 || echo 0", 5000);
  if (String((chk && chk.output) || "").indexOf("1") < 0) throw new Error("write verify failed: " + path);
  return true;
}


/** 简单字符串 hash（djb2）：用于 chatId/scope 落盘脱敏。 */
function radarHash(str) {
  var h = 5381;
  var s = String(str || "");
  for (var i = 0; i < s.length; i++) { h = ((h << 5) + h + s.charCodeAt(i)) | 0; }
  return (h >>> 0).toString(36);
}

// ==== 状态层：scope = packageId + chatId + projectRoot ====
var R_STATE_DIR = null;       // ToolPkg.getLocalDataDir()/state
var R_STATE_LOADED = false;
var R_SCOPES = {};            // scopeKey -> {recent:[], verdicts:{}, lastEnq:{}, dir:...}
var R_SETTINGS = { autoScore: false };
var R_LAST = null;
var R_MAX_SCOPES = 64;

function radarStateDir() {
  if (R_STATE_DIR) return R_STATE_DIR;
  try {
    if (typeof ToolPkg !== "undefined" && ToolPkg && typeof ToolPkg.getLocalDataDir === "function") {
      R_STATE_DIR = String(ToolPkg.getLocalDataDir()).replace(/\/+$/, "") + "/state";
    }
  } catch (e) {}
  if (!R_STATE_DIR) R_STATE_DIR = "/tmp/.code_radar_state";  // 兜底：包数据目录不可用时
  return R_STATE_DIR;
}

async function radarLoadState() {
  var firstTime = !R_STATE_LOADED;
  R_STATE_LOADED = true;
  try {
    if (typeof __RADAR_CFG_LOAD__ === "function") {
      var cfg = await __RADAR_CFG_LOAD__(false);
      R_SETTINGS.autoScore = cfg.autoScore === true;
      R_SETTINGS.processWatch = cfg.processWatch !== false;
      R_SETTINGS.nonCodeHint = cfg.nonCodeHint === true;
      R_SETTINGS.scoreMax = cfg.scoreMax || 3;
      R_SETTINGS.showGatesReason = cfg.showGatesReason !== false;
    }
  } catch (e0) {}
  if (!firstTime) return;
  try {
    var cr = await Tools.Files.read(radarStateDir() + "/chats.json");
    var o = JSON.parse((cr && (cr.content || cr.text)) || "{}");
    if (o && typeof o === "object") {
      for (var k in o) { if (o[k] && o[k].dir) R_SCOPES[k] = { dir: o[k].dir, at: o[k].at || 0 }; }
    }
  } catch (e2) {}
}

async function radarWriteStateJson(name, data) {
  var d = radarStateDir();
  try { var cd = String(ToolPkg.getConfigDir()); d = cd; } catch (e0) { try { await Tools.Files.mkdir(d, true); } catch (e) {} }
  var p = d + "/" + name;
  await Tools.Files.write(p, JSON.stringify(data), false);
  var back = await Tools.Files.read(p);
  return !!(back && back.content);
}

function radarRecordVerdict(rec) {
  R_LAST = rec;
  return rec;
}
function radarGetLast() { return R_LAST; }

async function radarSaveState() {
  try {
    var d = radarStateDir();
    // 持久化：目录锁定 + 设置；recent/verdicts 是内存态不落盘
    var persist = {};
    var keys = Object.keys(R_SCOPES);
    if (keys.length > R_MAX_SCOPES) {
      keys.sort(function (a, b) { return (R_SCOPES[a].at || 0) - (R_SCOPES[b].at || 0); });
      for (var i = 0; i < keys.length - R_MAX_SCOPES; i++) delete R_SCOPES[keys[i]];
    }
    for (var j = 0; j < keys.length; j++) {
      if (R_SCOPES[keys[j]].dir) persist[keys[j]] = { dir: R_SCOPES[keys[j]].dir, at: R_SCOPES[keys[j]].at || 0 };
    }
    await radarWriteStateJson("chats.json", persist);
  } catch (e) {}
}

function radarScopesOfChat(cid) {
  var prefix = radarHash(cid) + ":";
  var out = [];
  for (var k in R_SCOPES) { if (k.indexOf(prefix) === 0) out.push(R_SCOPES[k]); }
  return out;
}

function radarScope(cid, projectRoot) {
  var key = radarHash(cid) + ":" + radarHash(projectRoot || "");
  if (!R_SCOPES[key]) R_SCOPES[key] = { recent: [], verdicts: {}, lastEnq: {}, dir: projectRoot || "", at: Date.now() };
  R_SCOPES[key].at = Date.now();
  return R_SCOPES[key];
}

// ==== ProjectLocator：显式目录 > 已锁目录 > 标志物探测（≥2），失败不猜 ====
var R_ROOT_MARKS = [".git", "README.md", "CHANGELOG.md", "manifest.json", "package.json", "pyproject.toml", "Cargo.toml", "operit-pkg", "docs"];

async function radarDetectRoot(filePath) {
  try {
    var p = String(filePath || "");
    var i = p.lastIndexOf("/");
    if (i <= 0) return null;
    var d = p.slice(0, i);
    var marks = [".git", "README.md", "CHANGELOG.md", "manifest.json", "package.json", "pyproject.toml", "Cargo.toml", "operit-pkg", "docs"];
    for (var k = 0; k < 5; k++) {
      var n = 0;
      for (var m = 0; m < marks.length; m++) {
        var r = await SafeExec({ argv: ["test", "-e", d + "/" + marks[m]], timeoutMs: 3000, allowExitCodes: [0, 1] });
        if (r.ok) n++;
      }
      if (n >= 2) return d;
      var j = d.lastIndexOf("/");
      if (j <= 0) break;
      d = d.slice(0, j);
    }
    return null;
  } catch (e) { return null; }
}


// ==== verdict 解析（容忍 exit 1/2 的 CI 约定）====
async function radarLocateProject(cid, explicitDir, hintFile) {
  await radarLoadState();
  var chatKey = radarHash(cid);
  if (explicitDir) return { root: String(explicitDir).replace(/\/+$/, ""), confidence: "explicit" };
  for (var k in R_SCOPES) {
    if (k.indexOf(chatKey + ":") === 0 && R_SCOPES[k].dir) {
      return { root: R_SCOPES[k].dir, confidence: "locked" };
    }
  }
  if (hintFile) {
    var root = await radarDetectRoot(hintFile);
    if (root) return { root: root, confidence: "detected" };
  }
  return null;
}

function radarParseVerdict(raw) {
  function t(s) { try { var r = JSON.parse(s); if (r && r.status) return r; } catch (e) {} return null; }
  var hit = t(String(raw || ""));
  if (hit) return hit;
  var lines = String(raw || "").split("\\n");
  for (var i = lines.length - 1; i >= 0; i--) {
    var s2 = lines[i].trim();
    if (s2.charAt(0) !== "{") continue;
    hit = t(s2);
    if (hit) return hit;
  }
  return null;
}


var RADAR_DIR = "/tmp/.code_radar_pkg";
var PROCESS_PY = "";
var LOAD_PROMISE = null;

function sh(cmd, t) { return Tools.System.terminal.hiddenExec(cmd, { timeoutMs: t || 60000 }); }
function wrap(p) {
  return Promise.resolve(p).then(function (r) { complete(r); })
    .catch(function (e) { complete({ success: false, message: String((e && e.message) || e) }); });
}

async function ensureScript() {
  if (PROCESS_PY) {
    var chk = await SafeExec({ argv: ["test", "-s", PROCESS_PY], timeoutMs: 5000, allowExitCodes: [0, 1] });
    if (chk.ok) return true;
    PROCESS_PY = "";   // 文件丢了：重新解出
  }
  if (LOAD_PROMISE) return LOAD_PROMISE;
  LOAD_PROMISE = (async function () {
    try {
      if (typeof ToolPkg === "undefined" || !ToolPkg || typeof ToolPkg.readResource !== "function") { crLog("no readResource"); return false; }
      if (typeof Tools === "undefined" || !Tools.Files || typeof Tools.Files.read !== "function") { crLog("no Tools.Files.read"); return false; }
      var v = await ToolPkg.readResource("process_py", "process_radar.py");
      if (!v) { crLog("readResource empty"); return false; }
      var c = await Tools.Files.read(v);
      var src = (c && (c.content || c.text)) || "";
      if (!src) { crLog("content empty"); return false; }
      PROCESS_PY = RADAR_DIR + "/process_radar.py";
      await radarWriteFile(PROCESS_PY, src, RADAR_DIR);
      crLog("ready bytes=" + src.length);
      return true;
    } catch (e) { crLog("ensure err: " + e); PROCESS_PY = ""; return false; }
    finally { LOAD_PROMISE = null; }
  })();
  return LOAD_PROMISE;
}

async function run(args) {
  var proj = String((args && args.project) || (args && args.dir) || "").trim();
  if (!proj) return { success: false, message: "project 为空" };
  if (!await ensureScript()) return { success: false, message: "脚本资源没有加载成功" };
  var argv = ["python3", PROCESS_PY, "--project", proj];
  if (args.writeState) argv.push("--write-state");
  if (args.log) argv.push("--log", String(args.log));
  if (args.project || args.dir) argv.push("--no-discover");
  var r = await SafeExec({ argv: argv, timeoutMs: 60000, allowExitCodes: [0, 1, 2] });
  var raw = String(r.stdout || "");
  if (args.writeState) {
    var stateFile = proj.replace(/\/+$/, "") + "/STATE.md";
    var chk = await SafeExec({ argv: ["test", "-s", stateFile], timeoutMs: 5000, allowExitCodes: [0, 1] });
    if (!chk.ok || !r.ok) return { success: false, message: "STATE.md 写入未确认（project=" + proj + "）", output: raw.slice(0, 600) };
    return { success: true, wrote: true, project: proj, verified: true, output: raw.slice(0, 1500) };
  }
  var v = radarParseVerdict(raw);
  if (!v || !v.dimensions) return { success: false, message: "no verdict (exit=" + r.exitCode + ")", output: raw.slice(0, 600) };
  return { success: true, project: proj, status: v.status, score: v.score, gates: v.gates || [], dimensions: v.dimensions || {}, scoring: v.scoring || {} };
}

function process_radar_score(args) { return wrap(run(args)); }
exports.process_radar_score = process_radar_score;
