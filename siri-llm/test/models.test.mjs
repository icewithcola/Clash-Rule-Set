import assert from "node:assert/strict";
import { test } from "node:test";
import { surge } from "./surge-global.mjs";
import { UpstreamError, apiRoot, authHeaders } from "../src/llm.mjs";
import { buildModelsRequest, isChatModel, listModels, parseModels } from "../src/models.mjs";
import { reply, startUpstream } from "./helpers.mjs";

test("apiRoot：去掉末尾的 /chat/completions 和多余的斜杠，其余原样", () => {
	assert.equal(apiRoot("https://api.example.com/v1"), "https://api.example.com/v1");
	assert.equal(apiRoot(" https://api.example.com/v1/ "), "https://api.example.com/v1");
	assert.equal(apiRoot("https://a.com/v1/chat/completions"), "https://a.com/v1");
	assert.equal(apiRoot("https://a.com/v1/chat/completions/"), "https://a.com/v1");
});

test("authHeaders：OpenAI 兼容格式用 Bearer；没有密钥就不带", () => {
	assert.deepEqual(authHeaders({ key: "k" }), { Authorization: "Bearer k" });
	assert.deepEqual(authHeaders({ key: "" }), {});
});

test("buildModelsRequest：GET {前缀}/models；填了完整接口地址也能找对前缀", () => {
	const req = buildModelsRequest({ baseURL: "https://api.example.com/v1", key: "sk-k" });
	assert.equal(req.url, "https://api.example.com/v1/models");
	assert.equal(req.headers.Authorization, "Bearer sk-k");
	assert.equal(req.headers.Accept, "application/json");
	assert.ok(req.headers["User-Agent"]);
	assert.ok(!("Content-Type" in req.headers), "GET 不带请求体，不需要 Content-Type");

	assert.equal(buildModelsRequest({ baseURL: "https://a.com/v1/chat/completions", key: "" }).url, "https://a.com/v1/models");
});

test("parseModels：{ data: [{ id }] }、{ models: [...] }、直接数组、纯文字数组都认", () => {
	assert.deepEqual(parseModels(200, JSON.stringify({ object: "list", data: [{ id: "gpt-5" }, { id: "gpt-4o" }] })), ["gpt-4o", "gpt-5"]);
	assert.deepEqual(parseModels(200, JSON.stringify({ models: [{ name: "m2" }, { name: "m1" }] })), ["m1", "m2"]);
	assert.deepEqual(parseModels(200, JSON.stringify([{ id: "b" }, "a"])), ["a", "b"]);
	assert.deepEqual(parseModels(200, JSON.stringify({ data: ["z", "y"] })), ["y", "z"]);
});

test("parseModels：去重、排序、去掉 models/ 前缀、最多 500 个", () => {
	assert.deepEqual(parseModels(200, JSON.stringify({ data: [{ id: "models/gemini-2.5-pro" }, { id: "gemini-2.5-pro" }, { id: "models/gemini-2.5-flash" }] })), ["gemini-2.5-flash", "gemini-2.5-pro"]);
	const many = { data: Array.from({ length: 800 }, (_, i) => ({ id: `m-${String(i).padStart(3, "0")}` })) };
	const models = parseModels(200, JSON.stringify(many));
	assert.equal(models.length, 500);
	assert.equal(models[0], "m-000");
});

test("parseModels：形状不对时给空列表而不是抛错；空 id、非文字的项被忽略", () => {
	for (const body of [{}, { data: "oops" }, { data: null }, { data: [] }, { data: [null, 5, {}, { id: "" }, { id: 7 }] }, "plain", 42]) {
		assert.deepEqual(parseModels(200, JSON.stringify(body)), [], JSON.stringify(body));
	}
});

test("parseModels：非 2xx、不是 JSON、上游报错都变成中文说明", () => {
	assert.throws(
		() => parseModels(401, JSON.stringify({ error: { message: "Invalid API key" } })),
		error => error instanceof UpstreamError && error.status === 401 && /上游返回 401：Invalid API key/.test(error.message),
	);
	assert.throws(() => parseModels(200, "<html>登录</html>"), /上游返回的不是 JSON：<html>登录<\/html>/);
	assert.throws(() => parseModels(200, JSON.stringify({ error: { message: "quota" } })), /上游报错：quota/);
	assert.throws(() => parseModels(200, "", "application/octet-stream"), /上游返回 200，但内容是空的（Content-Type: application\/octet-stream）/);
});

test("listModels：真的发一次 GET（带认证头、不带请求体），返回排好序的模型名；策略和超时照传", async t => {
	const up = await startUpstream((_, res) => reply(res, { data: [{ id: "model-b" }, { id: "model-a" }] }));
	t.after(() => up.close());
	surge.reset();
	const models = await listModels({ baseURL: `${up.url}/v1`, key: "sk-listing", policy: "MyProxy" }, { timeout: 9 });
	assert.deepEqual(models, ["model-a", "model-b"]);
	assert.equal(up.requests[0].method, "GET");
	assert.equal(up.requests[0].url, "/v1/models");
	assert.equal(up.requests[0].headers.authorization, "Bearer sk-listing");
	assert.equal(up.requests[0].body, null);
	assert.equal(surge.calls[0].policy, "MyProxy");
	assert.equal(surge.calls[0].timeout, 9);
});

test("listModels：上游报错、连不上，都抛出能直接给用户看的说明", async t => {
	const up = await startUpstream((_, res) => reply(res, { error: { message: "密钥无效" } }, 401));
	t.after(() => up.close());
	surge.reset();
	await assert.rejects(listModels({ baseURL: `${up.url}/v1`, key: "k" }), /上游返回 401：密钥无效/);
	await assert.rejects(listModels({ baseURL: "http://127.0.0.1:1/v1", key: "k" }), error => error instanceof UpstreamError && /^连不上模型服务：/.test(error.message));
});

test("isChatModel：画图和音视频嵌入模型不算对话模型，普通对话模型照常", () => {
	for (const id of ["gemini-nano-banana-3", "gemini-nano-banana-2.1", "nano-banana-pro-preview", "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-3-pro-image-preview", "gemini-2.5-flash-image", "gpt-image-2.6-flare", "grok-imagine-image-2.0", "imagen-4.0-generate-001"]) {
		assert.equal(isChatModel(id), false, id);
	}
	for (const id of ["gpt-4o", "gpt-5", "claude-sonnet-4", "deepseek-chat", "qwen-max"]) assert.equal(isChatModel(id), true, id);
});
