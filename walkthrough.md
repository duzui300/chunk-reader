# Chunk Reader (v0.1.0) 交付与验证总览

根据设计方案及项目发起规范，已通过 **Herdr 多智能体编排调度** 顺利完成了 **Chunk Reader（英文意群分块阅读辅助插件）** 的全套代码开发、闭环代码审计与构建验证。

---

## 智能体协作流水线回顾

```mermaid
flowchart TD
    O[Orchestrator Antigravity<br/>主调度器 t2y] -->|1. 项目脚手架初始化<br/>Git / Manifest / Types / Config| S[Scaffolding]
    O -->|2. 委派开发任务| C[Implementer Claude Code<br/>t34]
    C -->|3. 初步完成代码构建<br/>24/24 测试通过| R[Reviewer Antigravity<br/>独立代码审查]
    R -->|4. 提出 3 项重构改进| C
    C -->|5. 完成缺陷修复与测试扩充<br/>27/27 测试通过| R
    R -->|6. 审查验收交付最终报告| O
    O -->|7. Git 完整归档与环境清理| Done[已就绪交付]
```

---

## 核心功能与架构实现

### 1. 高度解耦的可扩展分块架构 (`src/chunker/`)
- **统一抽象接口 (`IChunkerEngine`)**：统一入参 `chunk(text, options): Promise<TextChunk[]>`。
- **本地规则引擎 (`LocalRuleChunker`)**：
  - 基于 `compromise` 进行 POS 词性标注与句法边界识别。
  - 精确切分介词短语、动词短语、从属连词从句及长名词修饰语。
  - 支持 **Short (2~4词)**、**Standard (4~7词)**、**Long (7~12词)** 三档平滑粒度调整。
- **自定义 AI 引擎 (`OpenAICompatibleChunker`)**：
  - 支持在 Popup 界面自由配置任意兼容 OpenAI 规范的端点（OpenAI、DeepSeek、Ollama 本地大模型、LM Studio 等）。
  - 内置 LRU-200 结果缓存，并加入并发防重请求（In-flight de-duplication）。
  - 自动源文本字符偏移逆向对齐；遇网络断开或 Token 耗尽时**毫秒级平滑降级至本地规则引擎**，页面出现无感 Fallback 指示，阅读绝不卡顿。
- **预留插槽 (`SpacyChunker`)**：预留 spaCy WASM / 本地 sidecar 句法依存分析接口。

### 2. 零侵入 DOM 高亮与聚光灯聚焦 (`src/content/`)
- **CSS Custom Highlight API**：
  - 使用浏览器原生 `CSS.highlights.set('chunk-reader-active', range)`。
  - **绝不切分原生 TextNode，不向宿主页面注入任何 `<mark>` 或 `<span>` 标签**，完美兼容 React/Vue/Angular 单页应用、复杂富文本编辑器及各主流英文资讯站。
  - 样式通过构造样式表（`adoptedStyleSheets`）注入，支持 5 种精选荧光色（暖杏黄、薄荷绿、冰川蓝、薰衣草紫、珊瑚粉）。
  - **聚光灯模式（Spotlight Mode）**：可选暗化当前段落其余文字，强化视线锚定。

### 3. 多维交互模式 (`dom-locator.ts`, `pacer.ts`, `float-widget.ts`)
- **鼠标指针跟随**：`requestAnimationFrame` 节流监听，光标移到哪，高亮瞬时跟到哪。
- **键盘逐块步进**：`ArrowRight` / `ArrowLeft` 逐块切换，遇视口外部自动顺滑平卷（`scrollIntoView`）。
- **自动匀速推进（Auto-Pacer）**：
  - 空格键随时暂停/继续，按当前 chunk 词数动态换算毫秒步进时间：$T = (\text{words} / \text{WPM}) \times 60 \times 1000\text{ms}$。
  - 提词机式自动导引视线，彻底戒除逐词默读与回视重读。
- **页面悬浮控制胶囊**：Shadow DOM 隔离样式，支持触控拖拽（带 Pointer Capture 保护），可随时切换速度（±25 WPM）与粒度，可一键折叠收缩。

### 4. Background 代理与安全
- **CORS/CSP 绕过**：通过 `service-worker.ts` 代理 OpenAI HTTP 请求，不受宿主页面 CSP 策略限制。
- **跨窗口状态同步**：监听 `chrome.storage.onChanged`，在无法注入脚本的标签页（如 `chrome://`）修改设置也能同步全局工具栏扩展徽标。

---

## 验证与测试结果

| 验证项目 | 执行命令 | 状态 | 详情 |
| :--- | :--- | :---: | :--- |
| **Strict TypeScript 编译** | `npm run type-check` | ✅ PASSED | 0 Errors，类型完全收敛 |
| **自动化单元测试** | `npm test` | ✅ PASSED | 27 / 27 测试全部通过（76ms） |
| **Manifest V3 产物打包** | `npm run build` | ✅ PASSED | 输出 `dist/`，IIFE 独立打包，无跨域外部 Import |
| **语法静态检查** | `node --check dist/*.js` | ✅ PASSED | 所有打包 JS 脚本无语法错误 |
| **多智能体代码审查** | Antigravity Reviewer | ✅ PASSED | 识别并完成了 3 项架构健壮性重构 |

---

## 如何在浏览器中安装与使用

1. 打开 Chrome 或 Edge 浏览器，访问 `chrome://extensions`（或 `edge://extensions`）；
2. 开启右上角 **「开发者模式（Developer mode）」**；
3. 点击 **「加载已解压的扩展程序（Load unpacked）」**，选择本项目目录下的 **`dist`** 文件夹：
   ```text
   D:\herdrRepo\trySomething\dist
   ```
4. 将 **Chunk Reader** 扩展固定到浏览器工具栏；
5. 打开测试页面验证效果：
   - 在扩展详情中开启「允许访问文件网址（Allow access to file URLs）」；
   - 在浏览器中打开本地测试样本：
     ```text
     file:///D:/herdrRepo/trySomething/tests/fixtures/reading-sample.html
     ```
   - 或访问任意英文网页（如 Wikipedia、Medium、BBC）；
6. **快捷操作**：
   - 按快捷键 `Alt + C`：开启/暂停分块阅读模式；
   - 鼠标划过英文段落：当前意群即时荧光高亮；
   - 按 `ArrowRight` / `ArrowLeft`：手动逐块向前/向后阅读；
   - 按 `Space`（空格键）或点击悬浮胶囊播放按钮：启动 **Auto-Pacer 自动提词跳块**！
