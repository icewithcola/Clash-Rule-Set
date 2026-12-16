import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_ACCOUNT_TEXT, IMAGE_PROVIDERS, TIMEOUT, defaultSystemPrompt, maskKey, normalizeRelayURL, parseArgument, resolveConfig, resolveImageConfig } from "../src/config.mjs";
import { DEFAULT_COMPOSE_PROMPT } from "../src/compose.mjs";
import { DEFAULT_VISION_PROMPT } from "../src/vision.mjs";
import { resolveProviderName } from "../src/providers.mjs";
import { argString } from "./helpers.mjs";

test("parseArgument：值里可以放 & = % + 这些字符，不会被截断", () => {
	const system = "回答不要超过100%，1+1=2 & 别的";
	const args = parseArgument(argString({ BaseURL: "https://example.com/v1", ApiKey: "sk-abc==", Model: "gpt-4o", SystemPrompt: system, LogLevel: "INFO" }));
	assert.equal(args.BaseURL, "https://example.com/v1");
	assert.equal(args.ApiKey, "sk-abc==");
	assert.equal(args.Model, "gpt-4o");
	assert.equal(args.SystemPrompt, system);
	assert.equal(args.LogLevel, "INFO");
});

test("parseArgument：空值、把默认值引号带进来的 \"\"值\"\" 写法、未替换的占位符", () => {
	const args = parseArgument('A=""""&B=""default""&C="{{{C}}}"&D="  带空格  "&E=""');
	assert.equal(args.A, "");
	assert.equal(args.E, "");
	assert.equal(args.B, "default");
	assert.equal(args.C, "");
	assert.equal(args.D, "带空格");
});

test("parseArgument：账号名模板里的单层花括号和中点不会被当成占位符", () => {
	assert.equal(parseArgument(argString({ AccountText: "{provider} · {model}" })).AccountText, "{provider} · {model}");
});

test("parseArgument：没有引号的写法、对象形式、空输入", () => {
	assert.deepEqual(parseArgument("BaseURL=https://a.com/v1&ApiKey=abc"), { BaseURL: "https://a.com/v1", ApiKey: "abc" });
	assert.deepEqual(parseArgument({ Model: "gpt-4o", n: 5, x: null }), { Model: "gpt-4o", n: "5", x: "" });
	assert.deepEqual(parseArgument(undefined), {});
	assert.deepEqual(parseArgument(""), {});
	assert.deepEqual(parseArgument({ on: true, off: false }), { on: "1", off: "0" }, "对象里的开关变成 1 / 0");
});

test("parseArgument：Stash 的 JSON 文本——字符串原样，开关 true / false 变成 1 / 0，数字变文字，null 变空", () => {
	const text = '{"BaseURL":"https://a.com/v1","ApiKey":"a=b&c","EnableChat":true,"EnableVision":false,"MaxTokens":"","Timeout":60,"Policy":null}';
	assert.deepEqual(parseArgument(text), { BaseURL: "https://a.com/v1", ApiKey: "a=b&c", EnableChat: "1", EnableVision: "0", MaxTokens: "", Timeout: "60", Policy: "" });
	assert.equal(parseArgument('  {"A":"前面有空白"}').A, "前面有空白");
	assert.equal(parseArgument('{"S":"引号 \\" 换行\\n 反斜杠 \\\\ 花括号 {{{X}}} 后面"}').S, '引号 " 换行\n 反斜杠 \\ 花括号 {{{X}}} 后面');
	assert.equal(parseArgument('{"S":"{{{S}}}"}').S, "", "未替换的占位符照旧当作空");
});

test("parseArgument：Stash 没把参数代进去（模板原样留着）、JSON 不完整、不是对象，都当作没有参数", () => {
	assert.deepEqual(parseArgument('{"BaseURL":${args.BaseURL|json},"EnableChat":${args.EnableChat|json}}'), {});
	assert.deepEqual(parseArgument('{"Model":"gpt-4o"'), {});
	assert.deepEqual(parseArgument('{"ApiKey":"a=b&c=d"'), {}, "解不开的 JSON 里有 = 和 & 也不当成 a=1&b=2 去拆");
	assert.deepEqual(parseArgument("{}"), {});
	assert.deepEqual(parseArgument("[1,2]"), {});
	assert.deepEqual(parseArgument("null"), {});
});

test("resolveProviderName：别名与不区分大小写，原型链名称不能蒙混", () => {
	assert.equal(resolveProviderName(" default "), "default");
	assert.equal(resolveProviderName("OpenAI"), "default");
	assert.equal(resolveProviderName("relay"), "default");
	assert.equal(resolveProviderName("custom"), "default");
	assert.equal(resolveProviderName("默认"), "default");
	assert.equal(resolveProviderName("中转"), "default");
	assert.equal(resolveProviderName("constructor"), null);
	assert.equal(resolveProviderName("unknown"), null);
});

test("resolveConfig：默认配置需要填接口地址和模型名，密钥可选（Bearer 前缀会去掉）", () => {
	const noUrl = resolveConfig({ Model: "gpt-4o" });
	assert.equal(noUrl.ok, false);
	assert.match(noUrl.error, /BaseURL/);

	const noModel = resolveConfig({ BaseURL: "https://api.example.com/v1" });
	assert.equal(noModel.ok, false);
	assert.match(noModel.error, /Model/);

	const cfg = resolveConfig({ BaseURL: "https://api.example.com", ApiKey: "Bearer sk-123", Model: "gpt-4o" });
	assert.equal(cfg.ok, true);
	assert.deepEqual([cfg.provider, cfg.label, cfg.format, cfg.baseURL, cfg.key, cfg.model, cfg.vision, cfg.site], ["default", "默认配置", "openai", "https://api.example.com/v1", "sk-123", "gpt-4o", true, "https://api.example.com"]);
	assert.equal(cfg.system, defaultSystemPrompt(false));
	assert.equal(cfg.timeout, 60);
	assert.equal(cfg.maxTokens, undefined);
	assert.equal(cfg.policy, undefined);
	assert.equal(cfg.image, null);
	assert.equal(cfg.accountText, DEFAULT_ACCOUNT_TEXT);
});

test("resolveConfig：Provider 填错时给出提示", () => {
	const bad = resolveConfig({ Provider: "bard" });
	assert.equal(bad.ok, false);
	assert.match(bad.error, /bard/);
});

test("resolveConfig：接口地址规范化、可以不填密钥、非 http(s) 报错", () => {
	assert.equal(resolveConfig({ BaseURL: "https://api.example.com", Model: "m" }).baseURL, "https://api.example.com/v1");
	assert.equal(resolveConfig({ BaseURL: "https://api.example.com/", Model: "m" }).baseURL, "https://api.example.com/v1");
	assert.equal(resolveConfig({ BaseURL: "http://1.2.3.4:3100/v1/", Model: "m" }).baseURL, "http://1.2.3.4:3100/v1");
	assert.equal(resolveConfig({ BaseURL: "https://x.com/api/paas/v4", Model: "m" }).baseURL, "https://x.com/api/paas/v4");

	const noKey = resolveConfig({ BaseURL: "https://api.example.com/v1", Model: "gpt-4o" });
	assert.deepEqual([noKey.ok, noKey.key, noKey.format, noKey.site], [true, "", "openai", "https://api.example.com"]);

	assert.match(resolveConfig({ BaseURL: "example.com/v1", Model: "m" }).error, /http/);
});

test("resolveConfig：超时限定在 10~110 秒，MaxTokens / Policy / SystemPrompt / AccountText", () => {
	const base = { BaseURL: "https://api.example.com/v1", Model: "gpt-4o" };
	assert.equal(resolveConfig({ ...base, Timeout: "5" }).timeout, 10);
	assert.equal(resolveConfig({ ...base, Timeout: "999" }).timeout, 110);
	assert.equal(resolveConfig({ ...base, Timeout: "abc" }).timeout, 60);
	assert.equal(resolveConfig({ ...base, Timeout: "90" }).timeout, 90);
	assert.equal(resolveConfig({ ...base, MaxTokens: "2048" }).maxTokens, 2048);
	assert.equal(resolveConfig({ ...base, MaxTokens: "-5" }).maxTokens, undefined);
	assert.equal(resolveConfig({ ...base, Policy: "我的节点" }).policy, "我的节点");
	assert.equal(resolveConfig({ ...base, SystemPrompt: "只说中文" }).system, "只说中文");
	assert.equal(resolveConfig({ ...base, AccountText: "{provider}" }).accountText, "{provider}");
});

test("画图配置：留空或 off 就是不画；default 复用默认配置的接口地址和密钥，模型名必填", () => {
	const chat = { BaseURL: "https://img.example.com", ApiKey: "k-img", Model: "gpt-4o" };
	assert.equal(resolveConfig(chat).image, null);
	assert.equal(resolveConfig({ ...chat, ImageProvider: "off" }).image, null);

	const ok = resolveConfig({ ...chat, ImageProvider: "default", ImageModel: "flux" }).image;
	assert.deepEqual([ok.ok, ok.provider, ok.baseURL, ok.key, ok.model, ok.extra], [true, "default", "https://img.example.com/v1", "k-img", "flux", {}]);
	assert.match(resolveConfig({ ...chat, ImageProvider: "default" }).image.error, /ImageModel/);
	assert.match(resolveImageConfig({ ImageProvider: "default", ImageModel: "flux" }).error, /BaseURL/);
	assert.match(resolveImageConfig({ BaseURL: "https://img.example.com", ImageProvider: "default" }).error, /ImageModel/);
});

test("画图配置有问题时不影响对话，只在 image 里说明原因", () => {
	const chat = { BaseURL: "https://api.example.com/v1", Model: "gpt-4o" };
	const noModel = resolveConfig({ ...chat, ImageProvider: "default" });
	assert.equal(noModel.ok, true);
	assert.deepEqual([noModel.image.ok, noModel.image.label], [false, "默认配置"]);
	assert.match(noModel.image.error, /ImageModel/);

	const unknown = resolveConfig({ ...chat, ImageProvider: "claude" }).image;
	assert.equal(unknown.ok, false);
	assert.match(unknown.error, /claude/);
	assert.match(unknown.error, /off、default/);
});

test("内置系统提示词：只有画图配好了才会要求模型调用画图工具；视频一律说明做不了", () => {
	const canDraw = defaultSystemPrompt(true);
	const cannot = defaultSystemPrompt(false);
	assert.match(canDraw, /generate_image/);
	assert.doesNotMatch(cannot, /generate_image/);
	assert.match(cannot, /不能直接画图/);
	for (const prompt of [canDraw, cannot]) {
		assert.match(prompt, /视频/);
		assert.match(prompt, /不要使用 emoji/);
	}
	const base = { BaseURL: "https://api.example.com/v1", Model: "gpt-4o" };
	assert.equal(resolveConfig({ ...base, ImageProvider: "default", ImageModel: "img" }).system, canDraw);
	assert.equal(resolveConfig({ ...base, ImageProvider: "default" }).system, cannot, "画图没配好时按不能画图处理");
});

test("maskKey：只露出头尾，太短就不露", () => {
	assert.equal(maskKey("xai-abcdefghijklmnop"), "xai-…mnop");
	assert.equal(maskKey("short"), "已填写");
});

test("内置系统提示词说明了「问千问」「让千问」只是唤起方式，不是要模型去问别人", () => {
	for (const canDraw of [true, false]) assert.match(defaultSystemPrompt(canDraw), /问千问.*这只是唤起方式/);
});

test("内置系统提示词要求日期、星期、时间类的问题以「当前时间」为准", () => {
	for (const canDraw of [true, false]) assert.match(defaultSystemPrompt(canDraw), /以系统提示最后给出的「当前时间」为准/);
});

test("resolveImageConfig：只看绘图配置，对话配置没配好也能得到结果；off 或留空是 null", () => {
	assert.equal(resolveImageConfig({}), null);
	assert.equal(resolveImageConfig({ ImageProvider: "" }), null);
	assert.equal(resolveImageConfig({ ImageProvider: "off" }), null);
	assert.deepEqual(
		resolveImageConfig({ ImageProvider: "default", BaseURL: "https://a.com", ApiKey: "sk-abcdefghijkl", ImageModel: "flux" }),
		resolveConfig({ BaseURL: "https://a.com", ApiKey: "sk-abcdefghijkl", Model: "m", ImageProvider: "default", ImageModel: "flux" }).image,
	);
	assert.match(resolveImageConfig({ ImageProvider: "claude" }).error, /ImageProvider 填得不对/);
	// 对话模型没填时 resolveConfig 拿不到 image，这个函数可以
	const args = { ImageProvider: "default", BaseURL: "https://a.com", ImageModel: "i" };
	assert.equal(resolveConfig(args).image, undefined);
	assert.equal(resolveImageConfig(args).ok, true);
});

test("normalizeRelayURL、TIMEOUT、IMAGE_PROVIDERS：设置面板的校验规则和配置共用同一份", () => {
	assert.equal(normalizeRelayURL("https://a.com/"), "https://a.com/v1");
	assert.equal(normalizeRelayURL("https://a.com/v1/"), "https://a.com/v1");
	assert.equal(normalizeRelayURL("a.com"), "");
	assert.deepEqual(TIMEOUT, { default: 60, min: 10, max: 110 });
	assert.deepEqual(IMAGE_PROVIDERS, ["default"]);
});

test("创作提示词：不填用内置的，填了用填的；和对话的系统提示词互不影响", () => {
	const base = { BaseURL: "https://a.com/v1", Model: "m" };
	assert.equal(resolveConfig(base).composePrompt, DEFAULT_COMPOSE_PROMPT);
	assert.equal(resolveConfig({ ...base, ComposePrompt: "" }).composePrompt, DEFAULT_COMPOSE_PROMPT);
	assert.equal(resolveConfig({ ...base, ComposePrompt: "你是写文言文的先生。" }).composePrompt, "你是写文言文的先生。");

	const onlySystem = resolveConfig({ ...base, SystemPrompt: "对话提示词" });
	assert.deepEqual([onlySystem.system, onlySystem.composePrompt], ["对话提示词", DEFAULT_COMPOSE_PROMPT]);
	const onlyCompose = resolveConfig({ ...base, ComposePrompt: "创作提示词" });
	assert.deepEqual([onlyCompose.system, onlyCompose.composePrompt], [defaultSystemPrompt(false), "创作提示词"]);
});

test("创作提示词：从模块参数里读出来，引号包着、两端有空白也行", () => {
	const args = parseArgument(argString({ BaseURL: "https://a.com/v1", Model: "m", ComposePrompt: "  你是写手，写短一点 & 别啰嗦  " }));
	assert.equal(resolveConfig(args).composePrompt, "你是写手，写短一点 & 别啰嗦");
});

test("视觉智能提示词：不填用内置的，填了用填的；和对话、创作的提示词互不影响", () => {
	const base = { BaseURL: "https://a.com/v1", Model: "m" };
	assert.equal(resolveConfig(base).visionPrompt, DEFAULT_VISION_PROMPT);
	assert.equal(resolveConfig({ ...base, VisionPrompt: "" }).visionPrompt, DEFAULT_VISION_PROMPT);
	const custom = resolveConfig({ ...base, VisionPrompt: "你是识图专家" });
	assert.deepEqual([custom.visionPrompt, custom.system, custom.composePrompt], ["你是识图专家", defaultSystemPrompt(false), DEFAULT_COMPOSE_PROMPT]);
	const other = resolveConfig({ ...base, SystemPrompt: "S", ComposePrompt: "C" });
	assert.equal(other.visionPrompt, DEFAULT_VISION_PROMPT);
});
