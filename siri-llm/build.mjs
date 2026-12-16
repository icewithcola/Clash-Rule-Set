import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { bundleOptions } from "./bundle-options.mjs";
import { renderStash } from "./src/module.mjs";

/**
 * 构建：把入口打成 Stash 可直接加载的单文件脚本（dist/），并生成 Siri.LLM.stoverride。
 *
 * 环境变量 SCRIPT_BASE：脚本所在网址的前缀，例如 https://raw.githubusercontent.com/icewithcola/Clash-Rule-Set/master/siri-llm/dist
 */
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const scriptBase = process.env.SCRIPT_BASE ?? "";

mkdirSync("dist", { recursive: true });
await build({ ...bundleOptions, logLevel: "info" });

const pad = n => String(n).padStart(2, "0");
const now = new Date();
const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
const text = renderStash({ version, date, scriptBase });
writeFileSync("Siri.LLM.stoverride", text);
console.log(`配置：Siri.LLM.stoverride（脚本路径：${scriptBase ? `${scriptBase}/…` : "文件名"}）`);
