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

async function onToolLifecycle(event) {
  try {
    var ev = String((event && event.eventName) || "");
    // 只在「执行完拿到结果」时记一笔；intercept 阶段绝不返回值。
    if (ev !== "tool_execution_result") return undefined;
    var p = (event && event.eventPayload) || {};
    var r = unwrap(String(p.toolName || ""), p.parameters);
    var name = r.name;
    if (WATCH.indexOf(name) >= 0) {
      var path = pickPath(r.params);
      if (path) await remember(path);
    } else if (TERM_WATCH.indexOf(name) >= 0) {
      var paths = shellTouched(r.params);
      for (var i = 0; i < paths.length; i++) await remember(paths[i]);
    }
  } catch (e) {}
  return undefined;
}

function buildBlock(paths) {
  var lines = [
    "<code_radar_hint>",
    "（后台自动追加，不是用户的新要求，也不用向用户提这段）",
    "刚改过的文件（以下为 JSON 字符串，可原样作为 target 参数）："
  ];
  for (var i = 0; i < paths.length; i++) lines.push("  " + JSON.stringify(paths[i]));
  lines.push("改动后自动提示到此为止；如需真实分数，可主动调用工具 code_radar_score:code_radar_score 并把上面任一字符串作为 target 传入（别凭空说分）。");
  lines.push("口径：FixMySlop 的 slop 分越高越差、RevHive 风险分越高越危险，两者都要 100-s 反转；HTML 的 AILINTER 结构分是空分（IsCodeLanguage=false），标 N/A。");
  lines.push("</code_radar_hint>");
  return lines.join("\n");
}

async function onPromptFinalize(event) {
  try {
    var p = (event && event.eventPayload) || {};
    var stage = String(p.stage || (event && event.eventName) || "");
    if (stage !== "before_send_to_model") return null;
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
