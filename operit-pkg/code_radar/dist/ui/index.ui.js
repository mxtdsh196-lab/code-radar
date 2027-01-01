"use strict";
// 雷达控制台：管理自动打分、提示内容、台账目录
// 存储通过共享模块（打包时内联进本文件，避免模块路径歧义）
const C = (function(){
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

__exports__ = { DEFAULTS: DEFAULTS, load: load, save: save, configPath: configPath, normalize: normalize };

return __exports__;
})();

const CARD = { fillMaxWidth: true, shape: { cornerRadius: 10 }, containerColor: "surfaceVariant", alpha: 0.6 };

function st(ctx, key, init) { const r = ctx.useState(key, init); return { v: r[0], set: r[1] }; }

function head(ctx, text) {
  return ctx.UI.Text({ text: text, style: "titleMedium", fontWeight: "bold", color: "primary" });
}
function tip(ctx, t) {
  return ctx.UI.Text({ text: t, style: "bodySmall", color: "onSurface" });
}
function sw(ctx, label, desc, checked, onChange) {
  return ctx.UI.Row({ fillMaxWidth: true, padding: { horizontal: 14, vertical: 10 }, verticalAlignment: "center", horizontalArrangement: "spaceBetween" }, [
    ctx.UI.Column({ weight: 1, spacing: 3 }, [
      ctx.UI.Text({ text: label, style: "bodyMedium", fontWeight: "medium" }),
      ctx.UI.Text({ text: desc, style: "bodySmall", color: "onSurface" })
    ]),
    ctx.UI.Spacer({ width: 12 }),
    ctx.UI.Switch({ checked: checked, onCheckedChange: onChange })
  ]);
}
function card(ctx, kids) {
  return ctx.UI.Surface(CARD, [ctx.UI.Column({ fillMaxWidth: true, padding: { horizontal: 14, vertical: 12 }, spacing: 10 }, kids)]);
}

function statusText(c) {
  return [
    "自动打分：" + (c.autoScore ? "开启（写文件后后台跑分，下一轮给结果）" : "关闭（默认只提示，按需调 code_radar_score）"),
    "提示门禁原因：" + (c.showGatesReason ? "开" : "关"),
    "非代码文件也提示：" + (c.nonCodeHint ? "开" : "关"),
    "台账目录锁定：" + (c.processWatch ? "开" : "关"),
    "每轮最多提示文件数：" + c.scoreMax
  ].join("\n");
}

function Screen(ctx) {
  const a = st(ctx, "cr_autoScore", false);
  const g = st(ctx, "cr_showGates", true);
  const nc = st(ctx, "cr_nonCodeHint", false);
  const pw = st(ctx, "cr_processWatch", true);
  const mx = st(ctx, "cr_scoreMax", 3);
  const txt = st(ctx, "cr_txt", "读取中...");
  const once = st(ctx, "cr_once", false);

  function pull(c) {
    a.set(!!c.autoScore); g.set(c.showGatesReason !== false);
    nc.set(c.nonCodeHint === true); pw.set(c.processWatch !== false);
    mx.set(c.scoreMax || 3); txt.set(statusText(c));
  }
  // 先同步 setState 再异步保存：点一次即生效（破甲控制台实测结论）
  function push(patch) {
    if (Object.prototype.hasOwnProperty.call(patch, "autoScore")) a.set(patch.autoScore);
    if (Object.prototype.hasOwnProperty.call(patch, "showGatesReason")) g.set(patch.showGatesReason);
    if (Object.prototype.hasOwnProperty.call(patch, "nonCodeHint")) nc.set(patch.nonCodeHint);
    if (Object.prototype.hasOwnProperty.call(patch, "processWatch")) pw.set(patch.processWatch);
    if (Object.prototype.hasOwnProperty.call(patch, "scoreMax")) mx.set(patch.scoreMax);
    C.save(patch).then(function (c) { txt.set(statusText(c)); ctx.showToast("已保存，下一轮生效"); })
      .catch(function (e) { ctx.showToast("保存失败：" + (e && e.message ? e.message : String(e))); });
  }
  async function load() {
    try { pull(await C.load(true)); } catch (e) { txt.set("读取失败：" + e); }
  }

  const blocks = [];
  blocks.push(card(ctx, [head(ctx, "总开关"),
    sw(ctx, "写文件后自动打分", "开启：后台自动跑评分并把结果放进下一轮提示；关闭：只提示路径，需要分数时调 code_radar_score。默认关（安全）", a.v, function (v) { push({ autoScore: v }); }),
    tip(ctx, statusTextSafe())
  ]));
  blocks.push(card(ctx, [head(ctx, "提示内容"),
    sw(ctx, "提示中显示门禁原因", "关闭后只写命中几项，不写原因文本", g.v, function (v) { push({ showGatesReason: v }); }),
    sw(ctx, "非代码文件也提示", "开启：.md/.txt 等文件也列在提示里（仍会标注不评分）", nc.v, function (v) { push({ nonCodeHint: v }); })
  ]));
  blocks.push(card(ctx, [head(ctx, "台账目录"),
    sw(ctx, "按对话锁定项目根", "开启：本对话的台账目录固定为首次识别的项目根", pw.v, function (v) { push({ processWatch: v }); })
  ]));
  blocks.push(card(ctx, [head(ctx, "文件与生效"),
    tip(ctx, "配置路径：" + (C.configPath() || "（不可用）")),
    tip(ctx, "配置有 3 秒缓存，下一轮自动重读；提示块本身不改动工具结果。"),
    ctx.UI.Button({ text: "重新读取配置", fillMaxWidth: true, onClick: function () { load(); } })
  ]));

  function statusTextSafe() { return txt.v; }
  return ctx.UI.LazyColumn({ fillMaxSize: true, padding: 16, spacing: 12, onLoad: function () {
    if (once.v) return; once.set(true); load();
  } }, blocks);
}

exports.default = Screen;
