import { DEFAULT_COMPOSE_PROMPT } from "./compose.mjs";
import { customProviderId, parseProviderId, readCustom, resolveCustom } from "./custom.mjs";
import { DEFAULT_VISION_PROMPT } from "./vision.mjs";
import { DEFAULT_PROVIDER, PROVIDERS, resolveProviderName } from "./providers.mjs";
import { normalizeRelayURL } from "./urls.mjs";

export { normalizeRelayURL };

/** 内置系统提示词的几个片段（Siri 请求本身不带提示词，人设在千问服务端） */
const PROMPT_BASE = ["你是 iPhone 上 Siri 背后的智能助手。用户用什么语言提问就用什么语言回答，直接给出结果，不要寒暄和自我介绍。", "回答排版简洁，不要使用 emoji。", "写作类请求（小说、文章、文案等）直接写出完整内容，不要先反问需求。"];
const PROMPT_TRIGGER = "用户是对 Siri 说「问千问」「让千问……」「帮我问千问……」这类话来唤起你的。这只是唤起方式，请忽略这些说法，直接回答问题本身，不要说你没法向千问提问。";
const PROMPT_TIME = "回答日期、星期、时间、节日、农历之类的问题时，以系统提示最后给出的「当前时间」为准，那是用户手机上的时间。";
const PROMPT_DRAW = "用户要求画图、生成图片、换一张图时，调用 generate_image 工具。";
const PROMPT_NO_DRAW = "你不能直接画图。用户要求画图时，如实说明，并给一段可以交给绘图工具的提示词。";
const PROMPT_VIDEO = "用户要求生成视频时，说明目前无法生成视频，并给一段可以交给视频工具的提示词。";
const PROMPT_IMAGE_NOTICE = "如果用户消息里出现「[图片：…]」这样的占位说明，说明你看不到图片，请如实告诉用户，不要编造图片内容。";

/**
 * 生成内置系统提示词。
 * @param {boolean} canDraw 是否配置了画图
 * @returns {string} 提示词
 */
export const defaultSystemPrompt = canDraw => [...PROMPT_BASE, PROMPT_TRIGGER, PROMPT_TIME, canDraw ? PROMPT_DRAW : PROMPT_NO_DRAW, PROMPT_VIDEO, PROMPT_IMAGE_NOTICE].join("\n");

/** 账号名默认显示什么：模型名 */
export const DEFAULT_ACCOUNT_TEXT = "{model}";

/** 等待模型的时间（秒）：默认值与允许范围。上限要小于覆写里脚本自身的超时（120 秒） */
export const TIMEOUT = { default: 60, min: 10, max: 110 };

/**
 * Key="值" 格式的兜底解析器（主要供单元测试使用；Stash 使用 JSON 文本传入 $argument）。
 */
const PAIR = /(?:^|&)([A-Za-z_][A-Za-z0-9_]*)="([\s\S]*?)"(?=&[A-Za-z_][A-Za-z0-9_]*="|$)/g;

/**
 * 清理一个参数值：去掉首尾空白，剥掉最外层的一对引号，未替换的 {{{占位符}}} 当作空。
 * @param {unknown} value 原始值
 * @returns {string} 清理后的字符串
 */
const clean = value => {
	const text = String(value ?? "")
		.trim()
		.replace(/^"([\s\S]*)"$/, "$1")
		.trim();
	return /^\{\{\{.*\}\}\}$/.test(text) ? "" : text;
};

/** 对象形式的参数：值清理成文字，开关的 true / false 变成 1 / 0 */
const fromObject = object => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, clean(typeof value === "boolean" ? Number(value) : value)]));

/** Stash 把参数打成 JSON 文本：{"BaseURL":"...","EnableChat":true,…}；不是 JSON 对象返回 null */
function jsonObject(text) {
	if (!text.trimStart().startsWith("{")) return null;
	try {
		const value = JSON.parse(text);
		return value && typeof value === "object" && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}

/**
 * 解析脚本收到的 `$argument`。
 * @param {string|Record<string, unknown>|undefined} raw Stash 传来的 JSON 文本或对象形式
 * @returns {Record<string, string>} 参数名 → 值
 */
export function parseArgument(raw) {
	if (raw && typeof raw === "object") return fromObject(raw);
	const text = typeof raw === "string" ? raw : "";
	const json = jsonObject(text);
	if (json) return fromObject(json);
	const result = {};
	for (const match of text.matchAll(PAIR)) result[match[1]] = clean(match[2]);
	if (text && Object.keys(result).length === 0 && !text.trimStart().startsWith("{")) {
		for (const part of text.split("&")) {
			const index = part.indexOf("=");
			if (index > 0) result[part.slice(0, index).trim()] = clean(part.slice(index + 1));
		}
	}
	return result;
}

/** 能画图的内置配置名（自定义 OpenAI 兼容服务商也都可以画图） */
export const IMAGE_PROVIDERS = Object.keys(PROVIDERS);

/**
 * 整理画图配置。画图可以复用默认配置的地址和密钥，或指定某个自定义服务商。
 * @param {Record<string, string>} args 参数
 * @returns {null|{ok:true,provider:string,label:string,baseURL:string,key:string,model:string,extra:object,userAgent?:string,headers?:object}|{ok:false,error:string}} null 表示没开画图
 */
function resolveImage(args) {
	const text = key => args[key] ?? "";
	const raw = text("ImageProvider").trim();
	if (!raw || raw.toLowerCase() === "off") return null;
	const name = resolveProviderName(raw);
	if (!name) return { ok: false, error: `ImageProvider 填得不对（${raw}）。可以填：off、default 或 custom:<编号>。` };
	const customId = parseProviderId(name);
	if (customId) return resolveCustomImage(args, customId);

	const preset = PROVIDERS.default;
	const model = text("ImageModel");
	const key = text("ApiKey").replace(/^Bearer\s+/i, "");
	const baseURL = normalizeRelayURL(text("BaseURL"));
	const failed = error => ({ ok: false, error, label: preset.label });
	if (!baseURL) return failed("画图用的接口地址（BaseURL）没填，或不是以 http:// 或 https:// 开头。");
	if (!model) return failed("画图的模型名称（ImageModel）没填。");
	return { ok: true, provider: "default", label: preset.label, baseURL, key, model, extra: {} };
}

/**
 * 用自定义服务商画图：地址、密钥、请求头用它自己的，模型名取 ImageModel。
 * @param {Record<string, string>} args 参数
 * @param {string} id 自定义服务商的编号
 * @returns {{ok:true,provider:string,label:string,baseURL:string,key:string,model:string,extra:object,userAgent?:string,headers?:object}|{ok:false,error:string,label:string}} 画图配置
 */
function resolveCustomImage(args, id) {
	const profile = readCustom(args, id);
	const failed = error => ({ ok: false, error, label: profile.exists ? profile.name : "自定义服务商" });
	if (!profile.exists) return failed("画图用的自定义服务商找不到了，可能已经删掉了。请在设置面板的「模型」页重新选。");
	const baseURL = normalizeRelayURL(profile.url);
	if (!baseURL) return failed(`${profile.name} 的地址没填，或不是以 http:// 或 https:// 开头。`);
	const model = (args.ImageModel ?? "").trim();
	if (!model) return failed("画图的模型名称（ImageModel）没填。");
	return {
		ok: true,
		provider: customProviderId(id),
		label: profile.name,
		baseURL,
		key: profile.key,
		model,
		extra: {},
		...(profile.userAgent && { userAgent: profile.userAgent }),
		...(Object.keys(profile.headers).length > 0 && { headers: profile.headers }),
	};
}

/**
 * 只整理绘图配置，不要求对话配置完整。设置面板单独测试绘图、列出绘图模型时用。
 * @param {Record<string, string>} args 参数
 * @returns {ReturnType<typeof resolveImage>} 和 resolveConfig(args).image 一样：null 表示没开画图
 */
export const resolveImageConfig = args => resolveImage(args);

/**
 * 默认 OpenAI 兼容配置的地址、模型和密钥。
 * @param {(key: string) => string} text 读取参数
 * @returns {object} 成功时 { ok: true, ... }；失败时 { ok: false, error, provider, label, model }
 */
function resolveDefault(text) {
	const preset = PROVIDERS.default;
	const model = text("Model");
	const key = text("ApiKey").replace(/^Bearer\s+/i, "");
	const failed = error => ({ ok: false, error, provider: "default", label: preset.label, model });
	const baseURL = normalizeRelayURL(text("BaseURL"));
	if (!baseURL) return failed("接口地址（BaseURL）没填，或不是以 http:// 或 https:// 开头。");
	if (!model) return failed("模型名称（Model）没填。");
	return {
		ok: true,
		provider: "default",
		label: preset.label,
		format: "openai",
		baseURL,
		key,
		model,
		vision: true,
		site: /^https?:\/\/[^/]+/i.exec(baseURL)?.[0] ?? "",
		thirdParty: true,
	};
}

/**
 * 把参数整理成一份可直接用的配置。
 * @param {Record<string, string>} args parseArgument 的结果（再加上设置面板里保存的）
 * @returns {object} 成功时完整配置；失败时 { ok: false, error, provider?, label?, model? }
 */
export function resolveConfig(args) {
	const text = key => args[key] ?? "";
	const name = resolveProviderName(text("Provider") || DEFAULT_PROVIDER);
	if (!name) return { ok: false, error: `Provider 填得不对（${text("Provider")}）。` };

	const customId = parseProviderId(name);
	const base = customId ? resolveCustom(args, customId) : resolveDefault(text);
	if (!base.ok) return base;

	const image = resolveImage(args);
	const maxTokens = Number.parseInt(text("MaxTokens"), 10);
	return {
		...base,
		maxTokens: maxTokens > 0 ? maxTokens : undefined,
		timeout: Math.min(TIMEOUT.max, Math.max(TIMEOUT.min, Number.parseInt(text("Timeout"), 10) || TIMEOUT.default)),
		policy: text("Policy") || undefined,
		system: text("SystemPrompt") || defaultSystemPrompt(image?.ok === true),
		composePrompt: text("ComposePrompt") || DEFAULT_COMPOSE_PROMPT,
		visionPrompt: text("VisionPrompt") || DEFAULT_VISION_PROMPT,
		image,
		accountText: text("AccountText") || DEFAULT_ACCOUNT_TEXT,
	};
}

/**
 * 把密钥遮成 `sk-a…wxyz` 的样子，用于面板和日志。
 * @param {string} key 密钥
 * @returns {string} 遮蔽后的文本；太短时只说「已填写」
 */
export function maskKey(key) {
	return key.length > 12 ? `${key.slice(0, 4)}…${key.slice(-4)}` : "已填写";
}
