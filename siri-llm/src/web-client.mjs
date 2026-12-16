/**
 * 设置面板的网页端程序。它在手机的浏览器里运行，不在 Stash 里运行。
 *
 * 页面把这个函数的源码（toString）原样放进 <script>，所以它必须自给自足：
 * 不能引用本文件以外的任何变量、函数或模块，源码里也不能出现 </script 和 <!--。
 * 界面一律用 textContent / 文本节点生成（见 h），不用 innerHTML：
 * 服务商返回的模型名、错误说明、模型的回答都是外面来的文字，不能当成网页代码。
 *
 * @param {{token:string,app?:string}} boot 页面启动时由服务端传入的信息
 */
export function client(boot) {
	"use strict";

	const SEP = " · ";
	const SVG_NS = "http://www.w3.org/2000/svg";
	const app = document.getElementById("app");
	const layer = document.getElementById("layer");
	const tool = boot.app || "Stash";
	const source = { name: "覆写参数", reset: "改用 Stash 覆写参数里填的值" };

	/** 服务端的最新数据 */
	let view = null;
	/** 改过但还没保存的项：名称 → 文字。密钥项为空字符串表示「要清除」 */
	let draft = {};
	let saving = false;
	let toastTimer = 0;
	/** 只属于界面的临时状态 */
	const ui = { page: "overview", open: {}, promptMode: {}, testText: "", testResult: null, testBusy: false, drawText: "", drawResult: null, drawBusy: false, sheet: null };

	const LIVE = new Set(["value", "disabled", "selected"]);

	/**
	 * 生成一个元素。子元素里的字符串一律变成文本节点（不会被当成网页代码）。
	 */
	const h = (tag, props, ...kids) => {
		const node = document.createElement(tag);
		for (const [name, value] of Object.entries(props || {})) {
			if (value === undefined || value === null || value === false) continue;
			if (name === "class") node.className = value;
			else if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
			else if (LIVE.has(name)) node[name] = value;
			else node.setAttribute(name, value === true ? "" : String(value));
		}
		node.append(...kids.flat(Infinity).filter(kid => kid !== undefined && kid !== null && kid !== false));
		return node;
	};

	const svg = (tag, attrs, ...kids) => {
		const node = document.createElementNS(SVG_NS, tag);
		for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
		node.append(...kids);
		return node;
	};

	// ---------- 图标 ----------

	const ICONS = {
		home: [["path", { d: "M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" }], ["polyline", { points: "9 22 9 12 15 12 15 22" }]],
		cpu: [["rect", { x: 4, y: 4, width: 16, height: 16, rx: 2 }], ["rect", { x: 9, y: 9, width: 6, height: 6 }], ["path", { d: "M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" }]],
		text: [["path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }], ["polyline", { points: "14 2 14 8 20 8" }], ["path", { d: "M16 13H8M16 17H8M10 9H8" }]],
		toggle: [["rect", { x: 1, y: 5, width: 22, height: 14, rx: 7 }], ["circle", { cx: 16, cy: 12, r: 3 }]],
		sliders: [["path", { d: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" }]],
		message: [["path", { "fill-rule": "evenodd", fill: "currentColor", stroke: "none", d: "M12 3.8c4.97 0 9 3.36 9 7.5 0 4.14-4.03 7.5-9 7.5-1.26 0-2.46-.22-3.55-.61L3.4 20.2l1.68-4.73A6.83 6.83 0 0 1 3 11.3c0-4.14 4.03-7.5 9-7.5Zm-3.4 6.35a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3Zm3.4 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3Zm3.4 0a1.15 1.15 0 1 0 0 2.3 1.15 1.15 0 0 0 0-2.3Z" }]],
		pen: [["path", { fill: "currentColor", stroke: "none", d: "M16.6 3.6l3.8 3.8-1.5 1.5-3.8-3.8 1.5-1.5ZM14.1 6.1l3.8 3.8-8.1 8.1-5.2 1.2 1.2-5.2 8.3-7.9ZM11.5 18.7h8a.95.95 0 0 1 0 1.9h-8a.95.95 0 0 1 0-1.9Z" }]],
		eye: [["path", { "fill-rule": "evenodd", fill: "currentColor", stroke: "none", d: "M2 12C5.5 5.5 18.5 5.5 22 12 18.5 18.5 5.5 18.5 2 12Zm10-3.9a3.9 3.9 0 1 0 0 7.8 3.9 3.9 0 0 0 0-7.8Zm0 1.8a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2Z" }]],
		user: [["circle", { cx: 12, cy: 7.8, r: 4, fill: "currentColor", stroke: "none" }], ["path", { fill: "currentColor", stroke: "none", d: "M12 13.4c4.4 0 7.8 1.8 7.8 5.2 0 .9-.7 1.6-1.6 1.6H5.8c-.9 0-1.6-.7-1.6-1.6 0-3.4 3.4-5.2 7.8-5.2Z" }]],
		model_generic: [["polyline", { points: "4.2 6.8 10.6 12 4.2 17.2", "stroke-width": 2.6 }], ["line", { x1: 12.6, y1: 17.2, x2: 20, y2: 17.2, "stroke-width": 2.6 }]],
		alert: [["path", { d: "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" }], ["path", { d: "M12 9v4M12 17h.01" }]],
		chevron: [["polyline", { points: "9 18 15 12 9 6" }]],
		bolt: [["polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" }]],
	};

	const icon = (name, size) =>
		svg("svg", { viewBox: "0 0 24 24", width: size || 20, height: size || 20, fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "ic" }, ...ICONS[name].map(([tag, attrs]) => svg(tag, attrs)));

	const meter = (percent, tone) =>
		svg("svg", { width: "100%", height: 4, class: "meter", role: "img", "aria-label": "成功率 " + percent + "%" }, svg("rect", { class: "track", width: "100%", height: 4, rx: 2 }), svg("rect", { class: "fill " + tone, width: percent + "%", height: 4, rx: 2 }));

	const api = async (action, body) => {
		try {
			const response = await fetch("api/" + action, {
				method: "POST",
				credentials: "omit",
				cache: "no-store",
				headers: { "Content-Type": "application/json", "X-Siri-Token": boot.token },
				body: JSON.stringify(body || {}),
			});
			const data = await response.json().catch(() => ({ ok: false, error: "返回的内容看不懂。" }));
			if (response.status === 401) {
				expire();
				return { ok: false, error: data.error || "链接已过期。" };
			}
			return data;
		} catch {
			return { ok: false, error: "连不上 " + tool + "。请确认 " + tool + " 正在运行。" };
		}
	};

	// ---------- 数据 ----------

	const saved = name => view.values[name] ?? "";
	const val = name => (Object.hasOwn(draft, name) ? draft[name] : saved(name));
	const isSecret = name => Object.hasOwn(view.secrets, name);
	const fieldName = (id, field) => "Custom_" + id + "_" + field;
	const idsOf = read => read("CustomIds").split(",").filter(Boolean);
	const formatInfo = () => view.formats[0];
	const customItem = (id, read) => ({
		id: "custom:" + id,
		cid: id,
		custom: true,
		label: read(fieldName(id, "Name")) || "未命名服务商",
		model: "",
		image: { model: "" },
	});
	const providers = read => [...view.providers, ...idsOf(read).map(id => customItem(id, read))];
	const missingItem = raw => ({ id: raw, label: "已删除的服务商", missing: true, image: null });
	const pickProvider = (read, name) => providers(read).find(item => item.id === read(name)) || (read(name).startsWith("custom:") ? missingItem(read(name)) : null);
	const provider = () => pickProvider(val, "Provider") || view.providers[0];
	const savedProvider = () => pickProvider(saved, "Provider") || view.providers[0];
	const imageProvider = () => providers(val).find(item => item.id === val("ImageProvider")) || null;
	const keyName = item => (item.custom ? fieldName(item.cid, "Key") : "ApiKey");
	const modelName = item => (item.custom ? fieldName(item.cid, "Model") : "Model");
	const seconds = ms => (ms / 1000).toFixed(1) + " 秒";
	const featureOn = item => val(item.arg) !== "0";
	const featureName = id => view.features.find(item => item.id === id)?.name || id;

	const edit = (name, value) => {
		if (isSecret(name) ? value === "" : value === saved(name)) delete draft[name];
		else draft[name] = value;
		syncBar();
	};

	// ---------- 通用小部件 ----------

	const label = text => h("span", { class: "label" }, text);
	const grow = (...kids) => h("div", { class: "grow" }, ...kids);
	const foot = text => h("p", { class: "foot" }, text);
	const row = (...kids) => h("div", { class: "row" }, ...kids);
	const list = rows => h("div", { class: "list" }, rows.filter(Boolean));
	const staticRow = (title, value, tone) => row(label(title), h("span", { class: "value " + (tone || "") }, value));
	const wait = text => h("div", { class: "row wait" }, h("span", { class: "spin" }), text);
	const badge = (text, tone) => h("span", { class: "badge " + (tone || "") }, text);
	const readAttr = (selector, attr) => document.querySelector?.(selector)?.getAttribute(attr) || "";
	const brandIcons = (() => {
		const light = readAttr('link[rel="icon"][media*="light"]', "href") || readAttr('link[rel="icon"]', "href");
		const dark = readAttr('link[rel="icon"][media*="dark"]', "href") || light;
		return light ? { light, dark } : null;
	})();
	const picture = (pair, cls) =>
		h(
			"picture",
			{ class: cls },
			h("source", { media: "(prefers-color-scheme: dark)", srcset: pair.dark }),
			h("img", { src: pair.light, alt: "" }),
		);
	const chip = (name, tone) => h("span", { class: "chip" + (tone ? " " + tone : ""), "data-icon": name }, icon(name, 22));
	const modelChip = () => h("span", { class: "chip", "data-model": "generic" }, icon("model_generic", 33));
	const linkButton = (text, onclick) => h("button", { type: "button", class: "link", onclick }, text);

	const button = ({ text, onclick, primary, danger, small, disabled, busy }) =>
		h("button", { type: "button", class: "btn" + (primary ? " primary" : "") + (danger ? " danger" : "") + (small ? " small" : "") + (busy ? " iconic" : ""), disabled: Boolean(disabled || busy), onclick }, busy ? h("span", { class: "spin" }) : null, text);

	const actionRow = (...buttons) => h("div", { class: "row actions" }, ...buttons);
	const card = ({ title, hint, action }, ...body) => h("section", { class: "card" }, title ? h("div", { class: "card-head" }, grow(h("h2", {}, title), hint ? h("p", { class: "hint" }, hint) : null), action || null) : null, ...body);
	const group = (title, rows, footer, hint) => card({ title, hint }, list(rows), footer ? foot(footer) : null);

	const textRow = ({ title, name, placeholder, numeric, after, onedit }) => {
		const input = h("input", {
			type: "text",
			value: val(name),
			placeholder,
			autocomplete: "off",
			autocapitalize: "off",
			autocorrect: "off",
			spellcheck: "false",
			inputmode: numeric ? "numeric" : null,
			enterkeyhint: "done",
			oninput: () => {
				edit(name, input.value);
				onedit?.(input.value);
			},
		});
		return row(h("span", { class: "label", onclick: () => input.focus() }, title), input, after);
	};

	const secretRow = (title, item) => {
		const name = keyName(item);
		const info = view.secrets[name];
		const clearing = Object.hasOwn(draft, name) && draft[name] === "";
		let hint = "没有可以留空";
		if (info) hint = "已填写" + (info.hint ? " " + info.hint : "");
		if (clearing) hint = "保存后会清除";
		const input = h("input", {
			type: "text",
			class: "secret",
			value: Object.hasOwn(draft, name) ? draft[name] : "",
			placeholder: hint,
			autocomplete: "off",
			autocapitalize: "off",
			autocorrect: "off",
			spellcheck: "false",
			enterkeyhint: "done",
			oninput: () => edit(name, input.value),
		});
		return row(h("span", { class: "label", onclick: () => input.focus() }, title), input);
	};

	const clearKeyRow = (item, cardId) =>
		view.secrets[keyName(item)] && !Object.hasOwn(draft, keyName(item))
			? actionRow(
					button({
						text: "清除密钥",
						small: true,
						danger: true,
						onclick: () => {
							draft[keyName(item)] = "";
							syncBar();
							renderOne(cardId);
						},
					}),
				)
			: null;

	const selectRow = ({ title, name, options, fallback, after, intercept }) => {
		const original = val(name) || fallback || "";
		const choices = options.some(option => option.value === original) ? options : [...options, { value: original, label: original }];
		const select = h(
			"select",
			{
				"aria-label": title,
				onchange: () => {
					if (intercept?.(select.value)) {
						select.value = original;
						return;
					}
					edit(name, select.value);
					after();
				},
			},
			choices.map(option => h("option", { value: option.value, selected: option.value === original }, option.label)),
		);
		return h("div", { class: "row chevron" }, label(title), h("span", { class: "value" }, choices.find(option => option.value === original).label), select);
	};

	const segmented = (options, current, onpick) =>
		h(
			"div",
			{ class: "segmented", role: "group" },
			options.map(option => h("button", { type: "button", "aria-pressed": option.value === current ? "true" : "false", onclick: () => onpick(option.value) }, option.label)),
		);

	const areaRow = ({ title, hint, value, placeholder, readonly, rows, oninput }) =>
		h("div", { class: "row block" }, title ? h("p", { class: "sublabel" }, title) : null, h("textarea", { value, placeholder, rows, readonly: readonly ? true : null, spellcheck: "false", autocapitalize: "off", autocorrect: "off", "aria-label": title || null, oninput }), hint ? h("p", { class: "hint" }, hint) : null);

	const resultRow = ({ ok, meta, body, image }) =>
		h("div", { class: "row block result " + (ok ? "good" : "bad") }, h("div", { class: "meta" }, meta), body ? h("div", { class: "reply" }, body) : null, image ? h("img", { src: image, alt: "测试画出的图片" }) : null);

	const switchControl = (on, name, onchange) =>
		h("button", { type: "button", class: "switch", role: "switch", "aria-checked": on ? "true" : "false", "aria-label": name, onclick: () => onchange(!on) }, h("span", { class: "knob" }));

	const ask = (title, message, options) =>
		new Promise(resolve => {
			const { confirm, danger } = { confirm: "确定", danger: false, ...options };
			const finish = answer => {
				mask.remove();
				resolve(answer);
			};
			const mask = h(
				"div",
				{
					class: "mask center",
					onclick: event => {
						if (event.target === mask) finish(false);
					},
				},
				h("div", { class: "dialog", role: "alertdialog", "aria-label": title }, h("h3", {}, title), h("p", {}, message), h("div", { class: "actions" }, button({ text: "取消", onclick: () => finish(false) }), button({ text: confirm, primary: !danger, danger, onclick: () => finish(true) }))),
			);
			layer.append(mask);
		});

	// ---------- 概览页 ----------

	const FEATURE_ICON = { chat: "message", compose: "pen", vision: "eye", account: "user" };

	const testResultRow = result => {
		const meta = [result.ok ? "成功" : "失败", result.ms === undefined ? "" : seconds(result.ms), result.label ? result.label + SEP + result.model : ""].filter(Boolean).join(SEP);
		return resultRow({ ok: result.ok, meta, body: result.ok ? result.reply || "（模型没有返回内容）" : result.error });
	};

	const heroCard = () => {
		const { config, status } = view;
		const item = savedProvider();
		const key = item.missing ? null : view.secrets[keyName(item)];
		const rows = item.missing ? [] : [staticRow("密钥", key ? "已填写" + (key.hint ? " " + key.hint : "") : "未填写（可以不填）")];
		rows.push(staticRow("设置页账号名", status.accountName));
		rows.push(staticRow("绘图", config.image ? (config.image.ok ? config.image.label + SEP + config.image.model : config.image.error) : "未启用", config.image && !config.image.ok ? "bad" : ""));
		if (status.test) rows.push(staticRow("最近测试", status.test, status.testOk ? "good" : "bad"));
		return card(
			{},
			h("div", { class: "hero" }, modelChip(), grow(h("p", { class: "eyebrow" }, config.label || "还没选好服务商"), h("p", { class: "big" }, config.model || "没有模型")), badge(config.ok ? "已就绪" : "未配置", config.ok ? "good" : "bad")),
			config.ok ? null : h("div", { class: "banner bad" }, icon("alert", 18), h("span", {}, config.error)),
			list(rows),
			actionRow(button({ text: "测试连接", primary: true, busy: ui.testBusy, onclick: runTest }), button({ text: "模型设置", onclick: () => go("models") })),
			ui.testBusy ? wait("正在等待模型回答，最多 50 秒。") : ui.testResult ? testResultRow(ui.testResult) : null,
		);
	};

	const tile = (name, value, note, extra) => h("div", { class: "tile" }, h("p", { class: "k" }, name), h("p", { class: "v" }, value), extra || null, h("p", { class: "s" }, note));

	const statsCard = () => {
		const { stats } = view;
		const rate = stats.rate;
		return card(
			{ title: "数据" },
			h(
				"div",
				{ class: "stats" },
				tile("成功率", rate === null ? "—" : rate + "%", stats.total ? "成功 " + stats.ok + " 次" + SEP + "失败 " + stats.fail + " 次" : "还没有请求", rate === null ? null : meter(rate, rate >= 90 ? "good" : rate >= 60 ? "warn" : "bad")),
				tile("请求", String(stats.total), "已处理（含失败）"),
				tile("放行", String(stats.passed), "原样交给千问"),
				tile("平均耗时", stats.average || "—", "最近成功的请求"),
			),
		);
	};

	const takeoverCard = () =>
		card(
			{ title: "接管状态", action: linkButton("管理", () => go("features")) },
			list(view.features.map(item => row(chip(FEATURE_ICON[item.id], item.enabled ? "" : "muted"), grow(label(item.name)), badge(item.enabled ? "已开启" : "已关闭", item.enabled ? "good" : "")))),
		);

	const logRow = entry => {
		const tone = entry.pass ? "muted" : entry.ok ? "good" : "bad";
		const name = featureName(entry.feature) + (entry.kind === "image" ? SEP + "绘图" : "");
		const detail = entry.pass ? [entry.when, "原样交给千问"] : [entry.when, entry.seconds, entry.chars ? entry.chars + " 字" : "", entry.model];
		return h(
			"div",
			{ class: "row log" },
			chip(FEATURE_ICON[entry.feature] || "message", tone),
			grow(h("p", { class: "l1" }, name), h("p", { class: "l2" }, detail.filter(Boolean).join(SEP)), entry.error ? h("p", { class: "err" }, entry.error) : null),
			badge(entry.pass ? "放行" : entry.ok ? "成功" : "失败", tone),
		);
	};

	const historyCard = () => {
		const items = view.history.slice(0, 8);
		return card(
			{ title: "最近请求", hint: items.length ? "最近 " + items.length + " 条" : "", action: items.length ? linkButton("清除", clearStats) : null },
			items.length ? list(items.map(logRow)) : h("div", { class: "empty" }, h("p", { class: "t" }, "还没有请求"), h("p", {}, "用 Siri、写作工具或视觉智能问一次，这里就会有记录。")),
		);
	};

	// ---------- 模型页 ----------

	const ADD = "__add__";
	const MODEL_HINT = "";

	const providerOptions = (name, first) => {
		const raw = val(name);
		const options = [...first, ...providers(val).filter(entry => name !== "ImageProvider" || entry.image).map(entry => ({ value: entry.id, label: entry.label }))];
		if (raw.startsWith("custom:") && !options.some(option => option.value === raw)) options.push({ value: raw, label: "（已删除，请重选）" });
		return options;
	};

	const providerRow = () =>
		selectRow({
			title: "服务商",
			name: "Provider",
			options: [...providerOptions("Provider", []), { value: ADD, label: "+ 添加自定义服务商……" }],
			after: renderPage,
			intercept: value => {
				if (value !== ADD) return false;
				addCustom();
				return true;
			},
		});

	const customCard = item => {
		const id = item.cid;
		const field = name => fieldName(id, name);
		const info = formatInfo();
		const open = Boolean(ui.open["adv:" + id]);
		const changed = ["Vision", "UserAgent", "Headers", "Body", "TokensField"].filter(name => val(field(name)) && val(field(name)) !== "auto").length;
		const toggleAdvanced = () => {
			ui.open["adv:" + id] = !open;
			renderOne("model");
		};
		const picker = providerRow();
		const shown = picker.querySelector(".value");
		const entry = [...picker.querySelector("select").children].find(option => option.value === item.id);
		const rename = text => {
			shown.textContent = text.trim() || "未命名服务商";
			entry.textContent = text.trim() || "未命名服务商";
		};
		const rows = [
			picker,
			textRow({ title: "名称", name: field("Name"), placeholder: "给它起个名字", onedit: rename }),
			textRow({ title: "地址", name: field("URL"), placeholder: info.urlPlaceholder }),
			textRow({ title: info.modelTitle, name: field("Model"), placeholder: "必填", after: linkButton("选择", () => pickModel("chat")) }),
			secretRow("密钥", item),
			clearKeyRow(item, "model"),
			h(
				"div",
				{
					class: "row disclosure",
					role: "button",
					tabindex: "0",
					"aria-expanded": open ? "true" : "false",
					onclick: toggleAdvanced,
					onkeydown: event => {
						if (event.key !== "Enter" && event.key !== " ") return;
						event.preventDefault();
						toggleAdvanced();
					},
				},
				label("高级选项"),
				h("span", { class: "value" }, changed ? "已设置 " + changed + " 项" : "默认"),
				h("span", { class: "chev" }, icon("chevron", 18)),
			),
		];
		if (open) {
			rows.push(
				selectRow({
					title: "识图能力",
					name: field("Vision"),
					options: [
						{ value: "auto", label: "自动（按能识图处理）" },
						{ value: "yes", label: "能识图" },
						{ value: "no", label: "不能识图" },
					],
					fallback: "auto",
					after: () => {},
				}),
				textRow({ title: "User-Agent", name: field("UserAgent"), placeholder: view.defaults.userAgent }),
				areaRow({ title: "额外请求头", hint: "一行一个「名称: 值」，值只能是英文。", value: val(field("Headers")), placeholder: "HTTP-Referer: https://example.com\nX-Title: Siri", rows: 3, oninput: event => edit(field("Headers"), event.target.value) }),
				areaRow({ title: "额外请求体参数", hint: "写成 JSON 对象，会合并进每次请求，同名的以这里为准。\n推理模型想关掉思考，一般在这里加一个参数，具体看服务商的文档。", value: val(field("Body")), placeholder: '{"enable_thinking": false}', rows: 3, oninput: event => edit(field("Body"), event.target.value) }),
				selectRow({
					title: "长度字段",
					name: field("TokensField"),
					options: [
						{ value: "", label: "默认（max_tokens）" },
						{ value: "max_tokens", label: "max_tokens" },
						{ value: "max_completion_tokens", label: "max_completion_tokens" },
					],
					after: () => {},
				}),
			);
		}
		rows.push(actionRow(button({ text: "删除这个服务商", small: true, danger: true, onclick: () => deleteCustom(id) })));
		return group("对话模型（OpenAI 兼容）", rows, info.note + (open ? "\n「长度字段」只在设置了回答长度上限时才会用到。" : ""), MODEL_HINT);
	};

	const modelCard = () => {
		const item = provider();
		if (item.custom) return customCard(item);
		const rows = [providerRow()];
		if (item.missing) return group("对话模型（OpenAI 兼容）", rows, "这个服务商已经删除了，请重新选一家。", MODEL_HINT);
		rows.push(textRow({ title: "地址", name: "BaseURL", placeholder: "https://example.com/v1" }));
		rows.push(textRow({ title: "模型", name: "Model", placeholder: "必填", after: linkButton("选择", () => pickModel("chat")) }));
		rows.push(secretRow("密钥", item), clearKeyRow(item, "model"));
		return group("对话模型（OpenAI 兼容）", rows, "自己搭的服务不需要密钥时，密钥可以留空。\n地址写到 /v1 为止，只写域名会自动补上 /v1。\n需要额外请求头或请求体参数时，请通过「添加自定义服务商」配置。", MODEL_HINT);
	};

	const testCard = () =>
		card(
			{ title: "测试连接", hint: "直接试用上方未保存的设置。" },
			list([
				areaRow({ value: ui.testText, placeholder: "问点什么，不填就问「只回复：pong」", rows: 2, oninput: event => (ui.testText = event.target.value) }),
				actionRow(button({ text: "发送测试", primary: true, busy: ui.testBusy, onclick: runTest })),
				ui.testBusy ? wait("正在等待模型回答，最多 50 秒。") : ui.testResult ? testResultRow(ui.testResult) : null,
			]),
			foot("会带上 Siri 对话的系统提示词。"),
		);

	const imageCard = () => {
		const item = imageProvider();
		const chat = provider();
		const rows = [selectRow({ title: "服务商", name: "ImageProvider", options: providerOptions("ImageProvider", [{ value: "off", label: "不画图" }]), fallback: "off", after: renderPage })];
		if (item) {
			rows.push(textRow({ title: "模型", name: "ImageModel", placeholder: "必填", after: linkButton("选择", () => pickModel("image")) }));
			if (item.id !== chat.id) rows.push(secretRow("密钥", item), clearKeyRow(item, "image"));
			rows.push(areaRow({ value: ui.drawText, placeholder: "画什么，不填就画一只小企鹅", rows: 2, oninput: event => (ui.drawText = event.target.value) }));
			rows.push(actionRow(button({ text: "画一张试试", primary: true, busy: ui.drawBusy, onclick: runDraw })));
			if (ui.drawBusy) rows.push(wait("正在等待画图，最多 55 秒。"));
			else if (ui.drawResult) {
				const result = ui.drawResult;
				const meta = [result.ok ? "成功" : "失败", result.ms === undefined ? "" : seconds(result.ms), result.label ? result.label + SEP + result.model : "", result.ok ? result.width + "×" + result.height + SEP + Math.round(result.size / 1024) + " KB" : ""].filter(Boolean).join(SEP);
				rows.push(resultRow({ ok: result.ok, meta, body: result.ok ? "" : result.error, image: result.ok ? "data:" + result.mime + ";base64," + result.b64 : null }));
			}
		}
		const same = item && item.id === chat.id ? "和对话用的是同一套接口和密钥。\n" : "";
		return group("绘图（OpenAI /images/generations）", rows, item ? same + "对话模型需要支持工具调用，才能自己决定要不要画图。\n图片要小于 9 MB。" : "选一项，就能让 Siri 调用 OpenAI 兼容绘图接口画图。");
	};

	// ---------- 提示词页 ----------

	const PROMPTS = {
		SystemPrompt: { title: "Siri 对话提示词", builtin: () => (val("ImageProvider") && val("ImageProvider") !== "off" ? view.builtin.draw : view.builtin.plain), notes: "每次提问，手机上的当前时间会自动附在最后。" },
		ComposePrompt: { title: "写作工具提示词", builtin: () => view.builtin.compose, notes: "给写作工具里的「撰写」用。\n输出格式的要求（正文加三条修改建议）会自动附在后面，不用写。\n每次请求，手机上的当前时间会自动附在最后。" },
		VisionPrompt: { title: "视觉智能提示词", builtin: () => view.builtin.vision, notes: "给相机识图用，照片会连同提示词一起交给模型。\n每次请求，手机上的当前时间会自动附在最后。" },
	};

	const promptCard = name => {
		const def = PROMPTS[name];
		const builtin = def.builtin();
		const mode = ui.promptMode[name] || (val(name) ? "custom" : "builtin");
		const open = Boolean(ui.open[name]);
		const toggleOpen = () => {
			ui.open[name] = !open;
			renderOne("prompt:" + name);
		};
		const head = h(
			"div",
			{
				class: "card-head click",
				role: "button",
				tabindex: "0",
				"aria-expanded": open ? "true" : "false",
				onclick: toggleOpen,
				onkeydown: event => {
					if (event.key !== "Enter" && event.key !== " ") return;
					event.preventDefault();
					toggleOpen();
				},
			},
			grow(h("h2", {}, def.title), h("p", { class: "hint" }, mode === "custom" ? "自定义" + SEP + Array.from(val(name) || builtin).length + " 字" : "使用内置")),
			badge(mode === "custom" ? "自定义" : "内置", mode === "custom" ? "accent" : ""),
			h("span", { class: "chev" }, icon("chevron", 18)),
		);
		const body = open
			? [
					list([
						row(
							segmented(
								[
									{ value: "builtin", label: "内置" },
									{ value: "custom", label: "自定义" },
								],
								mode,
								pick => {
									ui.promptMode[name] = pick;
									if (pick === "builtin") edit(name, "");
									renderOne("prompt:" + name);
								},
							),
						),
						mode === "custom" ? areaRow({ value: val(name) || builtin, rows: 12, oninput: event => edit(name, event.target.value) }) : areaRow({ value: builtin, rows: 9, readonly: true }),
					]),
					foot((mode === "custom" ? "上面是内置提示词，可以直接在它的基础上改。\n全部删掉就等于用内置的。\n" : "这是内置提示词。想自己写，点上面的「自定义」。\n") + def.notes),
				]
			: [];
		return h("section", { class: "card" + (open ? " open" : "") }, head, ...body);
	};

	// ---------- 接管页 ----------

	const introCard = () => h("div", { class: "intro" }, h("p", {}, "这里决定哪些请求交给你的模型。"), h("p", {}, "靠请求里的 User-Agent 认出是哪个功能发的。"), h("p", {}, "关掉的那一项，原样交给千问。"), h("p", {}, "默认全部打开，改完要点「保存」。"));

	const featureCard = item => {
		const on = featureOn(item);
		return h(
			"section",
			{ class: "card" },
			h(
				"div",
				{ class: "card-head" },
				chip(FEATURE_ICON[item.id], on ? "" : "muted"),
				grow(h("h2", {}, item.name), h("p", { class: "hint" }, "识别：" + item.basis)),
				switchControl(on, item.name, next => {
					edit(item.arg, next ? "1" : "0");
					renderOne("feature:" + item.id);
				}),
			),
			h("div", { class: "explain" }, h("p", { class: "summary" }, item.summary), h("p", { class: "state" + (on ? " active" : "") }, item.on), h("p", { class: "state" + (on ? "" : " active") }, item.off)),
		);
	};

	// ---------- 设置页 ----------

	const generalCard = () => {
		const levels = [
			["OFF", "关闭"],
			["ERROR", "只记错误"],
			["WARN", "警告（默认）"],
			["INFO", "信息"],
			["DEBUG", "调试"],
			["ALL", "全部"],
		].map(([value, text]) => ({ value, label: text }));
		const rows = [
			textRow({ title: "最多等待（秒）", name: "Timeout", placeholder: String(view.limits.timeout.default), numeric: true }),
			textRow({ title: "回答长度上限", name: "MaxTokens", placeholder: "不限制", numeric: true }),
			textRow({ title: "请求策略", name: "Policy", placeholder: "自动" }),
			textRow({ title: "账号名", name: "AccountText", placeholder: "{model}" }),
			selectRow({ title: "日志等级", name: "LogLevel", options: levels, fallback: "WARN", after: () => {} }),
		];
		return group(
			"通用",
			rows,
			"最多等待：要等模型写完才会显示，范围 " + view.limits.timeout.min + " 到 " + view.limits.timeout.max + "。\n请求策略：连不上时，填你的代理策略组名称。\n账号名：显示在 iOS 设置里千问的账号处。可以用 {provider} 服务商、{model} 模型名，用「 · 」隔开。",
		);
	};

	const maintenanceCard = () => {
		const count = view.saved.filter(name => !name.startsWith("Custom")).length;
		const customs = idsOf(saved).length;
		return card(
			{ title: "维护" },
			list([actionRow(button({ text: "清除统计", onclick: clearStats }), button({ text: "恢复为" + source.name, danger: true, onclick: resetAll }))]),
			foot([count ? "面板里保存了 " + count + " 项设置，它们优先于" + source.name + "。" : "还没有在面板里保存过设置，现在用的都是" + source.name + "。", customs ? "另有 " + customs + " 个自定义服务商，恢复时会保留。" : ""].filter(Boolean).join("\n")),
		);
	};

	const aboutCard = () => card({ title: "关于" }, list([staticRow("版本", view.version || "开发版"), staticRow("接口规范", "OpenAI 兼容"), staticRow("运行位置", "你的手机（" + tool + " 本地）")]), foot("接管的请求在手机本地处理，不会发给千问。\n只有你选的模型服务商会收到问题。"));

	// ---------- 外观 ----------

	const glassApi = () => (typeof siriGlass === "undefined" ? null : siriGlass);

	const lookCard = () => {
		const api = glassApi();
		if (!api) return null;
		const minimal = api.look().theme === "minimal";
		const themeRow = row(
			label("主题"),
			segmented(
				[
					{ value: "glass", label: "高斯模糊" },
					{ value: "minimal", label: "简约" },
				],
				minimal ? "minimal" : "glass",
				pick => {
					api.set({ theme: pick });
					renderOne("look");
				},
			),
		);
		return card(
			{ title: "外观" },
			list([themeRow]),
			foot(minimal ? "简约主题使用纯色分组卡片并关闭背景动效，更省电。\n保存在当前浏览器，浅色与深色跟随系统。" : "高斯模糊主题使用半透明磨砂卡片与柔光动态背景。\n保存在当前浏览器，浅色与深色跟随系统。"),
		);
	};

	// ---------- 应用壳 ----------

	const PAGES = [
		{ id: "overview", label: "概览", glyph: "home", cards: ["hero", "stats", "takeover", "history"] },
		{ id: "models", label: "模型", glyph: "cpu", cards: ["model", "test", "image"] },
		{ id: "prompts", label: "提示词", glyph: "text", cards: ["prompt:SystemPrompt", "prompt:ComposePrompt", "prompt:VisionPrompt"] },
		{ id: "features", label: "接管", glyph: "toggle", cards: ["intro", "feature:vision", "feature:compose", "feature:chat", "feature:account"] },
		{ id: "settings", label: "设置", glyph: "sliders", cards: ["look", "general", "maintenance", "about"] },
	];

	const BUILDERS = { hero: heroCard, stats: statsCard, takeover: takeoverCard, history: historyCard, model: modelCard, test: testCard, image: imageCard, intro: introCard, look: lookCard, general: generalCard, maintenance: maintenanceCard, about: aboutCard };

	const build = id => {
		if (id.startsWith("prompt:")) return promptCard(id.slice(7));
		if (id.startsWith("feature:")) return featureCard(view.features.find(item => item.id === id.slice(8)));
		return BUILDERS[id]();
	};

	const logo = () => (brandIcons ? picture(brandIcons, "logo") : h("span", { class: "logo" }, icon("bolt", 20)));

	const statusPill = () => {
		if (!view.config.ok) return { text: "未配置", tone: "bad" };
		const off = view.features.filter(item => !item.enabled).length;
		if (off === 0) return { text: "运行中", tone: "good" };
		return { text: off === view.features.length ? "已全部关闭" : "部分已关闭", tone: "warn" };
	};

	const headerKids = () => {
		const pill = statusPill();
		const page = PAGES.find(item => item.id === ui.page);
		return [
			h("div", { class: "brand" }, logo(), h("div", { class: "brand-text" }, h("p", { class: "app-name" }, "Siri 大模型"), h("p", { class: "sub" }, view.config.label ? view.config.label + SEP + view.config.model : "还没选好服务商"))),
			h("h1", { class: "page-title" }, page.label),
			h("span", { class: "pill " + pill.tone }, pill.text),
		];
	};

	const navKids = () => [
		h("div", { class: "side-brand" }, logo(), h("span", {}, "Siri 大模型")),
		...PAGES.map(item => h("button", { type: "button", class: "tab", "aria-current": item.id === ui.page ? "page" : null, onclick: () => go(item.id) }, h("span", { class: "ico" }, icon(item.glyph, 22)), h("span", { class: "tab-label" }, item.label))),
	];

	const chrome = {};
	const slots = new Map();

	function renderAll() {
		chrome.header = h("header", { class: "appbar" });
		chrome.nav = h("nav", { class: "tabs", "aria-label": "页面" });
		chrome.page = h("div", { class: "page" });
		app.replaceChildren(h("div", { class: "shell" }, chrome.nav, h("main", { class: "main" }, chrome.header, chrome.page)));
		renderChrome();
		renderPage();
	}

	function renderChrome() {
		chrome.header.replaceChildren(...headerKids());
		chrome.nav.replaceChildren(...navKids());
	}

	function renderPage() {
		slots.clear();
		chrome.page.replaceChildren(
			...PAGES.find(item => item.id === ui.page).cards.flatMap(id => {
				const node = build(id);
				if (!node) return [];
				const slot = h("div", { class: "slot" }, node);
				slots.set(id, slot);
				return [slot];
			}),
		);
	}

	function renderOne(id) {
		if (view) slots.get(id)?.replaceChildren(build(id));
	}

	function go(id) {
		ui.page = id;
		renderChrome();
		renderPage();
		if (typeof window !== "undefined") window.scrollTo(0, 0);
	}

	// ---------- 保存栏、提示、过期 ----------

	const countEl = h("span", { class: "count" });
	const saveButton = h("button", { type: "button", class: "btn primary small", onclick: () => save() }, "保存");
	const bar = h("div", { class: "savebar", role: "region", "aria-label": "未保存的修改" }, countEl, h("button", { type: "button", class: "btn small", onclick: () => discard() }, "放弃"), saveButton);
	const toastEl = h("div", { class: "toast", role: "status" });
	layer.append(bar, toastEl);

	function syncBar() {
		const count = Object.keys(draft).length;
		bar.classList.toggle("show", count > 0 && view !== null);
		countEl.textContent = count + " 项未保存";
		saveButton.disabled = saving;
	}

	function toast(message, tone) {
		toastEl.textContent = message;
		toastEl.className = "toast show " + (tone || "");
		clearTimeout(toastTimer);
		toastTimer = setTimeout(
			() => {
				toastEl.className = "toast";
			},
			tone === "bad" ? 6000 : 2200,
		);
	}

	function notice(title, message) {
		app.replaceChildren(h("main", { class: "notice" }, logo(), h("h1", {}, title), h("p", {}, message)));
	}

	function expire() {
		view = null;
		closeSheet();
		syncBar();
		notice("链接已过期", "回到 iOS 设置，点千问的「反馈与申诉」。\n会重新打开设置面板。");
	}

	async function save() {
		saving = true;
		syncBar();
		const result = await api("save", { set: draft });
		saving = false;
		if (!result.ok) {
			syncBar();
			return toast(result.error, "bad");
		}
		view = result;
		draft = {};
		ui.promptMode = {};
		renderAll();
		syncBar();
		toast("已保存");
	}

	function discard() {
		draft = {};
		ui.promptMode = {};
		renderPage();
		syncBar();
	}

	// ---------- 操作 ----------

	function applyRuntime(result) {
		Object.assign(view, { status: result.status, config: result.config, stats: result.stats, history: result.history });
		for (const id of ["hero", "stats", "takeover", "history"]) renderOne(id);
		chrome.header.replaceChildren(...headerKids());
	}

	async function reloadStatus() {
		const result = await api("state");
		if (result.ok && view) applyRuntime(result);
	}

	async function runTest() {
		ui.testBusy = true;
		ui.testResult = null;
		renderOne("hero");
		renderOne("test");
		ui.testResult = await api("test", { values: draft, prompt: ui.testText });
		ui.testBusy = false;
		renderOne("hero");
		renderOne("test");
		reloadStatus();
	}

	async function runDraw() {
		ui.drawBusy = true;
		ui.drawResult = null;
		renderOne("image");
		ui.drawResult = await api("draw", { values: draft, prompt: ui.drawText });
		ui.drawBusy = false;
		renderOne("image");
	}

	async function clearStats() {
		if (!(await ask("清除统计", "清除累计次数、请求记录、最近一次请求和测试结果？", { confirm: "清除" }))) return;
		const result = await api("clear-stats");
		if (!result.ok) return toast(result.error, "bad");
		ui.testResult = null;
		applyRuntime(result);
		toast("已清除");
	}

	async function resetAll() {
		if (!(await ask("恢复为" + source.name, "清掉面板里保存的设置，" + source.reset + "？\n自定义服务商会保留。", { confirm: "恢复", danger: true }))) return;
		const result = await api("reset");
		if (!result.ok) return toast(result.error, "bad");
		view = result;
		draft = {};
		ui.promptMode = {};
		renderAll();
		syncBar();
		toast("已恢复");
	}

	// ---------- 弹层：选择模型 ----------

	function closeSheet() {
		ui.sheet = null;
		layer.querySelector(".sheet-mask")?.remove();
	}

	function openSheet(title) {
		const body = h("div", { class: "sheet-body" });
		const mask = h(
			"div",
			{
				class: "mask bottom sheet-mask",
				onclick: event => {
					if (event.target === mask) closeSheet();
				},
			},
			h("div", { class: "sheet", role: "dialog", "aria-label": title }, h("div", { class: "sheet-head" }, h("strong", {}, title), linkButton("取消", closeSheet)), body),
		);
		layer.querySelector(".sheet-mask")?.remove();
		layer.append(mask);
		return body;
	}

	async function pickModel(target) {
		const name = target === "image" ? "ImageModel" : modelName(provider());
		const sheet = { target, query: "", models: [], hidden: [], showAll: false };
		ui.sheet = sheet;
		const items = h("div", { class: "list boxed" });
		const search = h("input", {
			type: "search",
			class: "search",
			placeholder: "搜索",
			autocomplete: "off",
			autocapitalize: "off",
			autocorrect: "off",
			spellcheck: "false",
			oninput: () => {
				sheet.query = search.value;
				fill();
			},
		});
		const body = openSheet("选择模型");
		body.append(wait("正在向服务商获取模型列表……"));

		function fill() {
			const query = sheet.query.trim().toLowerCase();
			const pool = sheet.showAll ? [...sheet.models, ...sheet.hidden].sort() : sheet.models;
			const shown = pool.filter(id => id.toLowerCase().includes(query));
			const rows = shown.length
				? shown.slice(0, 200).map(id =>
						h(
							"button",
							{
								type: "button",
								class: "row pick",
								onclick: () => {
									edit(name, id);
									closeSheet();
									renderOne(target === "image" ? "image" : "model");
								},
							},
							id,
						),
					)
				: [h("div", { class: "row wait" }, pool.length || sheet.hidden.length ? "没有匹配的模型" : "服务商没有返回任何模型")];
			if (sheet.hidden.length && !sheet.showAll) {
				rows.push(
					h(
						"button",
						{
							type: "button",
							class: "row link-row",
							onclick: () => {
								sheet.showAll = true;
								fill();
							},
						},
						"显示另外 " + sheet.hidden.length + " 个（嵌入、语音、画图等）",
					),
				);
			}
			items.replaceChildren(...rows);
		}

		const result = await api("models", { values: draft, target });
		if (ui.sheet !== sheet) return;
		if (!result.ok) {
			body.replaceChildren(h("p", { class: "sheet-note bad" }, result.error));
			return;
		}
		sheet.models = result.models;
		sheet.hidden = result.hidden || [];
		body.replaceChildren(search, items);
		fill();
	}

	/** 新建一份自定义 OpenAI 兼容服务商，并选用它 */
	function addCustom() {
		const ids = idsOf(val);
		if (ids.length >= view.limits.custom) return toast("最多添加 " + view.limits.custom + " 个自定义服务商。", "bad");
		let id = "";
		while (!id || ids.includes(id) || idsOf(saved).includes(id)) id = (Math.random().toString(36).slice(2) + "000000").slice(0, 6);
		const names = ids.map(other => val(fieldName(other, "Name")));
		const base = "自定义服务商";
		let name = base;
		for (let number = 2; names.includes(name); number++) name = base + " " + number;
		edit("CustomIds", [...ids, id].join(","));
		edit(fieldName(id, "Name"), name);
		edit("Provider", "custom:" + id);
		renderPage();
	}

	async function deleteCustom(id) {
		const name = customItem(id, val).label;
		if (!(await ask("删除服务商", "把「" + name + "」从列表里去掉？\n点「保存」后才真的删除，点「放弃」可以恢复。", { confirm: "删除", danger: true }))) return;
		for (const field of view.customFields) delete draft[fieldName(id, field)];
		edit("CustomIds", idsOf(val).filter(other => other !== id).join(","));
		if (val("Provider") === "custom:" + id) edit("Provider", view.providers[0].id);
		if (val("ImageProvider") === "custom:" + id) edit("ImageProvider", "off");
		renderPage();
	}

	// ---------- 启动 ----------

	notice("正在载入", "稍等一下……");
	(async () => {
		const result = await api("state");
		if (!result.ok) {
			if (view === null && app.querySelector("h1")?.textContent === "正在载入") notice("打不开", result.error || "加载失败。");
			return;
		}
		view = result;
		renderAll();
		syncBar();
	})();
}
