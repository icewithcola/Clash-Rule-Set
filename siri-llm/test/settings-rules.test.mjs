import assert from "node:assert/strict";
import { test } from "node:test";
import { ARGUMENTS } from "../src/arguments.mjs";
import { TIMEOUT } from "../src/config.mjs";
import { SETTING_NAMES, normalizeValues } from "../src/settings-rules.mjs";

/** 校验单独一项，返回 { value } 或 { error } */
function check(name, raw) {
	const { values, errors } = normalizeValues({ [name]: raw });
	return errors.length ? { error: errors[0].error } : { value: values[name] };
}

test("每个覆写参数都有校验规则；Provider 和 CustomIds（自定义服务商的编号清单）是面板独有的", () => {
	assert.deepEqual([...SETTING_NAMES].sort(), [...ARGUMENTS.map(item => item.name), "Provider", "CustomIds"].sort());
});

test("Provider：别名和大小写规范成默认配置；不认识的报错；空值保留", () => {
	assert.deepEqual(check("Provider", " OpenAI "), { value: "default" });
	assert.deepEqual(check("Provider", "relay"), { value: "default" });
	assert.deepEqual(check("Provider", "中转"), { value: "default" });
	assert.deepEqual(check("Provider", ""), { value: "" });
	assert.match(check("Provider", "bard").error, /不认识的服务商：bard/);
});

test("密钥：去掉首尾空白和开头的 Bearer；有空格、中文、换行、太长都拒绝", () => {
	assert.deepEqual(check("ApiKey", "  sk-abc123  "), { value: "sk-abc123" });
	assert.deepEqual(check("ApiKey", "Bearer sk-abc"), { value: "sk-abc" });
	assert.deepEqual(check("ApiKey", ""), { value: "" });
	assert.match(check("ApiKey", "sk abc").error, /密钥里有空格或中文/);
	assert.match(check("ApiKey", "密钥abc").error, /密钥里有空格或中文/);
	assert.match(check("ApiKey", "sk-a\nb").error, /密钥里不能有换行/);
	assert.match(check("ApiKey", "k".repeat(401)).error, /太长了，最多 400/);
	assert.deepEqual(check("ApiKey", "k".repeat(400)), { value: "k".repeat(400) });
});

test("模型名称（含绘图模型）：单行、不能有空格；太长拒绝", () => {
	assert.deepEqual(check("Model", " gpt-4o "), { value: "gpt-4o" });
	assert.deepEqual(check("ImageModel", "gpt-image-1"), { value: "gpt-image-1" });
	assert.deepEqual(check("Model", ""), { value: "" });
	assert.match(check("Model", "gpt 4o").error, /模型名称里不能有空格/);
	assert.match(check("ImageModel", "a\tb").error, /绘图的模型名称里不能有换行或特殊字符/);
	assert.match(check("Model", "m".repeat(201)).error, /太长了，最多 200/);
});

test("接口地址：必须 http(s)；只写域名时补 /v1；有空格拒绝；空值保留", () => {
	assert.deepEqual(check("BaseURL", " https://example.com/ "), { value: "https://example.com/v1" });
	assert.deepEqual(check("BaseURL", "http://127.0.0.1:3100/v1/"), { value: "http://127.0.0.1:3100/v1" });
	assert.deepEqual(check("BaseURL", ""), { value: "" });
	assert.match(check("BaseURL", "example.com/v1").error, /要以 http:\/\/ 或 https:\/\/ 开头/);
	assert.match(check("BaseURL", "https://a b.com/v1").error, /要以 http:\/\/ 或 https:\/\/ 开头/);
	assert.match(check("BaseURL", "https://a.com\n/v1").error, /不能有换行/);
});

test("绘图服务商：只收 off、default（含别名）或 custom:<id>；空值归一成 off", () => {
	assert.deepEqual(check("ImageProvider", "OpenAI"), { value: "default" });
	assert.deepEqual(check("ImageProvider", "relay"), { value: "default" });
	assert.deepEqual(check("ImageProvider", "off"), { value: "off" });
	assert.deepEqual(check("ImageProvider", ""), { value: "off" });
	assert.match(check("ImageProvider", "claude").error, /绘图只支持：off（不画图）、default（默认配置）或自定义服务商/);
	assert.match(check("ImageProvider", "deepseek").error, /绘图只支持/);
});

test("系统提示词：保留引号、换行和中文，统一换行符，去掉首尾空白和控制字符；太长拒绝", () => {
	assert.deepEqual(check("SystemPrompt", '  你是"助手"，\r\n回答要简短。\r\n  '), { value: '你是"助手"，\n回答要简短。' });
	assert.deepEqual(check("SystemPrompt", "a\u0000b\u0007c\td"), { value: "abc\td" });
	assert.deepEqual(check("SystemPrompt", ""), { value: "" });
	assert.deepEqual(check("SystemPrompt", "x".repeat(8000)), { value: "x".repeat(8000) });
	assert.match(check("SystemPrompt", "x".repeat(8001)).error, /系统提示词太长了，最多 8000/);
});

test("回答长度上限 / 最多等待秒数：整数、有范围、空值表示不设", () => {
	assert.deepEqual(check("MaxTokens", "2048"), { value: "2048" });
	assert.deepEqual(check("MaxTokens", " 007 "), { value: "7" });
	assert.deepEqual(check("MaxTokens", ""), { value: "" });
	for (const bad of ["0", "-5", "1.5", "abc", "1000001", "99999999999"]) assert.match(check("MaxTokens", bad).error, /回答长度上限要填 1 到 1000000/, bad);

	assert.deepEqual(check("Timeout", String(TIMEOUT.min)), { value: String(TIMEOUT.min) });
	assert.deepEqual(check("Timeout", String(TIMEOUT.max)), { value: String(TIMEOUT.max) });
	assert.deepEqual(check("Timeout", ""), { value: "" });
	for (const bad of [String(TIMEOUT.min - 1), String(TIMEOUT.max + 1), "x", "60.5"]) assert.match(check("Timeout", bad).error, /要填 10 到 110 之间的整数/, bad);
	assert.deepEqual(check("Timeout", 60), { value: "60" }, "数字也接受");
});

test("请求策略 / 账号名格式 / 日志等级", () => {
	assert.deepEqual(check("Policy", " Proxy "), { value: "Proxy" });
	assert.match(check("Policy", "a\nb").error, /请求策略里不能有换行/);
	assert.deepEqual(check("AccountText", "{provider} · {model}"), { value: "{provider} · {model}" });
	assert.match(check("AccountText", "x".repeat(201)).error, /账号名格式太长了/);
	assert.deepEqual(check("LogLevel", "debug"), { value: "DEBUG" });
	assert.deepEqual(check("LogLevel", ""), { value: "" });
	assert.match(check("LogLevel", "LOUD").error, /日志等级只能选/);
});

test("整批校验：所有错误一起列出；不认识的名称、不是文字的值、不是对象的整体都被拒绝", () => {
	const mixed = normalizeValues({ ApiKey: "ok-key", Timeout: "5", Model: "a b", Nope: "1", MaxTokens: { n: 1 } });
	assert.deepEqual(mixed.values, { ApiKey: "ok-key" });
	assert.deepEqual(mixed.errors.map(item => item.name).sort(), ["MaxTokens", "Model", "Nope", "Timeout"]);
	assert.match(mixed.errors.find(item => item.name === "Nope").error, /不认识的设置项：Nope/);
	assert.match(mixed.errors.find(item => item.name === "MaxTokens").error, /不是文字/);

	for (const bad of [null, undefined, "x", 5, [], [["ApiKey", "k"]]]) {
		const result = normalizeValues(bad);
		assert.equal(result.errors.length, 1, String(bad));
		assert.deepEqual(result.values, {});
	}
	assert.deepEqual(normalizeValues({}), { values: {}, errors: [] });
});

test("原型链上的名字（toString、__proto__ 等）不会被当成设置项", () => {
	for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
		const { values, errors } = normalizeValues(JSON.parse(`{"${name}":"x"}`));
		assert.deepEqual(values, {}, name);
		assert.equal(errors.length, 1, name);
	}
});

test("创作提示词：和系统提示词一样（保留引号、换行，统一换行符，限制长度）；出错说明里说的是创作提示词", () => {
	assert.deepEqual(check("ComposePrompt", "  你是\"写手\"，\r\n写短一点。 "), { value: "你是\"写手\"，\n写短一点。" });
	assert.deepEqual(check("ComposePrompt", ""), { value: "" });
	assert.deepEqual(check("ComposePrompt", "x".repeat(8000)), { value: "x".repeat(8000) });
	assert.match(check("ComposePrompt", "x".repeat(8001)).error, /创作提示词太长了，最多 8000/);
	assert.ok(!check("ComposePrompt", "x".repeat(8001)).error.includes("系统提示词"));
});

test("接管项的开关：说「开」或「关」的各种写法都认，统一存成 1 / 0；乱写拒绝", () => {
	for (const name of ["EnableChat", "EnableCompose", "EnableVision", "EnableAccount"]) {
		for (const on of ["1", "true", "ON", " yes ", "开", "打开", "开启", "启用"]) assert.deepEqual(check(name, on), { value: "1" }, `${name} ${on}`);
		for (const off of ["0", "false", "Off", "no", "关", "关闭", "禁用"]) assert.deepEqual(check(name, off), { value: "0" }, `${name} ${off}`);
		for (const bad of ["", "2", "maybe", "开关", "-1", "1.0"]) assert.match(check(name, bad).error, /开关只能填 1（打开）或 0（关闭）/, `${name} ${bad}`);
	}
	assert.deepEqual(check("EnableChat", 1), { value: "1" }, "数字也接受");
	assert.deepEqual(check("EnableChat", 0), { value: "0" });
});

test("视觉智能提示词：和系统提示词一样（保留引号、换行，统一换行符，限制长度）；出错说明里说的是视觉智能提示词", () => {
	assert.deepEqual(check("VisionPrompt", "  你是\"识图\"助手，\r\n简洁点。 "), { value: "你是\"识图\"助手，\n简洁点。" });
	assert.deepEqual(check("VisionPrompt", ""), { value: "" });
	assert.match(check("VisionPrompt", "x".repeat(8001)).error, /视觉智能提示词太长了，最多 8000/);
	assert.ok(!check("VisionPrompt", "x".repeat(8001)).error.includes("系统提示词"));
});
