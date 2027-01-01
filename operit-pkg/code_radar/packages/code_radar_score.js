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
var COLLECT_PY = "", RADAR_PY = "", RADAR = "";
var LOAD_PROMISE = null;

function sh(cmd, timeoutMs) {
  return Tools.System.terminal.hiddenExec(cmd, { timeoutMs: timeoutMs || 60000 });
}

async function writeProotFile(path, content) {
  return radarWriteFile(path, content, RADAR_DIR);
}

async function ensureScripts() {
  if (RADAR_PY && COLLECT_PY) {
    var chk = await SafeExec({ argv: ["test", "-s", RADAR_PY], timeoutMs: 5000, allowExitCodes: [0, 1] });
    var chk2 = await SafeExec({ argv: ["test", "-s", COLLECT_PY], timeoutMs: 5000, allowExitCodes: [0, 1] });
    if (chk.ok && chk2.ok) return true;
    RADAR = ""; COLLECT_PY = ""; RADAR_PY = "";   // 文件丢了：重新解出
  }
  if (LOAD_PROMISE) return LOAD_PROMISE;
  LOAD_PROMISE = (async function () {
    try {
      if (typeof ToolPkg === "undefined" || !ToolPkg || typeof ToolPkg.readResource !== "function") return false;
      if (typeof Tools === "undefined" || !Tools.Files || typeof Tools.Files.read !== "function") return false;
      var vC = await ToolPkg.readResource("collect_py", "collect.py");
      var vR = await ToolPkg.readResource("code_radar_py", "code_radar.py");
      if (!vC || !vR) return false;
      var cr = await Tools.Files.read(vC), rr = await Tools.Files.read(vR);
      var s1 = (cr && (cr.content || cr.text)) || "", s2 = (rr && (rr.content || rr.text)) || "";
      if (!s1 || !s2) return false;
      COLLECT_PY = RADAR_DIR + "/collect.py"; RADAR_PY = RADAR_DIR + "/code_radar.py"; RADAR = RADAR_DIR;
      await writeProotFile(COLLECT_PY, s1);
      await writeProotFile(RADAR_PY, s2);
      return true;
    } catch (e) { RADAR = ""; COLLECT_PY = ""; RADAR_PY = ""; return false; }
    finally { LOAD_PROMISE = null; }
  })();
  return LOAD_PROMISE;
}

async function resolveTarget(t) {
  var r = await SafeExec({ argv: ["test", "-e", t], timeoutMs: 5000, allowExitCodes: [0, 1] });
  if (r.ok) {
    if (t.charAt(0) === "/") return { path: t, temp: false };
    var r2 = await SafeExec({ argv: ["realpath", t], timeoutMs: 5000, allowExitCodes: [0, 1] });
    var abs = String(r2.stdout || "").trim().split("\n").pop().trim();
    return (abs.charAt(0) === "/") ? { path: abs, temp: false } : null;
  }
  try {
    if (typeof Tools !== "undefined" && Tools.Files && typeof Tools.Files.read === "function") {
      var v = await Tools.Files.read(t);
      var src = (v && (v.content || v.text));
      if (typeof src === "string" && src.length > 0) {
        var base = String(t).split("/").pop() || "target.txt";
        var safe = base.replace(/[^A-Za-z0-9._-]/g, "_");
        var tempPath = RADAR_DIR + "/vfs_" + Date.now() + "_" + Math.floor(Math.random() * 1000000000) + "_" + safe;
        await writeProotFile(tempPath, src);
        return { path: tempPath, temp: true };
      }
    }
  } catch (e) {}
  return null;
}

function wrap(p) {
  return Promise.resolve(p).then(function (r) { complete(r); })
    .catch(function (e) { complete({ success: false, message: String((e && e.message) || e) }); });
}

async function runScore(target, args) {
  var t = String(target || "").trim();
  if (!t) return { success: false, message: "target 为空：请传入文件或目录路径" };
  var resolved = await resolveTarget(t);
  if (!resolved) return { success: false, message: "目标不存在：" + t + "。相对路径按当前工作目录解析；请确认路径或使用绝对路径。", target: t };
  var abs = resolved.path;
  var ready = await ensureScripts();
  if (!ready) {
    if (resolved.temp) { try { await sh("rm -f " + radarSq(abs), 5000); } catch (e) {} }
    return { success: false, message: "脚本资源没有加载成功" };
  }
  var out = "/tmp/cr_score_" + Date.now() + ".json";
  var before = String((args && args.proveBefore) || "").trim();
  var proveArg = [];
  if (before) {
    var b = await resolveTarget(before);
    if (!b) {
      if (resolved.temp) { try { await sh("rm -f " + radarSq(abs), 5000); } catch (e) {} }
      return { success: false, message: "proveBefore 快照不存在：" + before };
    }
    proveArg = ["--prove-before", b.path];
  }
  var r1 = await SafeExec({ argv: ["python3", COLLECT_PY, abs].concat(proveArg).concat(["--out", out]),
                            timeoutMs: 90000, allowExitCodes: [0, 2] });
  var verdict = null;
  if (r1.ok || r1.exitCode === 2) {
    var r2 = await SafeExec({ argv: ["python3", RADAR_PY, "--input", out, "--lang", abs],
                              timeoutMs: 90000, allowExitCodes: [0, 1, 2] });
    verdict = radarParseVerdict(r2.stdout);
  } else {
    verdict = radarParseVerdict(r1.stdout);
  }
  try { await sh("rm -f " + radarSq(out), 5000); } catch (e) {}
  if (resolved.temp) { try { await sh("rm -f " + radarSq(abs), 5000); } catch (e) {} }
  if (!verdict) return { success: false, message: "评分没有产出 verdict", output: String(r1.stdout || "").slice(0, 400) };
  var dims = {}, d = verdict.dimensions || {};
  for (var k in d) dims[k] = { available: d[k].available, health: d[k].health, raw: d[k].raw, verdict: d[k].verdict };
  return {
    success: true, target: t, status: verdict.status, score: verdict.score,
    base_score: verdict.base_score, language_family: verdict.language_family, coverage: verdict.coverage,
    gates: verdict.gates || [], dimensions: dims, extra_dimensions: verdict.extra_dimensions || {},
    scoring: verdict.scoring || {}, missing_dependencies: verdict.missing_dependencies || [],
    install_hint: verdict.install_hint || "",
    note: verdict.status === "BLOCKED"
      ? "硬门禁命中或缺少评分依赖，score 为 null；先修门禁或补齐依赖再论分。"
      : "分数越高越健康；门禁命中是 BLOCKED，不可被高分稀释。"
  };
}

function code_radar_score(args) { return wrap(runScore(args && args.target, args)); }
exports.code_radar_score = code_radar_score;
