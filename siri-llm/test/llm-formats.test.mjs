import assert from "node:assert/strict";
import { test } from "node:test";
import { surge } from "./surge-global.mjs";
import { resolveConfig } from "../src/config.mjs";
import { USER_AGENT } from "../src/constants.mjs";
import { UpstreamError, apiRoot, authHeaders, buildRequest, callModel, imageRejected, mergeHeaders, parseResponse, requestHeaders, stripThinking } from "../src/llm.mjs";
import { reply, startUpstream } from "./helpers.mjs";

const text = t => ({ role: "user", parts: [{ type: "text", text: t }] });

/** 一份自定义服务商（编号 ab12cd），fields 是它的设置项，args 是别的参数 */
const custom = (fields = {}, args = {}) =>
	resolveConfig({
		Provider: "custom:ab12cd",
		CustomIds: "ab12cd",
		Custom_ab12cd_URL: "https://r.test/v1",
		Custom_ab12cd_Model: "m1",
		Custom_ab12cd_Key: "k1",
		...Object.fromEntries(Object.entries(fields).map(([field, value]) => [`Custom_ab12cd_${field}`, value])),
		...args,
	});

test("authHeaders：OpenAI 兼容用 Bearer；没有密钥就不带", () => {
	assert.deepEqual(authHeaders({ key: "k" }), { Authorization: "Bearer k" });
	assert.deepEqual(authHeaders({ key: "" }), {}, "没有密钥就不带认证头");
});

test("mergeHeaders：后面的覆盖前面的，名字不分大小写，不会同一个头出现两次；不改原对象", () => {
	const base = { "User-Agent": "A", Accept: "x", Authorization: "Bearer 1" };
	assert.deepEqual(mergeHeaders(base, { "user-agent": "B", "X-New": "1", authorization: "Bearer 2" }), { Accept: "x", "user-agent": "B", "X-New": "1", authorization: "Bearer 2" });
	assert.deepEqual(base, { "User-Agent": "A", Accept: "x", Authorization: "Bearer 1" });
	assert.deepEqual(mergeHeaders(base, undefined), base);
	assert.deepEqual(mergeHeaders(base, {}), base);
});

test("requestHeaders：默认带 Accept 和程序自己的 User-Agent；自定义服务商的 User-Agent、额外请求头盖在上面", () => {
	const plain = requestHeaders({ key: "k" });
	assert.deepEqual(plain, { Accept: "application/json", "User-Agent": USER_AGENT, Authorization: "Bearer k" });
	const cfg = custom({ UserAgent: "Claude-Code/1.0", Headers: "HTTP-Referer: https://x.test\nuser-agent: overridden\nAuthorization: Bearer own" });
	assert.equal(cfg.userAgent, "Claude-Code/1.0");
	const headers = requestHeaders(cfg, { "Content-Type": "application/json" });
	assert.equal(headers["Content-Type"], "application/json");
	assert.equal(headers["HTTP-Referer"], "https://x.test");
	assert.equal(Object.keys(headers).filter(name => name.toLowerCase() === "user-agent").length, 1, "User-Agent 只有一个");
	assert.equal(headers["user-agent"], "overridden", "额外请求头里写的最优先");
	assert.equal(headers.Authorization, "Bearer own");
	assert.equal(requestHeaders(custom({ UserAgent: "Claude-Code/1.0" }))["User-Agent"], "Claude-Code/1.0");
});

test("额外请求体参数：合并进请求体，同名的以用户填的为准", () => {
	const cfg = custom({ Body: '{"enable_thinking": false, "stream": true, "temperature": 0.2}' });
	const body = JSON.parse(buildRequest(cfg, "s", [text("a")]).body);
	assert.equal(body.enable_thinking, false);
	assert.equal(body.temperature, 0.2);
	assert.equal(body.model, "m1");
	assert.equal(body.stream, true, "用户的写法盖过默认值");
	assert.equal("enable_thinking" in JSON.parse(buildRequest(custom(), "s", [text("a")]).body), false, "没填就什么都不加");
});

test("buildRequest：自定义服务商的 User-Agent 和额外请求头都进了请求头；默认配置不受影响", () => {
	const cfg = custom({ UserAgent: "MyAgent/2", Headers: "X-Title: Siri LLM" });
	const req = buildRequest(cfg, "s", [text("a")]);
	assert.equal(req.headers["User-Agent"], "MyAgent/2");
	assert.equal(req.headers["X-Title"], "Siri LLM");
	const def = buildRequest(resolveConfig({ BaseURL: "https://api.example.com/v1", ApiKey: "k", Model: "m" }), "s", [text("a")]);
	assert.equal(def.headers["User-Agent"], USER_AGENT);
	assert.deepEqual(Object.keys(def.headers).sort(), ["Accept", "Authorization", "Content-Type", "User-Agent"]);
});

test("apiRoot：整条接口地址也能还原成前缀", () => {
	assert.equal(apiRoot("https://a.test/v1/chat/completions"), "https://a.test/v1");
	assert.equal(apiRoot("https://a.test/v1/chat/completions/"), "https://a.test/v1");
	assert.equal(apiRoot("https://a.test/v1"), "https://a.test/v1");
});

test("stripThinking：只去掉回答开头的思考（think / thinking / thought / reasoning），连着几段、前后空白、大小写都照顾到", () => {
	assert.equal(stripThinking("<think>先想想</think>\n\n你好"), "你好");
	assert.equal(stripThinking("  \n<think>\n多行\n思考\n</think>  答案"), "答案");
	assert.equal(stripThinking("<think>一</think><think>二</think>\n结论"), "结论");
	assert.equal(stripThinking("<THINK>大写</THINK>答案"), "答案");
	assert.equal(stripThinking("<thinking>x</thinking>答案"), "答案");
	assert.equal(stripThinking("<thought>x</thought>答案"), "答案");
	assert.equal(stripThinking("<reasoning>x</reasoning>答案"), "答案");
	assert.equal(stripThinking("<think>只有思考</think>"), "", "整段都是思考，剩下空的");
	assert.equal(stripThinking(""), "");
});

test("stripThinking：不是开头的不动；开头的标签没收尾（被截断）也不动；标签对不上不动；正文里讲到标签的句子不动", () => {
	assert.equal(stripThinking("答案是 <think>这个标签</think> 用来写思考。"), "答案是 <think>这个标签</think> 用来写思考。");
	assert.equal(stripThinking("<think>想</think>正文<think>注解</think>"), "正文<think>注解</think>", "只去开头那一段，后面的不动");
	assert.equal(stripThinking("<think>想到一半就断了"), "<think>想到一半就断了");
	assert.equal(stripThinking("<think>一</thinking>答案"), "<think>一</thinking>答案");
	assert.equal(stripThinking("用 <think> 标签包住思考"), "用 <think> 标签包住思考");
	assert.equal(stripThinking("普通回答\n\n<think>后面才出现</think>"), "普通回答\n\n<think>后面才出现</think>");
	assert.equal(stripThinking("<thinker>不是思考标签</thinker>你好"), "<thinker>不是思考标签</thinker>你好");
});

test("parseResponse：普通和流式拼出来的回答，开头的思考都会去掉；reasoning_content 字段本来就不读", () => {
	const think = "<think>用户在打招呼</think>\n\n你好！";
	assert.equal(parseResponse(200, JSON.stringify({ choices: [{ message: { content: think, reasoning_content: "另一份思考" } }] })).text, "你好！");
	assert.equal(parseResponse(200, JSON.stringify({ choices: [{ message: { content: "只有答案", reasoning_content: "思考不会混进来" } }] })).text, "只有答案");
	const sse = ["<think>想", "</think>\n\n", "你好"].map(piece => `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}`).join("\n\n");
	assert.equal(parseResponse(200, `${sse}\n\ndata: [DONE]\n\n`).text, "你好", "流式的是拼好以后再去掉，思考被分成几段也没关系");
});

test("imageRejected：400 / 415 / 422 且说到图片的才算；别的状态码、没说到图片的、不是上游错误都不算", () => {
	const err = (status, message) => new UpstreamError(message, status);
	for (const status of [400, 415, 422]) assert.equal(imageRejected(err(status, "上游返回：unknown variant `image_url`, expected `text`")), true, String(status));
	assert.equal(imageRejected(err(400, "This model does not support vision input")), true);
	assert.equal(imageRejected(err(400, "Invalid content type: multimodal inputs are not supported")), true);
	assert.equal(imageRejected(err(400, "该模型不支持图片输入")), true);
	assert.equal(imageRejected(err(400, "Invalid API key")), false);
	assert.equal(imageRejected(err(401, "image_url is invalid")), false);
	assert.equal(imageRejected(err(500, "image decode failed")), false);
	assert.equal(imageRejected(new UpstreamError("没有状态码的 image 错误")), false);
	assert.equal(imageRejected(new Error("image")), false);
	assert.equal(imageRejected("image"), false);
});

test("callModel：自定义服务商发到 /chat/completions，带上额外请求头和请求体参数，回答里开头的思考去掉", async t => {
	const up = await startUpstream((_, res) => reply(res, { choices: [{ message: { content: "<think>嗯</think>来自中转" } }] }));
	t.after(() => up.close());
	surge.reset();
	const cfg = custom({ URL: `${up.url}/v1`, Headers: "X-Title: Siri", Body: '{"reasoning_effort": "low"}', UserAgent: "UA/9" });
	assert.deepEqual(await callModel(cfg, [text("你好")]), { text: "来自中转", toolCalls: [] });
	const [request] = up.requests;
	assert.equal(request.url, "/v1/chat/completions");
	assert.equal(request.headers.authorization, "Bearer k1");
	assert.equal(request.headers["x-title"], "Siri");
	assert.equal(request.headers["user-agent"], "UA/9");
	assert.equal(request.body.reasoning_effort, "low");
	assert.equal(request.body.messages[1].content, "你好");
	assert.match(request.body.messages[0].content, /^你是 iPhone 上 Siri 背后的智能助手/);
});
