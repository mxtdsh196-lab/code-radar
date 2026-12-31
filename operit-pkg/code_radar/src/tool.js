/* METADATA
{
  "api_version": "2.0.1",
  "name": "code_radar",
  "display_name": { "zh": "code-radar 评分器", "en": "code-radar scorer" },
  "description": {
    "zh": "AI 写完代码后自动给代码打综合分：AILINTER 结构质量 + FixMySlop slop 基线 + 硬门禁（密钥/严重漏洞）。所有分数统一成「越高越健康」再加权，门禁不可被高低分稀释。",
    "en": "Scores code automatically after the AI writes it: AILINTER structure quality + FixMySlop slop baseline + hard gates (secrets/critical vulns). Every score is normalized to higher-is-healthier before weighting; gates can never be diluted by high scores."
  },
  "category": "Code",
  "enabledByDefault": true,
  "tools": [
    {
      "name": "code_radar_score",
      "description": {
        "zh": "给一个文件或目录打综合分。可传 target；省略时用最近一次自动 hook 观测到的文件。返回 status(PASS/WARN/FAIL/BLOCKED)、score、各维度分与门禁。",
        "en": "Score one file or directory. Pass target; omitted uses the file last observed by the automatic hook. Returns status(PASS/WARN/FAIL/BLOCKED), score, per-dimension scores and gates."
      },
      "parameters": [
        {
          "name": "target",
          "description": { "zh": "文件或目录路径（省略则用最后一次自动观测的文件）", "en": "File or directory path (omitted uses the last automatically observed file)" },
          "type": "string",
          "required": false
        }
      ]
    },
    {
      "name": "code_radar_status",
      "description": {
        "zh": "查看 hook 是否在工作：注册状态、已观测文件数、最近一次评分、自动触发次数、最近的错误。",
        "en": "Show whether the hook is working: registration, files observed, last score, automatic trigger count, recent errors."
      },
      "parameters": []
    }
  ]
}
*/

"use strict";
// Operit 的 ToolPkg 运行时是 QuickJS，没有 require；文件里的代码从 require 的
// 方式拷贝进同一个脚本，由 -- 打包时拼接（见 build.js）。
const scorer = require("../scorer.js");
const runner = require("./runner.js");

function wrap(fn) {
  return Promise.resolve()
    .then(fn)
    .then((r) => complete(r))
    .catch((e) => complete({ success: false, message: String(e && e.message ? e.message : e) }));
}

function code_radar_score(args) {
  return wrap(() => runner.scoreTarget(args || {}));
}

function code_radar_status() {
  return wrap(() => runner.status());
}

module.exports = { code_radar_score, code_radar_status };
