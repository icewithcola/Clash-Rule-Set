import { maskKey, resolveConfig } from "./config.mjs";
import { time } from "./deps.mjs";
import { complete, log, setLogLevel } from "./log.mjs";
import { loadArgs } from "./settings.mjs";
import { readState, recordTest } from "./state.mjs";
import { testModel } from "./test-model.mjs";

const TITLE = "Siri 大模型";
/** 点刷新按钮测试时，最多等多少秒（面板脚本自身的超时是 30 秒） */
const TEST_TIMEOUT = 25;

/** 面板「最近」那一行里，非对话的请求要标明是哪一类 */
const TAGS = { compose: "创作", vision: "视觉" };
const stamp = ts => time("MM-dd HH:mm", ts);
const seconds = ms => `${(ms / 1000).toFixed(1)} 秒`;
const SEPARATOR = " · ";
/** 每行是「两个字的标签 + 内容」 */
const row = (label, value) => `${label}  ${value}`;

/**
 * 把一次结果写成一行：成功 · 时间 · 耗时 · 补充信息。
 * @param {{ok:boolean,t:number,ms:number,error?:string}} item 结果
 * @param {string[]} extras 成功时附加的内容（字数、类型等）
 * @returns {string} 一行文字
 */
const outcomeLine = (item, extras) => [item.ok ? "成功" : "失败", stamp(item.t), seconds(item.ms), ...(item.ok ? extras : [item.error ?? "未知原因"])].join(SEPARATOR);

/**
 * 最近一次 Siri 请求的说明；用的不是当前这家服务商时，末尾标出是哪一家。
 * @param {{ok:boolean,kind:string,t:number,ms:number,chars:number,error?:string,provider?:string,label?:string}} last 最近一次请求的记录
 * @param {{provider?:string}} cfg resolveConfig 的结果
 * @returns {string} 一行文字
 */
export function describeLast(last, cfg) {
	const from = last.provider && last.provider !== cfg.provider ? `${SEPARATOR}${last.label}` : "";
	return outcomeLine(last, last.kind === "image" ? ["绘图"] : [...(TAGS[last.feature] ? [TAGS[last.feature]] : []), `${last.chars} 字`]) + from;
}

/**
 * 一次测试的说明。
 * @param {{ok:boolean,t:number,ms:number,error?:string}} test 测试记录
 * @returns {string} 一行文字
 */
export const describeTest = test => outcomeLine(test, []);

/**
 * 累计次数的说明。
 * @param {{ok?:number,fail?:number}} state readState 的结果
 * @returns {string} 一行文字；还没有任何请求时是空字符串
 */
export function describeTotal(state) {
	const total = (state.ok ?? 0) + (state.fail ?? 0);
	return total > 0 ? `成功 ${state.ok ?? 0} 次${SEPARATOR}失败 ${state.fail ?? 0} 次` : "";
}

/**
 * 画图设置在面板上怎么显示。
 * @param {object|null|undefined} image resolveConfig 里的 image
 * @returns {string} 一句话
 */
const imageLine = image => (!image ? "未启用" : image.ok ? `${image.label}${SEPARATOR}${image.model}` : `配置有误：${image.error}`);

/**
 * 生成面板内容。纯函数，不读写任何外部状态。
 * @param {object} cfg resolveConfig 的结果（成功或失败都可以）
 * @param {{last?:object,test?:object,ok?:number,fail?:number}} state readState 的结果
 * @returns {{title:string,content:string,style:string}} 交给 `$done` 的内容
 */
export function renderPanel(cfg, state) {
	const { last } = state;
	const test = state.test?.provider === cfg.provider && state.test?.model === cfg.model ? state.test : undefined;
	const rows = [row("对话", cfg.label ? `${cfg.label}${SEPARATOR}${cfg.model}` : "还没选好服务商")];
	if (cfg.ok) {
		rows.push(row("密钥", cfg.key ? maskKey(cfg.key) : "未填（自己搭的服务可以不填）"));
		rows.push(row("绘图", imageLine(cfg.image)));
	} else {
		rows.push(row("提示", cfg.error));
	}
	rows.push(row("最近", last ? describeLast(last, cfg) : "还没收到过 Siri 请求"));
	if (cfg.ok) rows.push(row("测试", test ? describeTest(test) : "点刷新按钮试一下"));
	const total = describeTotal(state);
	if (total) rows.push(row("累计", total));

	const newest = [last, test].filter(Boolean).sort((a, b) => b.t - a.t)[0];
	let style = "info";
	if (!cfg.ok) style = "error";
	else if (newest) style = newest.ok ? "good" : "alert";
	return { title: TITLE, content: rows.join("\n"), style };
}

/**
 * Stash 磁贴脚本入口。
 * 自动刷新只显示已有信息，不发对话请求；点刷新时才测试一次。
 * @returns {Promise<void>} `$done` 被调用后结束
 */
export async function runPanel() {
	try {
		const args = loadArgs();
		setLogLevel(args.LogLevel);
		const cfg = resolveConfig(args);
		const button = globalThis.$trigger === "button";
		if (cfg.ok && button) recordTest(await testModel(cfg, { timeout: Math.min(cfg.timeout, TEST_TIMEOUT) }));
		complete(renderPanel(cfg, readState()));
	} catch (error) {
		log.error(error?.message ?? error);
		complete({ title: TITLE, content: `面板出错了：${error?.message ?? error}`, style: "error" });
	}
}

/**
 * 请求记录里的一条，整理成设置面板「最近请求」要显示的样子。
 * @param {{t:number,feature?:string,pass?:boolean,ok?:boolean,kind?:string,ms?:number,chars?:number,label?:string,model?:string,error?:string}} entry 一条记录
 * @returns {{when:string,feature:string,pass:boolean,ok:boolean,kind:string,seconds:string,chars:number,label:string,model:string,error:string}} 整理后的一条
 */
export const describeEntry = entry => ({
	when: stamp(entry.t),
	feature: entry.feature ?? "chat",
	pass: entry.pass === true,
	ok: entry.ok === true,
	kind: entry.kind ?? "text",
	seconds: typeof entry.ms === "number" ? seconds(entry.ms) : "",
	chars: entry.chars ?? 0,
	label: entry.label ?? "",
	model: entry.model ?? "",
	error: entry.error ?? "",
});
