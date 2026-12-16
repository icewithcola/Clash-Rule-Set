import { IMAGE_PROVIDERS, TIMEOUT, normalizeRelayURL } from "./config.mjs";
import { MAX_CUSTOM, TOKEN_FIELDS, VISION_MODES, isCustomId, parseBody, parseCustomName, parseHeaders, parseProviderId } from "./custom.mjs";
import { FEATURES } from "./features.mjs";
import { resolveProviderName } from "./providers.mjs";

/**
 * 设置面板提交的值的校验规则。
 * 输入是用户填的文字，输出 { value }（整理后的值）或 { error }（给用户看的中文说明）。
 */

/** 各类内容允许的最大长度 */
const LIMIT = { key: 400, model: 200, url: 300, prompt: 8000, line: 200, name: 30 };
const LOG_LEVELS = ["OFF", "ERROR", "WARN", "INFO", "DEBUG", "ALL"];
/** 控制字符（包括换行和制表符） */
const CONTROL = /[\u0000-\u001f\u007f]/;

const ok = value => ({ value });
const fail = error => ({ error });

/**
 * 单行文字：去掉首尾空白，不许有换行和控制字符，限制长度。
 * @param {string} raw 用户填的文字
 * @param {string} label 这一项叫什么（用在说明里）
 * @param {number} max 最多多少个字
 * @returns {{value:string}|{error:string}} 整理后的值或错误说明
 */
function singleLine(raw, label, max) {
	const value = raw.trim();
	if (CONTROL.test(value)) return fail(`${label}里不能有换行或特殊字符。`);
	return value.length > max ? fail(`${label}太长了，最多 ${max} 个字。`) : ok(value);
}

/**
 * 密钥：只允许可见的英文字符和符号（不能有空格、中文），开头多带的 Bearer 会去掉。
 * @param {string} label 这一项叫什么
 * @returns {(raw: string) => {value:string}|{error:string}} 规则
 */
const secret = label => raw => {
	const line = singleLine(raw, label, LIMIT.key);
	if (line.error) return line;
	const value = line.value.replace(/^Bearer\s+/i, "");
	return /^[\x21-\x7e]*$/.test(value) ? ok(value) : fail(`${label}里有空格或中文，请检查是不是多复制了内容。`);
};

/**
 * 模型名称：单行，中间不能有空格。
 * @param {string} label 这一项叫什么
 * @returns {(raw: string) => {value:string}|{error:string}} 规则
 */
const model = label => raw => {
	const line = singleLine(raw, label, LIMIT.model);
	return line.error || !/\s/.test(line.value) ? line : fail(`${label}里不能有空格。`);
};

/**
 * 整数：留空表示不设；填了必须在范围内。
 * @param {string} label 这一项叫什么
 * @param {number} min 最小值
 * @param {number} max 最大值
 * @returns {(raw: string) => {value:string}|{error:string}} 规则
 */
const integer = (label, min, max) => raw => {
	const text = raw.trim();
	if (!text) return ok("");
	const number = /^\d{1,9}$/.test(text) ? Number(text) : Number.NaN;
	return number >= min && number <= max ? ok(String(number)) : fail(`${label}要填 ${min} 到 ${max} 之间的整数，或者留空。`);
};

const ON = ["1", "true", "on", "yes", "开", "打开", "开启", "启用"];
const OFF = ["0", "false", "off", "no", "关", "关闭", "禁用"];

/**
 * 开关：说「开」或「关」的各种写法都认，统一存成 1 / 0。
 * @param {string} raw 用户填的文字
 * @returns {{value:string}|{error:string}} 整理后的值或错误说明
 */
const toggle = raw => {
	const text = raw.trim().toLowerCase();
	if (ON.includes(text)) return ok("1");
	return OFF.includes(text) ? ok("0") : fail("开关只能填 1（打开）或 0（关闭）。");
};

const RULES = {
	Provider: raw => {
		if (!raw.trim()) return ok("");
		const name = resolveProviderName(raw);
		return name ? ok(name) : fail(`不认识的服务商：${raw.trim()}`);
	},
	BaseURL: raw => {
		const line = singleLine(raw, "接口地址", LIMIT.url);
		if (line.error || !line.value) return line;
		const url = normalizeRelayURL(line.value);
		return url && !/\s/.test(url) ? ok(url) : fail("接口地址要以 http:// 或 https:// 开头。");
	},
	ApiKey: secret("密钥"),
	Model: model("模型名称"),
	ImageProvider: raw => {
		const text = raw.trim().toLowerCase();
		if (!text || text === "off") return ok("off");
		const name = resolveProviderName(text);
		return name && (IMAGE_PROVIDERS.includes(name) || parseProviderId(name)) ? ok(name) : fail("绘图只支持：off（不画图）、default（默认配置）或自定义服务商。");
	},
	// 自定义服务商的编号清单（面板自己维护，没有对应的覆写参数）
	CustomIds: raw => {
		const ids = raw
			.split(",")
			.map(item => item.trim().toLowerCase())
			.filter(Boolean);
		const bad = ids.find(id => !isCustomId(id));
		if (bad) return fail(`自定义服务商的编号不对：${bad}`);
		const unique = [...new Set(ids)];
		return unique.length > MAX_CUSTOM ? fail(`最多添加 ${MAX_CUSTOM} 个自定义服务商。`) : ok(unique.join(","));
	},
	ImageModel: model("绘图的模型名称"),
	SystemPrompt: raw => {
		const value = raw
			.replace(/\r\n?/g, "\n")
			.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
			.trim();
		return value.length > LIMIT.prompt ? fail(`系统提示词太长了，最多 ${LIMIT.prompt} 个字。`) : ok(value);
	},
	MaxTokens: integer("回答长度上限", 1, 1_000_000),
	Timeout: integer("最多等待的秒数", TIMEOUT.min, TIMEOUT.max),
	Policy: raw => singleLine(raw, "请求策略", LIMIT.line),
	AccountText: raw => singleLine(raw, "账号名格式", LIMIT.line),
	LogLevel: raw => {
		const level = raw.trim().toUpperCase();
		return !level || LOG_LEVELS.includes(level) ? ok(level) : fail(`日志等级只能选：${LOG_LEVELS.join("、")}。`);
	},
};
RULES.ComposePrompt = raw => {
	const out = RULES.SystemPrompt(raw);
	return out.error ? fail(out.error.replace("系统提示词", "创作提示词")) : out;
};
RULES.VisionPrompt = raw => {
	const out = RULES.SystemPrompt(raw);
	return out.error ? fail(out.error.replace("系统提示词", "视觉智能提示词")) : out;
};
for (const { arg } of FEATURES) RULES[arg] = toggle;

/**
 * 自定义服务商里每一项设置的规则（名字是 Custom_<编号>_<项>）。
 */
const CUSTOM_RULES = {
	Name: raw => singleLine(raw, "服务商名称", LIMIT.name),
	URL: raw => {
		const line = singleLine(raw, "服务商地址", LIMIT.url);
		if (line.error || !line.value) return line;
		return /^https?:\/\/[^/\s]+/i.test(line.value) && !/\s/.test(line.value) ? line : fail("服务商地址要以 http:// 或 https:// 开头。");
	},
	Key: secret("服务商的密钥"),
	Model: model("模型名称"),
	Vision: raw => {
		const text = raw.trim().toLowerCase();
		return !text || VISION_MODES.includes(text) ? ok(text) : fail("识图能力只能选：自动、能识图、不能识图。");
	},
	UserAgent: raw => {
		const line = singleLine(raw, "User-Agent", LIMIT.line);
		return line.error || /^[\x20-\x7e]*$/.test(line.value) ? line : fail("User-Agent 只能是英文和符号。");
	},
	Headers: raw => {
		const out = parseHeaders(raw);
		return out.ok ? ok(raw.replace(/\r\n?/g, "\n").trim()) : fail(out.error);
	},
	Body: raw => {
		const out = parseBody(raw);
		return out.ok ? ok(raw.trim()) : fail(out.error);
	},
	TokensField: raw => {
		const text = raw.trim();
		return !text || TOKEN_FIELDS.includes(text) ? ok(text) : fail("回答长度字段只能选 max_tokens 或 max_completion_tokens。");
	},
};

/**
 * 找一个设置项的规则：先看固定的几项，再看是不是某份自定义服务商的设置项。
 * @param {string} name 设置项名称
 * @returns {((raw: string) => {value:string}|{error:string})|undefined} 规则；不认识的设置项返回 undefined
 */
function ruleOf(name) {
	if (Object.hasOwn(RULES, name)) return RULES[name];
	const custom = parseCustomName(name);
	return custom ? CUSTOM_RULES[custom.field] : undefined;
}

/** 面板里可以保存的固定设置项 */
export const SETTING_NAMES = Object.freeze(Object.keys(RULES));

/**
 * 这个名字是不是面板能保存的设置项（固定的几项，或者自定义服务商的设置项）。
 * @param {string} name 设置项名称
 * @returns {boolean} 是否认识
 */
export const isSettingName = name => ruleOf(name) !== undefined;

/**
 * 校验并整理面板提交的一批设置。
 * @param {unknown} values 名称 → 用户填的文字
 * @returns {{values:Record<string,string>,errors:{name:string,error:string}[]}} 整理后的值；有任何错误时 errors 不为空
 */
export function normalizeValues(values) {
	const result = {};
	const errors = [];
	if (!values || typeof values !== "object" || Array.isArray(values)) return { values: result, errors: [{ name: "", error: "提交的内容格式不对。" }] };
	for (const [name, raw] of Object.entries(values)) {
		const rule = ruleOf(name);
		if (!rule) errors.push({ name, error: `不认识的设置项：${name}` });
		else if (typeof raw !== "string" && typeof raw !== "number") errors.push({ name, error: "填的内容不是文字。" });
		else {
			const out = rule(String(raw));
			if (out.error) errors.push({ name, error: out.error });
			else result[name] = out.value;
		}
	}
	return { values: result, errors };
}
