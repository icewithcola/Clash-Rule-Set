import { customProviderId, parseProviderId } from "./custom.mjs";

/**
 * 默认的 OpenAI 兼容配置（由 Stash 覆写参数或设置面板的默认配置提供）。
 * 除了默认配置，还可以在设置面板里添加多份自定义 OpenAI 兼容服务商（custom:<编号>）。
 */
export const PROVIDERS = {
	default: {
		label: "默认配置",
		format: "openai",
		baseURL: "",
		model: "",
		vision: true,
		site: "",
		image: { model: "" },
		thirdParty: true,
	},
};

/** 没填 Provider 时用默认配置 */
export const DEFAULT_PROVIDER = "default";

/** 常见的别名 */
const ALIASES = { relay: "default", openai: "default", custom: "default", 默认: "default", 中转: "default" };

/**
 * 把用户填的服务商名字规范成 "default" 或 custom:<编号>。
 * @param {string} value 用户填写的值，不区分大小写
 * @returns {string|null} "default" 或 custom:<编号>；不认识时返回 null
 */
export function resolveProviderName(value) {
	const name = String(value ?? "")
		.trim()
		.toLowerCase();
	const custom = parseProviderId(name);
	if (custom) return customProviderId(custom);
	const resolved = Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;
	return Object.hasOwn(PROVIDERS, resolved) ? resolved : null;
}
