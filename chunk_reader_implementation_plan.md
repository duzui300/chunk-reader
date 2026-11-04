# 英文意群分块阅读插件 (Chunk Reader) 实施计划 (v2 模块化抽象架构)

帮助英语学习者摆脱逐词阅读习惯，建立以「意群（Chunk）」为单位的快速阅读视觉反射。

---

## 目标概述 (Goal Description)

构建一个现代 Chrome / Edge 浏览器扩展（Manifest V3），核心重点在于**高度解耦与可扩展的意群分析架构**：

1. **统一意群分析抽象层 (`IChunkerEngine` & `ChunkerRegistry`)**：
   - 将所有分块算法统一为插件化适配器接口，便于随时接入新的自然语言处理库或模型。
   - **引擎 1（默认/内置/离线）**：基于本地轻量级 NLP 规则库（Compromise.js + 介词短语/动词短语/从句切分算法），纯前端运行、零延迟、保护隐私。
   - **引擎 2（已实现）**：**OpenAI Compatible 自定义 AI 引擎**。用户可自由配置 API Base URL（支持 OpenAI、DeepSeek、Ollama、SiliconFlow、LM Studio 等）、API Key、模型名称，附带句子/段落级 LRU 缓存与网络失败平滑降级机制。
   - **引擎 3（预留规划/架构已支持）**：**spaCy 适配层 (WASM / 本地 Python 服务)**，标准接口预留，后续可无缝插拔接入更强大的句法依存树解析。
2. **意群粒度调节**：提供「精细（2~4词）」、「标准（4~7词）」、「高阶（长短语/子句）」三档分块粒度。
3. **视觉无损高亮（Zero-DOM Mutation）**：
   - 优先采用现代 **CSS Custom Highlight API** (`CSS.highlights`) 与 Range 计算，绝不修改破坏网页原生 DOM 节点（彻底避免 React/Vue 页面崩溃或排版错位）。
   - 视觉样式支持：柔和荧光高亮配色（多主题可选）+ 可选「聚光灯聚焦模式」（暗化当前意群以外的文字）。
4. **多维交互与阅读推进**：
   - **鼠标跟随模式**：鼠标指针指到哪里，毫秒级高亮对应意群。
   - **键盘步进模式**：左右方向键 / Space 键逐块前后步进跳转。
   - **自动匀速推进（Auto-Pacer）**：支持设定 WPM（每分钟词数），一键开启提词机式匀速自动跳块，强迫视线跟进，消除回视重读。
5. **灵活控制**：全局快捷键（`Alt + C`）、页面悬浮极简胶囊控制条、扩展弹窗（Popup）设置面板。

---

## 架构与技术栈设计

```mermaid
flowchart TD
    subgraph UI & Controls
        P[Popup 设置面板<br/>含 OpenAI Compatible 配置]
        W[页面悬浮控制胶囊 Float Pill]
        K[快捷键监听 Alt+C / Arrows / Space]
    end

    subgraph Core Engine
        M[Content Script 主控制器]
        DOMScanner[DOM 文本定位与 Range 映射器]
        Pacer[Auto-Pacer 定速自动推进器]
    end

    subgraph Chunker Architecture [意群分析抽象层]
        Registry[ChunkerRegistry 分块引擎注册中心]
        IEngine[<<interface>> IChunkerEngine]
        
        LocalNLP[LocalRuleChunker<br/>Compromise.js 本地规则]
        OpenAIChunker[OpenAICompatibleChunker<br/>自定义 API: DeepSeek/OpenAI/Ollama]
        SpacyChunker[SpacyChunker<br/>预留接口: WASM / Local Backend]
        
        Registry --> IEngine
        IEngine <|.. LocalNLP
        IEngine <|.. OpenAIChunker
        IEngine <|.. SpacyChunker
    end

    subgraph Renderer
        CSSHighlight[CSS Custom Highlight API]
        Spotlight[聚光灯暗化遮罩 Spotlight Overlay]
    end

    P -->|保存配置 & API Key| Storage[(chrome.storage.local)]
    Storage -->|实时同步| M
    W & K -->|控制指令| M
    M --> DOMScanner
    DOMScanner --> Registry
    M --> Pacer
    Registry -->|输出标准化 TextChunk[]| Renderer
    Renderer --> CSSHighlight & Spotlight
```

---

## 拟建文件结构与代码方案 (Proposed Changes)

项目位于当前工作区根目录，基于 Vite + TypeScript 构建 Manifest V3 扩展：

### 目录结构
```text
D:\herdrRepo\trySomething\
├── package.json
├── tsconfig.json
├── vite.config.ts
├── manifest.json
├── chunk_reader_implementation_plan.md
├── src/
│   ├── background/
│   │   └── service-worker.ts              # 后台通信与扩展图标状态管理
│   ├── popup/
│   │   ├── popup.html                     # 弹出设置面板（引擎选择、API配置、主题、粒度）
│   │   ├── popup.ts                       # 设置项读写与连通性测试
│   │   └── popup.css                      # 弹出面板精致样式
│   ├── content/
│   │   ├── content.ts                     # 内容脚本主入口，挂载与事件调度
│   │   ├── content.css                    # 悬浮胶囊与高亮聚光灯样式
│   │   ├── float-widget.ts                # 页面边角悬浮控制器（播放/暂停/速度/粒度）
│   │   ├── dom-locator.ts                 # 光标点/文本 Range 定位计算器
│   │   ├── pacer.ts                       # 自动匀速推进计时控制器
│   │   └── renderer.ts                    # CSS Highlight 与高亮渲染管理
│   ├── chunker/                           # 核心抽象层与分块实现
│   │   ├── types.ts                       # 意群数据结构与选项定义
│   │   ├── base.ts                        # IChunkerEngine 接口与基础抽象类
│   │   ├── registry.ts                    # 引擎注册与工厂分发器
│   │   ├── engines/
│   │   │   ├── local-rule-chunker.ts      # 默认引擎：Compromise.js 语法规则切分
│   │   │   ├── openai-compatible-chunker.ts # OpenAI 兼容 API 引擎（带 LRU 缓存）
│   │   │   └── spacy-chunker.ts           # 预留规划：spaCy 适配接口桩
│   │   └── utils/
│   │       └── lru-cache.ts               # 分块结果内存缓存，降低 API 调用延迟与开销
│   └── utils/
│       ├── storage.ts                     # chrome.storage 配置管理与默认值
│       └── throttle.ts                    # 鼠标移动与渲染节流工具
```

---

### 组件实现细则

#### 1. 分块抽象层与模块化设计 (The Extensible Chunker Architecture)

#### [NEW] `src/chunker/types.ts`
```typescript
export interface TextChunk {
  text: string;
  startOffset: number; // 文本相对父段落或文本节点的起始字符偏移
  endOffset: number;   // 结束字符偏移
  wordCount: number;
}

export type Granularity = 'short' | 'standard' | 'long';

export interface ChunkOptions {
  granularity: Granularity;
}

export interface OpenAIConfig {
  baseUrl: string;       // 如 https://api.openai.com/v1 或 http://localhost:11434/v1
  apiKey: string;
  model: string;         // 如 gpt-4o-mini, deepseek-chat, llama3
  timeoutMs?: number;
}
```

#### [NEW] `src/chunker/base.ts`
```typescript
import { TextChunk, ChunkOptions } from './types';

export interface IChunkerEngine {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  
  /**
   * 将一段连续的英文文本拆分成意群数组
   * @param text 输入的段落或句子
   * @param options 粒度等配置项
   */
  chunk(text: string, options: ChunkOptions): Promise<TextChunk[]>;
}
```

#### [NEW] `src/chunker/registry.ts`
- 管理所有注册的引擎实例（`Map<string, IChunkerEngine>`）。
- 当前激活引擎动态切换。
- **平滑降级机制**：若用户选择的外部 AI 引擎因网络错误、Token 不足或超时未响应，自动静默降级为 `local-rule-chunker`，并在控制台/UI给出友好状态指示，确保用户阅读过程丝毫不受卡顿影响。

#### [NEW] `src/chunker/engines/local-rule-chunker.ts`
- 基于 `compromise` 的本地句法与短语切分引擎：
  - 介词短语（*in the middle of the night*）
  - 名词短语组合（*the ambitious young scientist*）
  - 复合谓语动词短语（*has been carefully examining*）
  - 从属连词与从句引导词（*although*, *because*, *which*, *that*）
  - 根据 Short (2~4词)、Standard (4~7词)、Long (7+词) 进行合并与分割，纯本地毫秒级输出。

#### [NEW] `src/chunker/engines/openai-compatible-chunker.ts`
- 完美兼容 OpenAI 标准 API 规范（`/v1/chat/completions`）。
- 结合内置的高性能 `LRUCache`：对阅读页面的段落/句子分块结果进行哈希缓存，避免重复请求。
- 经过优化的 Few-Shot Prompt，指示模型以 JSON 数组形式直接输出 chunk 切分文本与索引。

#### [NEW] `src/chunker/engines/spacy-chunker.ts`
- 预留实现的抽象适配器，定义 spaCy 依存句法树（Dependency Parse）切分逻辑的接口规范，未来可直接接入 spaCy WASM（如 `spacy-web`）或本地 sidecar 服务。

---

#### 2. DOM 定位与零破坏渲染 (DOM Locator & Renderer)

#### [NEW] `src/content/dom-locator.ts`
- 鼠标跟随：监听 `mousemove` 事件（通过 `requestAnimationFrame` 节流）。
- 调用 `document.caretPositionFromPoint`（或 `caretRangeFromPoint`）获取鼠标当前的 TextNode 及 offset。
- 检索该 TextNode 所在段落的 Chunk 缓存，毫秒级定位当前意群。

#### [NEW] `src/content/renderer.ts`
- 利用现代浏览器的 **CSS Custom Highlight API** (`CSS.highlights`) 注册 `::highlight(active-chunk)`。
- 将当前 Chunk 构造成 `Range` 对象加入全局 Highlight 集合。
- 针对聚光灯模式（Spotlight Mode）：注入轻量级的遮罩或通过 `::highlight(dim-text)` 将段落其他部分施加半透明淡化，使视线完全聚焦在当前 chunk。
- **零 DOM 破坏**：绝不分裂原生 TextNode，绝不插入 `<mark>` 或 `<span>` 标签，网站原生 React/Vue 事件与布局 100% 保持完好。

---

#### 3. 自动定速推进与悬浮控件 (Pacer & Float Widget)

#### [NEW] `src/content/pacer.ts`
- 自动按 WPM 推进：计算每个 chunk 停留时间 $T = (\text{chunk词数} / \text{WPM}) \times 60 \times 1000 \text{ ms}$。
- 支持按键 `Space` 触发播放/暂停。
- 自动平滑滚动视图（`scrollIntoView({ behavior: 'smooth', block: 'center' })`），确保高亮始终处于视线舒适区。

#### [NEW] `src/content/float-widget.ts`
- 页面右下角精致悬浮胶囊：
  - 运行状态指示灯
  - 播放/暂停按钮（触发 Auto-Pacer）
  - 速度调节按钮（如 `250 WPM`）与 +/-
  - 粒度快捷切换按钮（S / M / L）
  - 可拖拽与最小化。

---

#### 4. 扩展弹窗与配置系统 (Popup & Storage)

#### [NEW] `src/popup/popup.html`, `popup.ts`, `popup.css`
- **分块引擎选择器**：
  - 本地规则引擎 (Compromise NLP)
  - 自定义 AI (OpenAI Compatible)
  - （置灰预留）spaCy 深度句法引擎 (Coming Soon)
- **OpenAI Compatible 配置面板**（选择 AI 引擎时展开）：
  - API Base URL 输入框（默认 `https://api.openai.com/v1`，示例支持 DeepSeek、Ollama 等）
  - API Key 输入框（密码遮掩显示）
  - Model Name 输入框（如 `deepseek-chat`, `gpt-4o-mini` 等）
  - 「测试连通性」按钮（发送最小化请求检测配置是否正确）
- **视觉主题选择**：暖杏黄、薄荷绿、冰川蓝、薰衣草紫、珊瑚粉。
- **聚光灯聚焦模式开关**。
- **默认 WPM 速度滑块**。

---

## 验证与测试计划 (Verification Plan)

### 1. 自动化构建与类型验证
```powershell
npm run build
```
- 确保 TypeScript 严格类型检查通过，Vite 正常打包出 Manifest V3 `dist` 产物。

### 2. 本地测试页面验证
- 在 `tests/fixtures/reading-sample.html` 准备包含不同文体与排版的测试英文长文。
- 在 Chrome / Edge 以「加载已解压的扩展程序」载入 `dist/` 验证各功能点。

### 3. 功能点验收清单
- [ ] **引擎模块化与切换**：验证在 Popup 中切换「本地规则」与「OpenAI Compatible」，分块服务无缝切换。
- [ ] **OpenAI 兼容性测试**：配置自定义 API（如 DeepSeek 或 OpenAI），验证是否正常返回意群切分且自动写入缓存；测试无网络或 Key 错误时自动降级到本地规则。
- [ ] **粒度调节**：切换 S / M / L，验证意群长度从 2~3 词自然过渡到 5~8 词。
- [ ] **鼠标跟随与键盘步进**：光标移动流畅跟随高亮；按左右键前后跳块。
- [ ] **Auto-Pacer 定速推进**：按空格键启动自动推进，段落间自动跨越滚动。
- [ ] **零侵入与兼容性**：测试主流新闻/知识站点（Medium, Wikipedia, Github Readme），确认页面结构与富文本组件完好无损。
x
