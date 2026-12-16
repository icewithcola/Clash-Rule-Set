/**
 * OpenAI 兼容服务商地址的整理。
 */

/**
 * 规范 OpenAI 兼容接口地址：必须以 http(s):// 开头；只写了域名时自动补 /v1。
 * @param {string} raw 用户填写的地址
 * @returns {string} 规范后的地址；不合法时返回空字符串
 */
export function normalizeRelayURL(raw) {
	const url = raw.trim().replace(/\/+$/, "");
	if (!/^https?:\/\/[^/\s]+/i.test(url)) return "";
	return /^https?:\/\/[^/]+$/i.test(url) ? `${url}/v1` : url;
}
