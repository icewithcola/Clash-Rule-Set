import { USER_AGENT } from "./constants.mjs";
import { fetch, wait } from "./deps.mjs";
import { headerOf } from "./headers.mjs";
import { log } from "./log.mjs";
import { describeNow } from "./now.mjs";

/** 模型服务返回的错误。message 是可以直接给用户看的中文，status 是 HTTP 状态码（网络层面的失败没有） */
export class UpstreamError extends Error {
	constructor(message, status) {
		super(message);
		this.name = "UpstreamError";
		this.status = status;
	}
}

/**
 * 判断这个错误是不是「模型 / 中转不支持工具调用」。是的话可以去掉工具再试一次。
 * 正则里的「工具」用 Unicode 转义写，保证打包后的脚本全是 ASCII。
 * @param {unknown} error 捕获到的错误
 * @returns {boolean} 是否应该改用不带工具的请求重试
 */
export const toolsRejected = error => error instanceof UpstreamError && [400, 404, 422].includes(error.status) && /tool|function|\u5de5\u5177/i.test(error.message);

/**
 * 判断这个错误是不是「模型不接受图片」。
 * 正则里的「图」用 Unicode 转义写，保证打包后的脚本全是 ASCII。
 * @param {unknown} error 捕获到的错误
 * @returns {boolean} 是不是图片被拒绝了
 */
export const imageRejected = error => error instanceof UpstreamError && [400, 415, 422].includes(error.status) && /image|vision|multimodal|multi-modal|input_image|\u56fe/i.test(error.message);

/**
 * 网络请求失败时，把错误变成一句话。
 * @param {unknown} error 捕获到的错误
 * @returns {string} 错误说明
 */
export const failureText = error => (typeof error === "string" ? error : (error?.message ?? String(error)));

/** 连接被对方断开一类的瞬时错误（不含超时）：多半是复用了已经失效的空闲连接，重发一次就能通 */
const DROPPED = /\bEOF\b|connection reset|broken pipe|socket hang up|stream closed|unexpected end/i;
/** 上游回 503 是模型太忙：隔一会儿再发一次，多半就通了 */
const BUSY_STATUS = 503;
const BUSY_PAUSE_MS = 1000;
/** 剩下的时间不到这么多秒，就不重发了 */
const MIN_RETRY_SECONDS = 10;

/**
 * 发请求。连接被对方断开、或上游回 503（太忙），剩下的时间又够用时，自动重发一次（重发的超时是剩下的时间）。
 * @param {object} request 交给 fetch 的请求，timeout 单位是秒
 * @param {() => number} [now] 当前毫秒时间，供测试注入
 * @param {(ms:number) => Promise<void>} [pause] 等待一会儿，供测试注入
 * @returns {Promise<object>} 响应
 */
export async function fetchWithRetry(request, now = Date.now, pause = wait) {
	const started = now();
	const secondsLeft = () => Math.floor(((Number(request.timeout) || 0) * 1000 - (now() - started)) / 1000);
	let response;
	let left;
	try {
		response = await fetch(request);
	} catch (error) {
		left = secondsLeft();
		if (!DROPPED.test(failureText(error)) || left < MIN_RETRY_SECONDS) throw error;
		return fetch({ ...request, timeout: left });
	}
	if (response.status !== BUSY_STATUS) return response;
	left = secondsLeft();
	if (left < MIN_RETRY_SECONDS) return response;
	log.info(`上游回 ${BUSY_STATUS}（太忙），${BUSY_PAUSE_MS / 1000} 秒后重发一次`);
	await pause(BUSY_PAUSE_MS);
	return fetch({ ...request, timeout: left - BUSY_PAUSE_MS / 1000 });
}

/**
 * 拼出接口地址。用户已经写到完整接口（以 path 结尾）时原样使用。
 * @param {string} baseURL 接口前缀，如 https://example.com/v1
 * @param {string} path 接口路径，如 /chat/completions
 * @returns {string} 完整地址
 */
export function endpoint(baseURL, path) {
	const base = baseURL.trim().replace(/\/+$/, "");
	return base.endsWith(path) ? base : `${base}${path}`;
}

/**
 * 接口前缀。用户有时会把完整的接口地址（…/chat/completions）填进来，去掉末尾的接口路径，剩下的就是前缀。
 * @param {string} baseURL 用户填写的地址
 * @returns {string} 前缀，如 https://example.com/v1
 */
export const apiRoot = baseURL => baseURL.trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");

/**
 * OpenAI 兼容认证请求头：Authorization: Bearer <key>。
 * @param {{key:string}} cfg 配置
 * @returns {Record<string, string>} 请求头（没有密钥时为空）
 */
export const authHeaders = cfg => (cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {});

/**
 * 合并请求头：后面的覆盖前面的，名字不分大小写。
 * @param {Record<string, string>} base 原有的请求头
 * @param {Record<string, string>|undefined} extra 要加上、或者换掉的请求头
 * @returns {Record<string, string>} 合并后的请求头
 */
export function mergeHeaders(base, extra) {
	const result = { ...base };
	for (const [name, value] of Object.entries(extra ?? {})) {
		for (const existing of Object.keys(result)) if (existing.toLowerCase() === name.toLowerCase()) delete result[existing];
		result[name] = value;
	}
	return result;
}

/**
 * 发给服务商的请求头：默认的头 + 认证 + 用户在自定义服务商里加的头。
 * @param {object} cfg 配置（来自 resolveConfig，或画图 / 列模型用的同形配置）
 * @param {Record<string, string>} [defaults] 这类请求自己要带的头，如 Content-Type
 * @returns {Record<string, string>} 请求头
 */
export const requestHeaders = (cfg, defaults = {}) => mergeHeaders({ ...defaults, Accept: "application/json", "User-Agent": cfg.userAgent || USER_AGENT, ...authHeaders(cfg) }, cfg.headers);

/**
 * 内部 parts → OpenAI content。没有图片时压成字符串，兼容最广的 OpenAI 兼容服务。
 * @param {object[]} parts 内部消息片段
 * @returns {string|object[]} 字符串或 content 数组
 */
function openAIContent(parts) {
	if (parts.every(p => p.type === "text")) return parts.map(p => p.text).join("\n");
	return parts.map(p => (p.type === "text" ? { type: "text", text: p.text } : { type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data}` } }));
}

/**
 * 按配置构造发给 OpenAI 兼容模型的请求（/chat/completions，非流式）。
 * 自定义服务商里填的「额外请求头」「额外请求体参数」最后合并进去，同名的以用户填的为准。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {string} system 系统提示词
 * @param {{role:string,parts:object[]}[]} messages 内部消息
 * @param {{maxTokens?:number,tools?:{name:string,description:string,parameters:object}[]}} [options] maxTokens 覆盖 cfg.maxTokens；tools 是可以让模型调用的工具
 * @returns {{url:string,headers:Record<string,string>,body:string}} 请求
 */
export function buildRequest(cfg, system, messages, { maxTokens = cfg.maxTokens, tools } = {}) {
	const headers = requestHeaders(cfg, { "Content-Type": "application/json" });
	const body = {
		model: cfg.model,
		stream: false,
		messages: [{ role: "system", content: system }, ...messages.map(m => ({ role: m.role, content: openAIContent(m.parts) }))],
	};
	if (maxTokens) body[cfg.maxTokensField ?? "max_tokens"] = maxTokens;
	if (tools?.length) body.tools = tools.map(t => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
	return { url: endpoint(cfg.baseURL, "/chat/completions"), headers, body: JSON.stringify({ ...body, ...cfg.body }) };
}

/**
 * 从错误响应体里挑出人能看懂的一句话。
 * @param {string} body 响应体
 * @returns {string} 错误信息（最多 200 字）
 */
export function errorMessage(body) {
	let message = body.trim();
	try {
		const json = JSON.parse(body);
		const error = json.error ?? json.message ?? json.detail ?? json;
		message = typeof error === "string" ? error : (error.message ?? JSON.stringify(error));
	} catch {
		// 不是 JSON（比如中转站返回的网页），直接用原文
	}
	return message.replace(/\s+/g, " ").slice(0, 200) || "（没有内容）";
}

/** 「内容不是 JSON」的报错；内容是空的时单独说明，多半是入口没开放这个接口，或被它前面的防护拦了 */
export function notJsonError(status, body, contentType = "") {
	if (body.trim()) return new UpstreamError(`上游返回的不是 JSON：${errorMessage(body)}`);
	return new UpstreamError(`上游返回 ${status}，但内容是空的${contentType ? `（Content-Type: ${contentType}）` : ""}。可能是这个入口没开放这个接口，或被它前面的防护拦了。`);
}

/**
 * 工具调用的参数：OpenAI 给的是 JSON 字符串（兼容对象）。
 * @param {unknown} raw 原始参数
 * @returns {object} 参数对象，解析不了时为空对象
 */
function toolArguments(raw) {
	if (raw && typeof raw === "object") return raw;
	try {
		return JSON.parse(String(raw));
	} catch {
		return {};
	}
}

/**
 * 从一个 OpenAI 兼容 JSON 响应里取出回答和工具调用（含流式分片）。
 * @param {object} json 解析后的响应
 * @returns {{text:string,toolCalls:{name:string,arguments:object}[]}} 回答文本与工具调用
 */
function extractReply(json) {
	if (json.type === "error" || json.error) throw new UpstreamError(`上游报错：${errorMessage(JSON.stringify(json))}`);
	const choice = json.choices?.[0];
	const message = choice?.message;
	const content = message?.content ?? choice?.delta?.content ?? message?.refusal;
	return {
		text: Array.isArray(content) ? content.map(part => part.text ?? "").join("") : typeof content === "string" ? content : "",
		toolCalls: (message?.tool_calls ?? []).map(call => ({ name: call.function?.name, arguments: toolArguments(call.function?.arguments) })),
	};
}

/**
 * 解析模型返回的内容。个别中转站无视 stream:false 仍返回 SSE，这里一并兼容（这种情况下拿不到工具调用）。
 * @param {number} status HTTP 状态码
 * @param {string} body 响应体文本
 * @param {string} [contentType] 响应的 Content-Type（只用在「内容是空的」的报错里）
 * @returns {{text:string,toolCalls:{name:string,arguments:object}[]}} 回答文本与工具调用
 * @throws {UpstreamError} 状态码不是 2xx、内容不是 JSON、或上游返回了错误信息时
 */
export function parseResponse(status, body, contentType) {
	if (status < 200 || status >= 300) throw new UpstreamError(`上游返回 ${status}：${errorMessage(body)}`, status);
	const reply = parseReplyBody(body, status, contentType);
	return { ...reply, text: stripThinking(reply.text) };
}

/**
 * 把响应体解析成回答和工具调用（还没去掉思考过程）。
 * @param {string} body 响应体文本
 * @param {number} status HTTP 状态码
 * @param {string} [contentType] 响应的 Content-Type
 * @returns {{text:string,toolCalls:{name:string,arguments:object}[]}} 回答文本与工具调用
 */
function parseReplyBody(body, status, contentType) {
	if (/^\s*(data|event):/.test(body)) {
		const text = body
			.split(/\r?\n\r?\n/)
			.flatMap(block => block.split(/\r?\n/).filter(line => line.startsWith("data:")))
			.map(line => line.slice(5).trim())
			.filter(data => data && data !== "[DONE]")
			.map(data => extractReply(JSON.parse(data)).text)
			.join("");
		return { text, toolCalls: [] };
	}
	let json;
	try {
		json = JSON.parse(body);
	} catch {
		throw notJsonError(status, body, contentType);
	}
	return extractReply(json);
}

/** 回答开头一整段思考：<think>…</think>（也认 thinking、thought、reasoning），前后的空白一起去掉 */
const THINK_BLOCK = /^\s*<(think|thinking|thought|reasoning)>[\s\S]*?<\/\1>\s*/i;

/**
 * 去掉回答开头的思考过程。
 * @param {string} text 模型的回答
 * @returns {string} 去掉开头思考之后的回答
 */
export function stripThinking(text) {
	let rest = text;
	while (THINK_BLOCK.test(rest)) rest = rest.replace(THINK_BLOCK, "");
	return rest;
}

/**
 * 调用模型并返回完整回答。连接被对方断开、或上游回 503（太忙）且时间够用时，会自动重发一次（见 fetchWithRetry）。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {{role:string,parts:object[]}[]} messages 内部消息
 * @param {{maxTokens?:number,timeout?:number,tools?:object[],now?:Date,system?:string}} [options] 覆盖选项
 * @returns {Promise<{text:string,toolCalls:{name:string,arguments:object}[]}>} 回答文本与工具调用
 * @throws {UpstreamError} 网络失败、非 2xx、上游报错时，message 是可直接给用户看的中文
 */
export async function callModel(cfg, messages, { maxTokens, timeout = cfg.timeout, tools, now = new Date(), system = cfg.system } = {}) {
	const request = buildRequest(cfg, `${system}\n\n${describeNow(now)}`, messages, { ...(maxTokens !== undefined && { maxTokens }), tools });
	let response;
	try {
		response = await fetchWithRetry({ url: request.url, method: "POST", headers: request.headers, body: request.body, timeout, ...(cfg.policy && { policy: cfg.policy }) });
	} catch (error) {
		throw new UpstreamError(`连不上模型服务：${failureText(error)}`);
	}
	return parseResponse(response.status, typeof response.body === "string" ? response.body : "", headerOf(response.headers, "content-type"));
}
