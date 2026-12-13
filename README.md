# Pocket Tavern · 私人玩卡空间

专为导入重度 PNG 角色卡打造的轻量级私人 AI 角色扮演网站，纯本地存储 + 一键导出/导入备份，支持直接部署到 Netlify（内置防跨域流式转发代理）。

## 核心特性

- **无损角色卡导入**：浏览器本地读取 PNG V2 (`chara`) / V3 (`ccv3`) 元数据与 `.json` 角色卡。
- **重度卡内核兼容**：
  - 世界书（Lorebook）关键词/递归扫描与 `before_char` / `after_char` / `at_depth` 注入
  - 区分仅显示（`markdownOnly`）与仅发送（`promptOnly`）的正则脚本管线
  - 沙盒 `iframe` 渲染状态栏与开场白页面，支持 `jQuery ($)`、`Lodash (_)`、`Mvu` 与常用 `TavernHelper` 接口（`getChatMessages`、`setChatMessage`、`triggerSlash`、`getVariables` 等）
  - 内置 MVU 变量引擎（YAML `[initvar]` 初始化 + `<UpdateVariable><JSONPatch>` 自动增量更新）
- **多接口支持**：
  - **Gemini 中转站**：同时支持 OpenAI 兼容格式与 Gemini 原生 `generateContent` 协议（含关闭安全过滤选项）
  - **DeepSeek 官方接口**：原生支持 `deepseek-chat` 与 `deepseek-reasoner`（含思考过程折叠显示）
  - **通用 OpenAI 兼容中转站**
- **纯本地存储与跨设备迁移**：基于浏览器 `IndexedDB` 保存全部角色卡、世界书、变量与聊天记录，支持一键导出/导入 `.json` 全量备份。

## 本地运行

```bash
npm install
npm run dev
```

## Netlify 部署步骤

1. 将本文件夹推送到你的 GitHub 仓库（或直接拖进 Netlify Drop / Git 关联部署）。
2. 构建配置已通过 `netlify.toml` 自动预设：
   - **Build command**: `npm run build`
   - **Publish directory**: `dist`
   - **Functions directory**: `netlify/functions`
3. **（强烈建议）设置访问密码**：
   - 在 Netlify 后台打开 **Site configuration → Environment variables**
   - 新增变量 `ACCESS_PASSWORD`，填入你自己的密码
   - 部署完成后打开网站，在右上角 **设置 → 代理访问密码** 里填入相同密码，防止别人扫到链接蹭用你的代理接口。
