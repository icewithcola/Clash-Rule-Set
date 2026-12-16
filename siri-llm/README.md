# Siri LLM（OpenAI-Compatible · Stash 专用版）

基于上游 [`githubdulong/Script/BabyBackup/siri-llm`](https://github.com/githubdulong/Script/tree/master/BabyBackup/siri-llm) 裁剪整理：

- **仅保留 Stash**：只生成 [Siri.LLM.stoverride](file:///home/kagura/repo/clash_config/Clash-Rule-Set/siri-llm/Siri.LLM.stoverride) 与对应的打包脚本（`dist/SiriLLM.*.js`），移除 Surge / Loon / Quantumult X 模块与兼容分支。
- **仅保留自定义 OpenAI-Compatible**：移除所有内置商业服务商预设与余额查询，仅通过你自己的 OpenAI 兼容接口接入对话（`/chat/completions`）、识图（Vision）、绘图（`/images/generations`）与模型列表（`/models`）。

## 安装与使用（Stash）

在 Stash 中导入覆写：

```text
https://raw.githubusercontent.com/icewithcola/Clash-Rule-Set/master/siri-llm/Siri.LLM.stoverride
```

### 覆写参数

| 参数 | 说明 |
| --- | --- |
| `BaseURL` | OpenAI 兼容接口地址，写到 `/v1` 为止（仅填域名会自动补 `/v1`） |
| `ApiKey` | 接口密钥（自建无鉴权服务可留空） |
| `Model` | 对话模型名称 |
| `ImageProvider` | 绘图开关：`off`（不画图，默认）或 `default`（使用上面的接口与密钥） |
| `ImageModel` | 绘图模型名称（启用绘图时必填，调用 `/images/generations`） |
| `SystemPrompt` / `ComposePrompt` / `VisionPrompt` | Siri 对话 / 写作工具 / 视觉智能提示词（留空使用内置） |
| `MaxTokens` / `Timeout` / `Policy` | 长度上限、超时秒数（10–110，默认 60）、策略组 |
| `AccountText` | 设置页账号名模板（默认 `{model}`，支持 `{provider}` 与 `{model}`） |
| `EnableChat` / `EnableCompose` / `EnableVision` / `EnableAccount` | 四项接管开关（默认全部开启） |
| `LogLevel` | 日志等级（默认 `WARN`） |

### 网页设置面板

在 iOS 中打开 **设置 > 千问 > 反馈与申诉**，即可进入本地配置面板：

- 配置默认 OpenAI 兼容接口、测试连通性、拉取模型列表并试画图片；
- 点击 **服务商 > + 添加自定义服务商……** 可新增多份自定义 OpenAI 兼容配置，并独立设置 `Vision`、自定义 `User-Agent`、额外请求头、额外请求体参数（JSON）与长度字段（`max_tokens` / `max_completion_tokens`）。

## 本地开发与构建

```bash
cd siri-llm
npm test
SCRIPT_BASE=https://raw.githubusercontent.com/icewithcola/Clash-Rule-Set/master/siri-llm/dist npm run build
```

## 许可说明

沿用原项目的 MIT 许可证（见 `LICENSE`、`NOTICE` 与 `licenses/NSNanoCat-util.txt`）。
