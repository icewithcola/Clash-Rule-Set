import assert from "node:assert/strict";
import { test } from "node:test";
import { setInput, surge } from "./surge-global.mjs";
import { accountId, describeAccount, renderAccountName, run } from "../src/account.mjs";
import { resolveConfig } from "../src/config.mjs";
import { argString } from "./helpers.mjs";

const ACCOUNT_URL = "https://oauth2-open.qianwen.com/gateway/oauth2/me";
const jwt = payload => `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;

async function ask({ args, headers = { authorization: `Bearer ${jwt({ sub: "1793813883774883824" })}` } }) {
	surge.done.length = 0;
	setInput({ url: ACCOUNT_URL, headers, argument: argString(args) });
	await run();
	assert.equal(surge.done.length, 1, "$done 必须恰好调用一次");
	const out = surge.done[0];
	return { out, json: out.response ? JSON.parse(out.response.body) : undefined };
}

test("accountId：从 JWT 的 sub 里取（请求头名称不区分大小写），取不到就用 0", () => {
	assert.equal(accountId({ Authorization: `Bearer ${jwt({ sub: "1793813883774883824" })}` }), "1793813883774883824");
	assert.equal(accountId({ authorization: `Bearer ${jwt({ sub: 42 })}` }), "42");
	assert.equal(accountId({ authorization: "Bearer not-a-jwt" }), "0");
	assert.equal(accountId({ authorization: `Bearer ${jwt({ aud: "x" })}` }), "0");
	assert.equal(accountId({}), "0");
	assert.equal(accountId(undefined), "0");
});

test("renderAccountName：按「 · 」分段，哪一段里有空的占位符，这一段整段不显示", () => {
	const values = { provider: "我的中转", model: "gpt-4o" };
	assert.equal(renderAccountName("{model}", values), "gpt-4o");
	assert.equal(renderAccountName("{provider} · {model}", values), "我的中转 · gpt-4o");
	assert.equal(renderAccountName("{provider} · {missing} · {model}", values), "我的中转 · gpt-4o");
	assert.equal(renderAccountName("{unknown}", values), "");
	assert.equal(renderAccountName("固定文字 · {model}", values), "固定文字 · gpt-4o");
});

test("账号信息：默认显示模型名；可以自定义文字；不会访问外网", async () => {
	surge.reset();
	assert.equal((await ask({ args: { BaseURL: "https://example.com/v1", Model: "m-1" } })).json.name, "m-1");
	assert.equal((await ask({ args: { BaseURL: "https://example.com/v1", Model: "m-1", AccountText: "{provider} · {model}" } })).json.name, "默认配置 · m-1");
	assert.equal(surge.calls.length, 0);
});

test("账号信息：配置没填好时显示「未配置」；请求头里没有 JWT 时 id 是 0", async () => {
	surge.reset();
	const { json } = await ask({ args: {}, headers: {} });
	assert.deepEqual(json, { id: "0", name: "默认配置 · 未配置" });
	assert.equal((await ask({ args: { Provider: "unknown" }, headers: {} })).json.name, "Siri 大模型 · 未配置");
});

test("describeAccount：配置好了按模板生成，模板算出来是空的就退回服务商名；没配好显示「未配置」", () => {
	const cfg = resolveConfig({ BaseURL: "https://example.com/v1", Model: "m-1" });
	assert.equal(describeAccount(cfg), "m-1");
	assert.equal(describeAccount({ ...cfg, accountText: "{unknown}" }), "默认配置");
	assert.equal(describeAccount(resolveConfig({})), "默认配置 · 未配置");
	assert.equal(describeAccount(resolveConfig({ Provider: "unknown" })), "Siri 大模型 · 未配置");
});

test("账号名脚本的开关：EnableAccount 为 0 时原样放行", async () => {
	surge.reset();
	const args = { BaseURL: "https://example.com/v1", Model: "m-1" };
	const off = await ask({ args: { ...args, EnableAccount: "0" } });
	assert.deepEqual(off.out, {}, "原样放行");
	assert.equal(surge.calls.length, 0);

	for (const value of [undefined, "", "1", "乱写"]) {
		const on = await ask({ args: value === undefined ? args : { ...args, EnableAccount: value } });
		assert.equal(on.json.name, "m-1", String(value));
	}
});
