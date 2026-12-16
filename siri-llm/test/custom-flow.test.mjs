import assert from "node:assert/strict";
import { test } from "node:test";
import { setInput, surge } from "./surge-global.mjs";
import { bytesToBase64 } from "../src/bytes.mjs";
import { run } from "../src/main.mjs";
import { noVisionText } from "../src/vision.mjs";
import { AGENTS, argString, fakePng, joinDeltas, parseFrames, reply, siriBody, startFakeProvider, startUpstream, visionBody } from "./helpers.mjs";

/**
 * 自定义服务商的端到端测试：从 Siri 的请求进来，到发给假上游的请求、再到包成 Siri 事件的回答。
 */

const ID = "ab12cd";
const IMG = { type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJDRA==" } };
const ask = (text = "你好") => siriBody([{ type: "text", text }]);

/** 用某个假上游当自定义服务商的参数；fields 覆盖它的设置项 */
const customArgs = (up, fields = {}, extra = {}) => ({
	Provider: `custom:${ID}`,
	CustomIds: ID,
	Custom_ab12cd_Name: "我的服务",
	Custom_ab12cd_URL: up.url,
	Custom_ab12cd_Model: "m-1",
	Custom_ab12cd_Key: "k-123",
	...Object.fromEntries(Object.entries(fields).map(([field, value]) => [`Custom_${ID}_${field}`, value])),
	...extra,
});

/** 触发一次请求脚本，返回 $done 的参数与解析好的 Siri 响应 */
async function trigger({ args, headers, body = ask() }) {
	surge.done.length = 0;
	setInput({ body, argument: argString(args), headers });
	await run();
	assert.equal(surge.done.length, 1, "$done 必须恰好调用一次");
	assert.deepEqual(surge.blocked, [], "测试不能访问外网");
	const out = surge.done[0];
	if (!out.response) return { out };
	const frames = parseFrames(out.response.body);
	return { out, frames, ...joinDeltas(frames) };
}

const state = () => JSON.parse(surge.store.get("SiriLLM"));
const openaiReply = content => ({ choices: [{ message: { role: "assistant", content } }] });

test("自定义服务商（OpenAI 兼容）：Siri 的问话发到它的 /chat/completions，带上它的 User-Agent、额外请求头、额外请求体参数；回答里开头的思考去掉；状态里记的是它的名字", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("<think>用户在打招呼</think>\n\n你好，世界！")));
	t.after(() => up.close());
	surge.reset();
	const { json } = await trigger({ args: customArgs(up, { UserAgent: "UA/3", Headers: "X-Title: Siri", Body: '{"enable_thinking": false}' }) });
	assert.equal(json.content, "你好，世界！", "思考过程不会被 Siri 念出来");
	const [request] = up.requests;
	assert.equal(request.url, "/v1/chat/completions");
	assert.equal(request.headers.authorization, "Bearer k-123");
	assert.equal(request.headers["user-agent"], "UA/3");
	assert.equal(request.headers["x-title"], "Siri");
	assert.equal(request.body.enable_thinking, false);
	assert.equal(request.body.model, "m-1");
	assert.equal(state().last.provider, `custom:${ID}`);
	assert.equal(state().last.label, "我的服务");
	assert.equal(state().last.model, "m-1");
});

test("自定义服务商 + 自定义服务商画图：模型调用 generate_image 工具，脚本再去 /images/generations 画，Siri 收到图片", async t => {
	const up = await startFakeProvider({
		chat: () => ({ body: { choices: [{ message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "generate_image", arguments: JSON.stringify({ prompt: "a cat", caption: "一只猫" }) } }] } }] } }),
		image: () => ({ body: { data: [{ b64_json: bytesToBase64(fakePng(64, 64, 200)) }] } }),
	});
	t.after(() => up.close());
	surge.reset();
	const { frames } = await trigger({ args: customArgs(up, { Headers: "X-A: 1" }, { ImageProvider: `custom:${ID}`, ImageModel: "img-1" }), body: ask("画一只猫") });
	assert.ok(frames.some(frame => frame.event.endsWith("image_generator_call.images[].added")), "回答里有图片");
	const chat = up.requests.find(request => request.url === "/v1/chat/completions");
	assert.deepEqual(
		chat.body.tools.map(tool => [tool.type, tool.function.name]),
		[["function", "generate_image"]],
	);
	const draw = up.requests.find(request => request.url === "/v1/images/generations");
	assert.equal(draw.body.model, "img-1");
	assert.equal(draw.body.prompt, "a cat");
	assert.equal(draw.headers["x-a"], "1", "画图请求也带它的额外请求头");
	assert.equal(state().last.kind, "image");
});

test("自定义服务商：服务商说不支持工具时，去掉工具再问一次", async t => {
	let calls = 0;
	const up = await startUpstream((req, res) => {
		calls++;
		return req.body.tools ? reply(res, { error: { message: "tools are not supported for this model" } }, 400) : reply(res, openaiReply("不带工具的回答"));
	});
	t.after(() => up.close());
	surge.reset();
	const { json } = await trigger({ args: customArgs(up, {}, { ImageProvider: `custom:${ID}`, ImageModel: "img" }) });
	assert.equal(json.content, "不带工具的回答");
	assert.equal(calls, 2);
});

test("视觉智能 + 自定义服务商：识图能力设成「不能」就直接说明，不去问模型", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("不该被问到")));
	t.after(() => up.close());
	surge.reset();
	const { json } = await trigger({ args: customArgs(up, { Vision: "no" }), headers: { "user-agent": AGENTS.vision }, body: visionBody([IMG]) });
	assert.equal(json.content, noVisionText({ label: "我的服务", model: "m-1" }));
	assert.equal(up.requests.length, 0);
	assert.equal(state().ok ?? 0, 0);
	assert.equal(state().fail, 1);
});

test("视觉智能：服务商说图片有问题（模型不能识图）时，失败说明里多一行提示；别的错误没有这行", async t => {
	const hint = "提示：这个模型可能不能识图，请换一个能识图的模型。";
	const up = await startUpstream((req, res) => reply(res, { error: { message: req.url.includes("bad") ? "invalid api key" : "unknown variant `image_url`, expected `text`" } }, 400));
	t.after(() => up.close());
	surge.reset();
	const rejected = await trigger({ args: customArgs(up), headers: { "user-agent": AGENTS.vision }, body: visionBody([IMG]) });
	assert.match(rejected.json.content, /请求失败\n服务商：我的服务 · m-1\n原因：上游返回 400：unknown variant `image_url`/);
	assert.ok(rejected.json.content.endsWith(`\n${hint}`), rejected.json.content);

	const other = await trigger({ args: customArgs(up, { URL: `${up.url}/bad` }), headers: { "user-agent": AGENTS.vision }, body: visionBody([IMG]) });
	assert.match(other.json.content, /原因：上游返回 400：invalid api key/);
	assert.ok(!other.json.content.includes("提示："), "别的错误不加这行");

	const chat = await trigger({ args: customArgs(up), body: siriBody([{ type: "text", text: "这是什么" }, IMG]) });
	assert.ok(chat.json.content.endsWith(`\n${hint}`), "Siri 对话里带图片被拒绝也一样提示");
});

test("自定义服务商已经删掉（Provider 还指着它）：Siri 里显示原因，不会去访问任何地址", async () => {
	surge.reset();
	const { json } = await trigger({ args: { Provider: "custom:zzzzzz", CustomIds: ID } });
	assert.equal(json.content, "还没配置好\n原因：找不到这个自定义服务商，可能已经删掉了。请在设置面板的「模型」页重新选一家。\n处理：请在 Stash 的覆写参数里补上，或在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。");
});

test("默认配置不受自定义服务商影响：请求头里没有自定义服务商的东西", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("ok")));
	t.after(() => up.close());
	surge.reset();
	await trigger({ args: { BaseURL: `${up.url}/v1`, Model: "m", ApiKey: "k-1", ...customArgs(up, { UserAgent: "CustomUA/1", Headers: "X-Custom: 1" }), Provider: "default" } });
	assert.equal(up.requests[0].headers.authorization, "Bearer k-1");
	assert.equal(up.requests[0].headers["x-custom"], undefined);
	assert.equal(up.requests[0].headers["user-agent"], "SiriLLM/1.0 (Stash)");
});
