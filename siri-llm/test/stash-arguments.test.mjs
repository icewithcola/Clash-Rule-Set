import assert from "node:assert/strict";
import { test } from "node:test";
import { ARGUMENTS } from "../src/arguments.mjs";
import { parseArgument, resolveConfig } from "../src/config.mjs";
import { renderStash } from "../src/module.mjs";
import { parseYaml } from "./yaml-subset.mjs";

const text = renderStash({ version: "1.2.3", date: "2026-11-05 03:12:00", scriptBase: "https://raw.example.com/me/repo/main/dist" });
const doc = parseYaml(text);
const declared = doc.arguments;
const names = ARGUMENTS.map(({ name }) => name);
const SWITCHES = ["EnableChat", "EnableCompose", "EnableVision", "EnableAccount"];
const SELECTS = ["ImageProvider", "LogLevel"];
const ALLOWED = {
	input: ["type", "title", "description", "default", "required", "value-type", "min-length", "max-length", "minimum", "maximum"],
	select: ["type", "title", "description", "default", "required", "options"],
	switch: ["type", "title", "description", "default"],
};

test("arguments：版本固定 1，参数名和顺序同参数表，名字合规", () => {
	assert.equal(doc["arguments-version"], 1);
	assert.deepEqual(Object.keys(declared), names);
	for (const name of names) assert.match(name, /^[A-Za-z][A-Za-z0-9_]{0,63}$/);
});

test("arguments：类型——四个接管开关是 switch，两个固定选项的是 select，其余是 input", () => {
	for (const { name, desc } of ARGUMENTS) {
		const item = declared[name];
		const kind = SWITCHES.includes(name) ? "switch" : SELECTS.includes(name) ? "select" : "input";
		assert.equal(item.type, kind, name);
		for (const key of Object.keys(item)) assert.ok(ALLOWED[kind].includes(key), `${name} 不该有字段 ${key}`);
		assert.equal(item.title, desc[0], name);
		assert.ok(item.description === undefined || (typeof item.description === "string" && item.description), name);
		assert.equal(item.required, undefined, name);
	}
});

test("arguments：默认值与参数表一致", () => {
	for (const { name, value } of ARGUMENTS) {
		const item = declared[name];
		if (item.type === "input") {
			if (value === "") assert.ok(!("default" in item), name);
			else assert.equal(item.default, value, name);
		} else if (item.type === "select") {
			assert.equal(item.default, value, name);
			assert.ok(item.options.some(option => option.value === item.default), name);
		} else {
			assert.equal(item.default, value === "1", name);
		}
	}
	assert.equal(declared.Timeout.default, "60");
	assert.equal(declared.AccountText.default, "{model}");
});

test("arguments：select 的选项——值是字符串且不重复，文字里没有「（默认）」", () => {
	for (const { name, options } of ARGUMENTS.filter(({ name }) => SELECTS.includes(name))) {
		const values = declared[name].options.map(option => option.value);
		assert.deepEqual(values, options, name);
		assert.equal(new Set(values).size, values.length, name);
		for (const option of declared[name].options) {
			assert.deepEqual(Object.keys(option).filter(key => key !== "value" && key !== "label"), []);
			assert.equal(typeof option.value, "string");
			assert.ok(option.label && !option.label.includes("（默认）"), `${name}.${option.value}`);
		}
	}
	assert.deepEqual(declared.ImageProvider.options, [
		{ value: "off", label: "不画图" },
		{ value: "default", label: "使用上面配置的接口和密钥画图" },
	]);
	assert.equal(declared.LogLevel.options.find(option => option.value === "WARN").label, "警告及以上");
	assert.equal(declared.LogLevel.options.find(option => option.value === "OFF").value, "OFF");
});

const references = template => [...template.matchAll(/\$\{args\.([A-Za-z][A-Za-z0-9_]*)(?:\|([a-z]+))?\}/g)].map(match => [match[1], match[2]]);

const carriers = [
	...doc.http.script.map(item => ({ label: item.name, item, names: item.name === "SiriLLM.image" ? ["LogLevel"] : names })),
	...doc.tiles.map(item => ({ label: `磁贴 ${item.name}`, item, names })),
];

test("argument：每个脚本和磁贴都有，引用的都是声明过的参数、都用 |json", () => {
	assert.equal(carriers.length, 5);
	for (const { label, item, names: expected } of carriers) {
		assert.equal(typeof item.argument, "string", label);
		assert.deepEqual(references(item.argument).map(([name]) => name), expected, label);
		for (const [name, filter] of references(item.argument)) {
			assert.ok(name in declared, `${label} 引用了没声明的 ${name}`);
			assert.equal(filter, "json", `${label}.${name}`);
		}
		const template = `{${expected.map(name => `"${name}":\${args.${name}|json}`).join(",")}}`;
		assert.equal(item.argument, template, label);
	}
	const lines = text.split("\n").filter(line => line.includes("${"));
	assert.equal(lines.length, carriers.length);
	for (const line of lines) assert.match(line, /^ +argument: '\{.*\}'$/);
	assert.ok(!text.includes("$${"));
});

const substitute = (template, values) => template.replace(/\$\{args\.(\w+)\|json\}/g, (_, name) => JSON.stringify(values[name]));
const defaults = () => Object.fromEntries(Object.entries(declared).map(([name, item]) => [name, item.default ?? (item.type === "switch" ? false : "")]));

test("代入：什么都没改，每个脚本收到的参数和默认值一样", () => {
	for (const { label, item, names: expected } of carriers) {
		const argument = substitute(item.argument, defaults());
		assert.doesNotThrow(() => JSON.parse(argument), label);
		const args = parseArgument(argument);
		assert.deepEqual(Object.keys(args), expected, label);
		for (const name of expected) assert.equal(args[name], ARGUMENTS.find(item => item.name === name).value, `${label}.${name}`);
	}
});

test("代入：值里有特殊字符、开关反过来，脚本收到的和填的一模一样", () => {
	const tricky = 'a "b" \\ c\nd & e=f %41 + {{{X}} {g} ${args.ApiKey} ${args.BaseURL|json} 末尾';
	const values = defaults();
	const expected = {};
	for (const [name, item] of Object.entries(declared)) {
		if (item.type === "input") values[name] = expected[name] = tricky;
		else if (item.type === "switch") {
			values[name] = !item.default;
			expected[name] = values[name] ? "1" : "0";
		} else values[name] = expected[name] = item.options.find(option => option.value !== item.default).value;
	}
	const args = parseArgument(substitute(carriers[0].item.argument, values));
	assert.deepEqual(args, expected);
	assert.equal(args.EnableChat, "0");
});

test("代入：填好 OpenAI 兼容配置，脚本里解析出的配置能用", () => {
	const values = { ...defaults(), BaseURL: "https://example.com", ApiKey: "k=1&2", Model: "m-1", Timeout: "75", EnableVision: false };
	const args = parseArgument(substitute(carriers[0].item.argument, values));
	const cfg = resolveConfig(args);
	assert.equal(cfg.ok, true);
	assert.deepEqual([cfg.provider, cfg.format, cfg.baseURL, cfg.key, cfg.model, cfg.timeout], ["default", "openai", "https://example.com/v1", "k=1&2", "m-1", 75]);
	assert.equal(args.EnableVision, "0");
});
