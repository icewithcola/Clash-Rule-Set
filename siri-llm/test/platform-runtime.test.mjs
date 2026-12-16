import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { bundleOptions } from "../bundle-options.mjs";
import { bytesToBase64 } from "../src/bytes.mjs";
import { ENTRY_PATH, OAUTH_HOST, PANEL_PATH, SIRI_HOST } from "../src/constants.mjs";
import { fakePng, joinDeltas, parseFrames, reply, siriBody, startFakeProvider, startUpstream } from "./helpers.mjs";
import { createStash } from "./platform-env.mjs";

const { outputFiles } = await build({ ...bundleOptions, write: false, logLevel: "silent" });
const code = Object.fromEntries(outputFiles.map(file => [basename(file.path), file.text]));

const SIRI_URL = `https://${SIRI_HOST}/v1/sessions/responses`;
const ask = JSON.stringify(siriBody([{ type: "text", text: "嘿Siri你好" }]));
const openaiReply = content => ({ choices: [{ message: { content } }] });
const toolCall = args => ({ choices: [{ message: { content: null, tool_calls: [{ type: "function", function: { name: "generate_image", arguments: JSON.stringify(args) } }] } }] });

function run(env, file, { argument, body, url = SIRI_URL, headers = {}, method = "POST", trigger } = {}) {
	env.done.length = 0;
	const sandbox = { ...env.globals, console: { log() {} }, $argument: argument, $trigger: trigger, $request: { url, method, headers, body } };
	vm.createContext(sandbox);
	vm.runInContext(code[file], sandbox, { filename: file });
	return env.waitDone();
}

const saveSettings = (env, settings) => env.store.set("SiriLLMSettings", JSON.stringify(settings));
const defaultSettings = up => ({ BaseURL: `${up.url}/v1`, Model: "m", ApiKey: "k" });
const stashArgument = values => JSON.stringify(values);

test("Stash：恢复设置写成空串（没有删除接口），读取仍然正常、回到默认值", async () => {
	const stash = createStash();
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(stash, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const post = async (action, body) => JSON.parse((await run(stash, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}api/${action}`, headers: { "x-siri-token": token, "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) })).response.body);
	assert.equal((await post("save", { set: { Timeout: "45" } })).ok, true);
	assert.equal(JSON.parse(stash.store.get("SiriLLMSettings")).Timeout, "45");
	assert.equal((await post("reset", {})).ok, true);
	const state = await post("state", {});
	assert.equal(stash.store.get("SiriLLMSettings"), "");
	assert.equal(state.ok, true);
	assert.equal(state.values.Timeout, "60");
});

test("Stash：配置没填好时提示去覆写参数或设置面板补；本地响应还是 { response }", async () => {
	const stash = createStash();
	const out = await run(stash, "SiriLLM.request.js", { body: ask });
	assert.equal(out.response.status, 200);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "还没配置好\n原因：接口地址（BaseURL）没填，或不是以 http:// 或 https:// 开头。\n处理：请在 Stash 的覆写参数里补上，或在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。");
});

test("Stash：覆写参数——$argument 是 JSON 文本、开关是 true / false，请求走通；关掉对话就原样放行", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自 Stash 的回答")));
	t.after(() => up.close());
	const stash = createStash();
	const values = { ...defaultSettings(up), ImageProvider: "off", MaxTokens: "", Timeout: "60", EnableChat: true, EnableCompose: true, EnableVision: true, EnableAccount: true, LogLevel: "WARN" };
	const out = await run(stash, "SiriLLM.request.js", { body: ask, argument: stashArgument(values) });
	assert.equal(out.response.status, 200);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自 Stash 的回答");
	assert.equal(up.requests[0].headers.authorization, "Bearer k");

	const off = await run(stash, "SiriLLM.request.js", { body: ask, argument: stashArgument({ ...values, EnableChat: false }) });
	assert.equal(JSON.stringify(off), "{}", "关掉的原样放行");
	assert.equal(up.requests.length, 1, "放行时不再请求你的模型");
});

test("Stash：设置面板里存下的设置盖过覆写参数，清掉之后回到覆写参数", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("好")));
	t.after(() => up.close());
	const stash = createStash();
	const argument = stashArgument({ ...defaultSettings(up), Model: "from-params" });
	await run(stash, "SiriLLM.request.js", { body: ask, argument });
	saveSettings(stash, { Model: "from-panel" });
	await run(stash, "SiriLLM.request.js", { body: ask, argument });
	stash.store.set("SiriLLMSettings", "");
	await run(stash, "SiriLLM.request.js", { body: ask, argument });
	assert.deepEqual(up.requests.map(request => request.body.model), ["from-params", "from-panel", "from-params"]);
});

test("Stash：值里有引号、换行、& = 和 ${args.x} 字样也原样收到", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("好")));
	t.after(() => up.close());
	const stash = createStash();
	const system = '回答要"简短"\n不要用 & = % + 这些字符\\，也别展开 ${args.ApiKey}';
	await run(stash, "SiriLLM.request.js", { body: ask, argument: stashArgument({ ...defaultSettings(up), SystemPrompt: system }) });
	assert.ok(up.requests[0].body.messages[0].content.startsWith(`${system}\n`));
});

test("Stash：首页磁贴和设置面板也读覆写参数，面板里没存过的项显示覆写参数里的值", async () => {
	const stash = createStash();
	const argument = stashArgument({ BaseURL: "http://127.0.0.1:9/v1", Model: "m", ApiKey: "k", EnableCompose: false });
	const tile = await run(stash, "SiriLLM.panel.js", { argument });
	assert.match(tile.content, /对话 {2}默认配置 · m/);

	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(stash, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET", argument });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const state = JSON.parse((await run(stash, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}api/state`, headers: { "x-siri-token": token, "sec-fetch-site": "same-origin" }, body: "{}", argument })).response.body);
	assert.equal(state.values.Model, "m");
	assert.equal(state.values.EnableCompose, "0", "开关的 false 变成 0");
	assert.deepEqual(state.saved, [], "覆写参数不算面板存下的设置");
});

test("Stash：没被代入的参数模板当作没有参数，设置面板里的设置照常生效", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自面板设置的回答")));
	t.after(() => up.close());
	const template = '{"BaseURL":${args.BaseURL|json},"EnableChat":${args.EnableChat|json}}';
	const stash = createStash();
	const broken = await run(stash, "SiriLLM.request.js", { body: ask, argument: template });
	assert.match(joinDeltas(parseFrames(broken.response.body)).json.content, /接口地址（BaseURL）没填/);
	saveSettings(stash, defaultSettings(up));
	const out = await run(stash, "SiriLLM.request.js", { body: ask, argument: template });
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自面板设置的回答");
});

test("Stash：首页磁贴拿到的是 title / content / backgroundColor / icon，颜色和图标跟着状态", async () => {
	const stash = createStash();
	const broken = await run(stash, "SiriLLM.panel.js", {});
	assert.deepEqual([broken.title, broken.backgroundColor, broken.icon, "style" in broken], ["Siri 大模型", "#FF453A", "xmark.circle", false]);
	assert.match(broken.content, /提示 {2}接口地址/);

	saveSettings(stash, { BaseURL: "http://127.0.0.1:9/v1", Model: "m", ApiKey: "k" });
	const ready = await run(stash, "SiriLLM.panel.js", {});
	assert.deepEqual([ready.backgroundColor, ready.icon, "style" in ready], ["#636366", "waveform", false]);
	assert.match(ready.content, /对话 {2}默认配置 · m/);
});

test("设置面板页面带着 Stash 的名字", async () => {
	const stash = createStash();
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(stash, "SiriLLM.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const page = await run(stash, "SiriLLM.web.js", { url: `${origin}${PANEL_PATH}?t=${token}`, method: "GET" });
	assert.ok(page.response.body.includes('"app":"Stash"'));
});

test("画图成功后图片放得进 Stash 的存储（超过 5 张时旧图被写成空串）", async t => {
	const png = fakePng(100, 100, 200);
	const up = await startFakeProvider({
		chat: () => ({ body: toolCall({ prompt: "p", caption: "图" }) }),
		image: () => ({ body: { data: [{ b64_json: bytesToBase64(png) }] } }),
	});
	t.after(() => up.close());
	const stash = createStash();
	saveSettings(stash, { ...defaultSettings(up), ImageProvider: "default", ImageModel: "img" });
	for (let i = 0; i < 7; i++) await run(stash, "SiriLLM.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: `嘿Siri让千问画图${i}` }])) });
	const keys = [...stash.store.keys()].filter(key => key.startsWith("SiriLLMImage_"));
	const live = keys.filter(key => stash.store.get(key) !== "");
	assert.equal(live.length, 5, "Stash 只留最新的 5 张");
	assert.equal(keys.length, 7, "Stash 上旧的被写成空串");
});
