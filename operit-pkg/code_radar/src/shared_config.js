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
      var d = ToolPkg.getConfigDir("com.operit.code_radar");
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

module.exports = { DEFAULTS: DEFAULTS, load: load, save: save, configPath: configPath, normalize: normalize };
