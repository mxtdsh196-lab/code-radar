#!/usr/bin/env python3
"""build dist/ from src/: inline core + shared config into each template."""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "operit-pkg" / "code_radar" / "src"
DIST = ROOT / "operit-pkg" / "code_radar" / "dist"
PKG = ROOT / "operit-pkg" / "code_radar" / "packages"


def wrap_cfg() -> str:
    config_src = (SRC / "shared_config.js").read_text(encoding="utf-8")
    # module 对象由 IIFE 提供
    body = config_src.replace("module.exports =", "__exports__ =")
    return "(function(){\nvar __exports__ = {};\n" + body + "\nreturn __exports__;\n})()"


wrapped_cfg = wrap_cfg()
core = (SRC / "core.js").read_text(encoding="utf-8")
cfg_loader = (
    "\nvar __RADAR_CFG_MOD__ = " + wrapped_cfg + ";\n"
    "function __RADAR_CFG_LOAD__(force) { return __RADAR_CFG_MOD__.load(force); }\n\n"
)


def build_with_core(tpl: str) -> str:
    t = tpl
    if "__CORE__" not in t and '"use strict";' in t:
        t = t.replace('"use strict";', '"use strict";\n/*__CORE__*/', 1)
    out = t.replace("/*__CORE__*/", core)
    anchor = "// ==== radar core"
    idx = out.index(anchor)
    return out[:idx] + cfg_loader + out[idx:]


def main() -> None:
    ui_tpl = (SRC / "ui" / "index.ui.js.template").read_text(encoding="utf-8")
    ui_js = ui_tpl.replace("__RADAR_CONFIG__", wrapped_cfg)
    (DIST / "ui").mkdir(parents=True, exist_ok=True)
    (DIST / "ui" / "index.ui.js").write_text(ui_js, encoding="utf-8")

    main_tpl = (SRC / "main.template.js").read_text(encoding="utf-8")
    main_js = build_with_core(main_tpl)
    screen_var = 'var __RADAR_SCREEN_FN__ = require("./ui/index.ui.js").default;\n'
    main_js = main_js.replace("function registerToolPkg() {", screen_var + "function registerToolPkg() {", 1)
    main_js = main_js.replace("typeof __RADAR_SCREEN__ === \"function\"", "typeof __RADAR_SCREEN_FN__ === \"function\"")
    main_js = main_js.replace("screen: __RADAR_SCREEN__,", "screen: __RADAR_SCREEN_FN__,")
    (DIST / "main.js").write_text(main_js, encoding="utf-8")

    for name in ("code_radar_score.js", "process_radar_score.js"):
        t = (SRC / (name + ".template")).read_text(encoding="utf-8")
        (PKG / name).write_text(build_with_core(t), encoding="utf-8")
    print("built main + ui + 2 subpackages")


if __name__ == "__main__":
    main()
