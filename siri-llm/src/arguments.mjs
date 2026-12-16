import { DEFAULT_ACCOUNT_TEXT } from "./config.mjs";

/** 开关类参数的取值：1 开 0 关（Stash 的覆写参数里做成开关） */
export const ON_OFF = ["1", "0"];

/**
 * Stash 覆写参数表：名称、默认值、说明（desc 数组的每一项占一行）。
 * Stash 的 arguments 和各脚本的 argument 都由它生成，不会和代码对不上。
 * options 是只能从几个值里选的参数（Stash 里做成单选列表或开关）。
 */
export const ARGUMENTS = [
	{ name: "BaseURL", value: "", desc: ["[OpenAI 兼容] 接口地址", "写到 /v1 为止，例如 https://example.com/v1。", "只写域名时会自动补上 /v1。"] },
	{ name: "ApiKey", value: "", desc: ["[OpenAI 兼容] 密钥", "自己搭的服务不需要密钥时可以留空。"] },
	{ name: "Model", value: "", desc: ["[OpenAI 兼容] 模型名称", "按服务商给的名称填写，必填。"] },
	{
		name: "ImageProvider",
		value: "off",
		options: ["off", "default"],
		desc: ["[画图] 是否启用画图", "    ├ off: 不画图（默认）", "    └ default: 使用上面配置的接口和密钥画图", "对话模型需要支持工具调用。"],
	},
	{ name: "ImageModel", value: "", desc: ["[画图] 模型名称", "启用画图时必填，调用 /images/generations。"] },
	{ name: "SystemPrompt", value: "", desc: ["[通用] 系统提示词", "留空用内置的。"] },
	{ name: "ComposePrompt", value: "", desc: ["[创作] 系统提示词", "写作工具里的「撰写」用。留空用内置的。", "输出格式的要求（正文加三条修改建议）会自动附在后面，不用写。"] },
	{ name: "VisionPrompt", value: "", desc: ["[视觉智能] 系统提示词", "相机识图用。留空用内置的。"] },
	{ name: "MaxTokens", value: "", desc: ["[通用] 回答最多多少 token", "留空由服务商决定。"] },
	{ name: "Timeout", value: "60", desc: ["[通用] 最多等多少秒", "要等模型写完才会显示，画图更慢。", "范围 10 到 110，默认 60。"] },
	{ name: "Policy", value: "", desc: ["[通用] 请求模型时走哪个策略", "留空按你的规则自动选。", "连不上时，填你的代理策略组名称。"] },
	{
		name: "AccountText",
		value: DEFAULT_ACCOUNT_TEXT,
		desc: ["[设置页] 账号名处显示的文字", "可以用：{provider} 服务商、{model} 模型名。", "用「 · 」隔开成几段，哪一段的内容是空的，这一段就不显示。"],
	},
	{ name: "EnableChat", value: "1", options: ON_OFF, desc: ["[接管] Siri 对话", "    ├ 1: 用你的模型回答（默认）", "    └ 0: 原样交给千问"] },
	{ name: "EnableCompose", value: "1", options: ON_OFF, desc: ["[接管] 写作工具里的「撰写」", "    ├ 1: 用你的模型来写（默认）", "    └ 0: 原样交给千问"] },
	{ name: "EnableVision", value: "1", options: ON_OFF, desc: ["[接管] 视觉智能（相机识图）", "    ├ 1: 用你的模型识图（默认），模型必须能识图", "    └ 0: 原样交给千问"] },
	{ name: "EnableAccount", value: "1", options: ON_OFF, desc: ["[接管] 设置页里的账号名", "    ├ 1: 显示当前模型名（默认）", "    └ 0: 显示千问原来的账号"] },
	{ name: "LogLevel", value: "WARN", options: ["OFF", "ERROR", "WARN", "INFO", "DEBUG", "ALL"], desc: ["[调试] 日志等级", "    ├ OFF: 关闭", "    ├ ERROR: 只记录错误", "    ├ WARN: 警告及以上（默认）", "    ├ INFO: 信息及以上", "    ├ DEBUG: 调试", "    └ ALL: 全部"] },
];
