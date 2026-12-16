import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ARGUMENTS } from "../src/arguments.mjs";
import { bundleOptions } from "../bundle-options.mjs";
import { ENTRY_PATH, IMAGE_HOST, OAUTH_HOST, PATTERNS, SIRI_HOST } from "../src/constants.mjs";
import { renderStash } from "../src/module.mjs";

const BASE = "https://raw.example.com/me/repo/main/dist";
const ICON = "https://raw.githubusercontent.com/icewithcola/Clash-Rule-Set/master/siri-llm/docs/icon.png";
const stash = renderStash({ version: "1.2.3", date: "2026-11-05 03:12:00", scriptBase: BASE });
const HOSTS = [SIRI_HOST, OAUTH_HOST, IMAGE_HOST];
const HOOKS = ["request", "account", "image", "web"];
const lines = text => text.split("\n");

/** 取 YAML 里一个顶层键下面的行（到下一个顶层键为止） */
function block(text, key) {
	const all = lines(text);
	const start = all.indexOf(`${key}:`);
	assert.ok(start >= 0, `缺少 ${key}:`);
	const end = all.findIndex((line, index) => index > start && /^\S/.test(line));
	return all.slice(start + 1, end === -1 ? undefined : end).filter(Boolean);
}

test("Stash：没有 emoji、制表符、回车、行尾空格，结尾只有一个换行", () => {
	assert.ok(!/\p{Extended_Pictographic}/u.test(stash), "不能有 emoji");
	assert.ok(!/\t|\r| \n/.test(stash), "不能有制表符、回车、行尾空格");
	assert.ok(stash.endsWith("\n") && !stash.endsWith("\n\n"), "结尾只要一个换行");
});

test("Stash：顶层键的顺序、单引号字符串、日期只取年月日、版本和缩进", () => {
	const all = lines(stash);
	assert.deepEqual(
		all.filter(line => /^[a-z-]+:/.test(line)).map(line => line.split(":")[0]),
		["name", "desc", "author", "homepage", "icon", "category", "date", "version", "arguments-version", "arguments", "http", "tiles", "script-providers"],
	);
	for (const key of ["name", "desc", "author", "homepage", "icon", "category", "date", "version"]) {
		assert.match(all.find(line => line.startsWith(`${key}: `)), /^[a-z]+: '(?:[^']|'')*'$/, key);
	}
	assert.ok(all.includes(`icon: '${ICON}'`));
	assert.ok(all.includes("date: '2026-11-05'"));
	assert.ok(all.includes("version: '1.2.3'"));
	assert.ok(all.includes("name: 'Siri 大模型'"));
	assert.ok(all.includes("category: 'AI'"));
	for (const line of all.filter(Boolean)) assert.equal(/^ */.exec(line)[0].length % 2, 0, `缩进不是两个空格的整数倍：${line}`);
	assert.ok(all.includes("arguments-version: 1"));
	assert.ok(stash.includes("覆写参数") && !stash.includes("模块参数") && !stash.includes("插件参数"));
	assert.ok(!stash.includes("Surge"), "不该出现 Surge");
});

function stashScripts() {
	const items = [];
	for (const line of block(stash, "http").filter(item => item.startsWith("    - match: ") || item.startsWith("      "))) {
		if (line.startsWith("    - match: ")) items.push({ match: line.slice("    - match: ".length) });
		else {
			const [, key, value] = /^ {6}([\w-]+): (.*)$/.exec(line);
			items.at(-1)[key] = value;
		}
	}
	return items;
}

test("Stash http：mitm 主机、script 匹配规则和超时配置一致", () => {
	const all = lines(stash);
	const from = all.indexOf("  mitm:");
	const to = all.indexOf("  script:");
	assert.deepEqual(all.slice(from + 1, to), HOSTS.map(host => `    - ${host}`));
	const scripts = stashScripts();
	assert.equal(scripts.length, HOOKS.length);
	const expected = {
		request: { body: true, binary: false, timeout: 120 },
		account: { body: false, binary: false, timeout: 30 },
		image: { body: false, binary: true, timeout: 30 },
		web: { body: true, binary: false, timeout: 70 },
	};
	for (const [index, item] of scripts.entries()) {
		const name = HOOKS[index];
		const spec = expected[name];
		assert.equal(item.match, `'${PATTERNS[name]}'`);
		assert.equal(item.name, `SiriLLM.${name}`);
		assert.equal(item.type, "request");
		assert.equal(item["require-body"], spec.body ? "true" : undefined);
		assert.equal(item["max-size"] !== undefined, spec.body);
		assert.equal(item["binary-mode"], spec.binary ? "true" : undefined);
		assert.equal(Number(item.timeout), spec.timeout);
		assert.doesNotThrow(() => new RegExp(PATTERNS[name]));
	}
});

test("Stash：script-providers 和磁贴定义正确，引用的脚本都在 bundleOptions 中", () => {
	const all = lines(stash);
	const providers = block(stash, "script-providers");
	const expected = [...HOOKS, "panel"].flatMap(name => [`  SiriLLM.${name}:`, `    url: ${BASE}/SiriLLM.${name}.js`, "    interval: 86400"]);
	assert.deepEqual(providers, expected);
	const declared = new Set(providers.filter(line => /^ {2}\S/.test(line)).map(line => line.trim().slice(0, -1)));
	for (const item of stashScripts()) assert.ok(declared.has(item.name));

	const tile = block(stash, "tiles");
	assert.deepEqual(
		tile.map(line => line.replace(/^ +(- )?/, "").split(":")[0]),
		["name", "interval", "title", "content", "icon", "backgroundColor", "url", "argument"],
	);
	assert.ok(declared.has(tile[0].replace(/^ +- name: /, "")));
	const url = /url: '([^']+)'/.exec(tile.find(line => line.startsWith("    url: ")))[1];
	assert.equal(url, `https://${OAUTH_HOST}${ENTRY_PATH}`);
	assert.ok(new RegExp(PATTERNS.web).test(url));
	assert.ok(all.indexOf("tiles:") > all.indexOf("http:") && all.indexOf("script-providers:") > all.indexOf("tiles:"));

	const bundled = new Set(Object.keys(bundleOptions.entryPoints).map(name => `${name}.js`));
	for (const file of stash.match(/SiriLLM\.[a-z]+\.js/g)) assert.ok(bundled.has(file), file);
});

test("脚本路径与图标：不给网址前缀就是文件名；前缀末尾有斜杠也不会出现双斜杠", () => {
	const local = renderStash({ version: "1", date: "d" });
	for (const name of HOOKS) assert.ok(local.includes(`    url: SiriLLM.${name}.js\n`), name);
	assert.ok(!/^icon:/m.test(local));

	const slash = renderStash({ version: "1", date: "d", scriptBase: `${BASE}/` });
	assert.ok(slash.includes(`${BASE}/SiriLLM.request.js`));
	assert.ok(!/[^:]\/\/SiriLLM/.test(slash) && !slash.includes("dist//"));
	assert.ok(lines(slash).includes(`icon: '${ICON}'`));
});

test("docs/icon.png：PNG 格式、正方形、带透明通道", () => {
	const png = readFileSync(new URL("../docs/icon.png", import.meta.url));
	assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const width = png.readUInt32BE(16);
	assert.equal(png.readUInt32BE(20), width);
	assert.ok(width >= 256);
	assert.equal(png[25], 6);
});

test("参数表名称唯一且合规", () => {
	const names = ARGUMENTS.map(a => a.name);
	assert.equal(new Set(names).size, names.length);
});
