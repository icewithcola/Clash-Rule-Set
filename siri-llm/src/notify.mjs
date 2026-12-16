import { log } from "./log.mjs";

/**
 * 弹一条系统通知。
 * 直接调用平台自己的接口：util 的通知函数会往日志里打印带 emoji 的内容。
 * @param {string} title 标题
 * @param {string} subtitle 副标题
 * @param {string} body 正文
 */
export function notify(title, subtitle, body) {
	try {
		globalThis.$notification?.post(title, subtitle, body);
	} catch (error) {
		log.warn(`通知没发出去：${error?.message ?? error}`);
	}
}
