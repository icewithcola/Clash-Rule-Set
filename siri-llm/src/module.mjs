import { ARGUMENTS, ON_OFF } from "./arguments.mjs";
import { ENTRY_PATH, IMAGE_HOST, OAUTH_HOST, PATTERNS, SIRI_HOST } from "./constants.mjs";

const NAME = "Siri 大模型";
const AUTHOR = "baby (OpenAI-Compatible Stash Fork)";
const HOMEPAGE = "https://github.com/icewithcola/Clash-Rule-Set/tree/master/siri-llm";
const ICON = "https://raw.githubusercontent.com/icewithcola/Clash-Rule-Set/master/siri-llm/docs/icon.png";
const HOSTS = [SIRI_HOST, OAUTH_HOST, IMAGE_HOST];
/** iOS 设置里「千问 > 反馈与申诉」打开的地址，会直接跳到设置面板（Stash 磁贴点一下就到） */
const ENTRY_URL = `https://${OAUTH_HOST}${ENTRY_PATH}`;

/** 四个拦截点 */
const HOOKS = [
	{ name: "request", pattern: PATTERNS.request, body: 4194304, timeout: 120 },
	{ name: "account", pattern: PATTERNS.account, timeout: 30 },
	{ name: "image", pattern: PATTERNS.image, binary: true, timeout: 30, logOnly: true },
	{ name: "web", pattern: PATTERNS.web, body: 262144, timeout: 70 },
];

const WHAT = "把 Siri 的通用问答和画图改成用你自己的 OpenAI 兼容大模型，写作工具和视觉智能也一并接管，每一项都能单独开关。";
const MODELS = "支持自定义 OpenAI 兼容接口（/chat/completions 与 /images/generations），设置面板里还能添加多份自定义配置。";

/** 脚本的地址：给了前缀就是网址，没给就是文件名 */
const scriptUrl = scriptBase => name => {
	const file = `SiriLLM.${name}.js`;
	return scriptBase ? `${scriptBase.replace(/\/+$/, "")}/${file}` : file;
};

/** 图标地址：脚本前缀末尾的 /dist 换成 /docs/icon.png；前缀不是这个形状（或没给）就没有图标 */
const iconUrl = scriptBase => (/\/dist\/*$/.test(scriptBase) ? ICON : "");

/** YAML 的单引号字符串：里面的单引号写两个 */
const yamlText = text => `'${text.replaceAll("'", "''")}'`;

/** 说明里列选项的行（├ 值: 文字），取出值和文字，「（默认）」不要 */
const CHOICE = /^\s*[├└]\s*([^\s:]+):\s*(.+)$/;
const choiceOf = line => {
	const found = CHOICE.exec(line);
	return found && [found[1], found[2].replace("（默认）", "")];
};

/** 说明的每一行去掉树形符号，接成一句：行尾没有标点的，下一行前面补「；」 */
const joinNote = lines => lines.map(line => line.replace(/^\s*[├└]\s*/, "")).reduce((text, line) => text + (text && !/[。！？；]$/.test(text) ? "；" : "") + line, "");

/** 一条 Stash 覆写参数：1 / 0 的做成开关，能选几个值的做成单选列表，其余是输入框；标题取说明的第一行 */
function stashArgument({ name, value, options, desc }) {
	const choices = new Map(desc.map(choiceOf).filter(Boolean));
	const kind = !options ? "input" : options.join() === ON_OFF.join() ? "switch" : "select";
	const lines = desc.slice(1);
	const note = kind === "switch" ? [...choices].map(([key, text]) => `${key === ON_OFF[0] ? "开启" : "关闭"}：${text}`).join("；") : joinNote(kind === "select" ? lines.filter(line => !choiceOf(line)) : lines);
	return [
		`  ${name}:`,
		`    type: ${kind}`,
		`    title: ${yamlText(desc[0])}`,
		...(note ? [`    description: ${yamlText(note)}`] : []),
		...(kind === "switch" ? [`    default: ${value === ON_OFF[0]}`] : value ? [`    default: ${yamlText(value)}`] : []),
		...(kind === "select" ? ["    options:", ...options.flatMap(option => [`      - value: ${yamlText(option)}`, ...(choices.has(option) ? [`        label: ${yamlText(choices.get(option))}`] : [])])] : []),
	];
}

/** 脚本的 argument：Stash 把每个 ${args.X|json} 换成参数的 JSON 值，脚本拿到的是一段 JSON 文本 */
const stashJson = names => yamlText(`{${names.map(name => `"${name}":\${args.${name}|json}`).join(",")}}`);

/**
 * 生成 Stash 覆写（.stoverride）的文本。覆写参数（Stash 5.0 起）和网页设置面板各能改一份；首页磁贴显示状态，点一下打开设置面板。
 * @param {{version:string,date:string,scriptBase?:string}} options date 只取日期；scriptBase 是脚本网址前缀
 * @returns {string} 覆写文件内容
 */
export function renderStash({ version, date, scriptBase = "" }) {
	const at = scriptUrl(scriptBase);
	const icon = iconUrl(scriptBase);
	const names = ARGUMENTS.map(({ name }) => name);
	const scripts = HOOKS.flatMap(({ name, pattern, body, binary, timeout, logOnly }) => [
		`    - match: ${yamlText(pattern)}`,
		`      name: SiriLLM.${name}`,
		"      type: request",
		...(body ? ["      require-body: true", `      max-size: ${body}`] : []),
		...(binary ? ["      binary-mode: true"] : []),
		`      timeout: ${timeout}`,
		`      argument: ${stashJson(logOnly ? ["LogLevel"] : names)}`,
	]);
	const providers = [...HOOKS.map(({ name }) => name), "panel"].flatMap(name => [`  SiriLLM.${name}:`, `    url: ${at(name)}`, "    interval: 86400"]);
	return [
		`name: ${yamlText(NAME)}`,
		`desc: ${yamlText(`${WHAT}${MODELS}密钥和模型名可以在覆写参数里填，也可以在设置面板里改：iOS 设置 > 千问 > 反馈与申诉。状态看首页的磁贴。`)}`,
		`author: ${yamlText(AUTHOR)}`,
		`homepage: ${yamlText(HOMEPAGE)}`,
		...(icon ? [`icon: ${yamlText(icon)}`] : []),
		"category: 'AI'",
		`date: ${yamlText(date.slice(0, 10))}`,
		`version: ${yamlText(version)}`,
		"arguments-version: 1",
		"arguments:",
		...ARGUMENTS.flatMap(stashArgument),
		"",
		"http:",
		"  mitm:",
		...HOSTS.map(host => `    - ${host}`),
		"  script:",
		...scripts,
		"",
		"tiles:",
		"  - name: SiriLLM.panel",
		"    interval: 600",
		`    title: ${yamlText(NAME)}`,
		"    content: '点一下打开设置面板'",
		"    icon: 'waveform'",
		"    backgroundColor: '#636366'",
		`    url: ${yamlText(ENTRY_URL)}`,
		`    argument: ${stashJson(names)}`,
		"",
		"script-providers:",
		...providers,
		"",
	].join("\n");
}
