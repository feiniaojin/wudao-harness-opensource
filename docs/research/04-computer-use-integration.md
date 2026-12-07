# ω99-135 — computer-use（模型控屏）整合调研

日期 2026-09-06 · 状态：调研完成，只读未写产品代码 · 范围：自有地基 + 本地参考 + 外部生态 + 三路径对比

---

## ① 问题定义（buddy 托付闭环视角）

buddy 模式的承诺是「用户一句话委托 → agent 出真交付物」。今天这条闭环只覆盖了
agent 自己能够到的世界：工作区文件（write/edit/make_xlsx…）、以及一个受控浏览器
（packages/browser 的六工具）。两类委托过不去：

1. **桌面 app 的委托**。用户说「把这份表格整理进 Numbers」「在企业微信里把这个月
   账单发给财务」——目标 app 没有 API、没有 DOM，现有工具面完全够不着。这不是
   长尾：中文用户的日常事务大量落在微信/钉钉/企业微信/Photoshop/报税客户端这类
   无自动化接口的桌面 app 上。
2. **视觉验证的缺失**。即使浏览器内，ref 快照是 DOM 文本投影——canvas 渲染的页面
   （在线设计工具、部分国内后台）、反爬遮挡、shadow DOM 漏抓，ref 快照会失明。
   模型「看不到用户看到的东西」，就无法对交付物做最后的自查。

所以 computer-use 不是「多一个炫技工具」，而是补上托付闭环的第三块地图（文件 /
浏览器 / 桌面），同时给前两块补上视觉这个兜底感官。要回答的问题是：**以多小的
安全面、多真的可用性，先把这条路打开一个口子。**

## ② 自有地基现状（盘点结论：比预期厚）

### packages/browser（ω99-112/114）
- **port.ts**：`BrowserPort`/`PageHandle` 是 playwright 严格子集（goto/title/evaluate/
  click/fill/text/press/close + url），playwright-core 动态 import（静态图不含 9MB 驱动），
  persistent profile fail-closed（无 userDataDir 拒绝启动，绝不静默 ephemeral）。
- **runtime.ts**：closed→launching→open 状态机、launch-once memoize、10min idle reaper、
  exit hook、snapshot ref store + 导航即作废；kernel 解析序 env→已下载→registry，
  首用自动下载 Chromium 到 `~/.wudao-desktop/browser`。
- **snapshot.ts**：COLLECT_SCRIPT 注入 page.evaluate，给可见可点元素打
  `data-wudao-ref=eN`（≤200 元素、12k char 预算）。**纯 DOM 文本投影，无截图、无坐标。**
- **tools.ts**：6 工具（open/snapshot/click/type/scroll/close），ref 纪律（绝不 CSS
  selector）、stale-ref 诚实错误、password fail-closed（模型永不代打密码）、提交类
  动作交 CLI 层 DEFAULT_ASK 确认。
- **离「视觉驱动」差的**：PageHandle 缺 `screenshot()`；snapshot 缺元素 bbox 坐标；
  工具面缺「按坐标点击」。其余地基（runtime 生命周期/权限确认/预算纪律）全部复用。

### apps/desktop（Tauri 侧）——两块现成的系统接口底座
- **src/screenshot.rs（ω99-116 截图快问）**：全局热键 ⌥⌘S → `screencapture -i` →
  png bytes → composer rail。已处理 TCC 屏幕录制被拒（空文件检测→诚实提示）、
  Esc 取消、png mime 钉死。**是用户主动选区截图，不是 agent 主动全屏截图**——但
  证明 screencapture runner + TCC 权限引导已经踩通。
- **src/selection.rs（ω99-110 划词助手）**：hand-rolled macOS AX FFI（**零 crate**，
  纪律：唯一新 crate 是 global-shortcut），AXIsProcessTrusted 探测 + 焦点元素选中
  文本读取，未授权→guide payload（宠物弹权限引导卡）。**只读 selected text，
  无 AX 树遍历/点击/输入**。linkability 教训已沉淀（test profile 会掩盖 FFI 断链）。
- **capabilities**：pet.json 已含 `allow-open-accessibility-settings`；main.json 有
  dialog/notification/event/reveal-path；remote 规则已放行 `http://127.0.0.1:*`
  （sidecar origin）。新增 Tauri command 只需 permission toml + capability 追加。

### packages/providers——图像输入已是成品
- **openai-compatible.ts**：image_url 全链路，`ImageRequestContext`（data-URL resolver +
  累计 20MiB 预算 + 超限 offload 成文字占位）。
- **models.ts**：vision 模型注册表已认 GLM-4V 系（glm-4v/4v-plus/4v-flash）与 Qwen-VL
  系（qwen-vl-plus/max/ocr + 前缀正则 glm-[\d.]+v / qwen[\d.]*-vl / qvq）。
- **anthropic.ts**：Anthropic wire fail-closed images gate（明确报错，不静默丢图）。

### 权限管线接入点（packages/cli/src/permission.ts）
- `FILE_EDIT_TOOLS`(L72) / `READ_TOOLS`+`WORKSPACE_TOOLS`(L81)：工具类别 Set 的先例。
- `DEFAULT_ASK_TOOLS`(L594) + `isBrowserAskClass`(L596)：browser_click、以及
  browser_type+submit:true 这种**参数级 ask**——computer-use 的点击/输入可以完全
  沿用这个模式（工具名 Set + 参数谓词），无需新管线层。

**结论**：视觉驱动浏览器 ≈ 只差「截图 + 坐标」两个动作；桌面控屏的 TCC 双权限
（屏幕录制 + 辅助功能）引导 UX 已存在。真正从零开始的只有：AX 写侧（点击/输入）、
坐标映射层、视觉 grounding 的模型路由。

## ③ 生态现状与规范摘要

### Anthropic computer-use 工具规范（事实上的行业契约）
最新版 **`computer_toolset_20260801`**（单 tools 条目声明，无需 beta header；旧版
`computer_20251124` 仍可用）。17 个成员工具：screenshot / zoom(region) /
left·right·middle·double·triple_click / left_click_drag / mouse_move /
left_mouse_down·up / cursor_position / scroll(direction+amount) / type / key /
hold_key / wait。关键约定：
- **坐标 = 所回传截图的像素空间**（非归一化、原点左上）；zoom 后坐标仍在全图空间。
- 分辨率建议 1280×720 档；新模型长边 ≤2576px / ≤4784 visual tokens（⌈w/28⌉×⌈h/28⌉），
  超限直接 validation error，**必须预缩放**；>20 张图触发更严限制。
- 三大已知坑：①缩放了截图必须把模型坐标除回 scale 再点击；②macOS Retina DPR=2
  要么截图减半要么坐标减半；③历史截图剪枝要按批（如每 25 轮留 3），逐轮剪枝
  会打碎前缀缓存。**这三坑与 wudao 的缓存不变量（M24）和 providers 的 20MiB
  image budget 直接同构——我们的 canonical serializer + 轮界时机纪律正好用上。**

### 开源生态一句话定位
- **Agent-S / Agent S3**（simular-ai）：跨 Win/mac/Linux 的 SOTA 开源 computer-use
  框架，动态知识 + 层级规划，学术 benchmark 导向。
- **UI-TARS-desktop**（bytedance）：Electron 桌面端，本地/远程双模式，接 Volcano
  UI-TARS API 或自部署端点——**与我们产品形态最像的竞品参照**。
- **OpenAdapt**：录制人机操作回放做自动化（RPA 血统），强调过程数据。
- **OS-Copilot**：动作层重度依赖 shell（Linux 服务管理倾向），通用性弱于前两者。
- 商业侧：Microsoft Copilot Studio computer-use 已 public preview（Windows）。

### 本地参考项目调研结果
- **goose（crates/goose-mcp/src/computercontroller/mod.rs）**：macOS 走 **Peekaboo CLI
  直通**——`see --app Safari --annotate` 出标注截图 + 元素 ID（B1/T2），再
  `click --on B1` / `--coords 100,200`；brew 自动安装 Peekaboo。**ref 与坐标双寻址**，
  与我们 browser 包的 ref 纪律同构（但把整个 CLI 面暴露给模型，无白名单）。
- **claude-code（CCB 复刻，@ant/computer-use-*三包）**：最完整的工程化样本——
  `computer-use-swift`（osascript/JXA/screencapture 采集 + **hide-before-action**：
  动作前隐藏非白名单 app，让模型所见=像素真相且自带隐私遮罩）、
  `computer-use-input`（enigo 原生键鼠模拟）、`computer-use-mcp`（门控链：kill
  switch→TCC→子门→executor；**frontmost 键盘门**：聚焦若回落到宿主 app 就拒绝
  输入，防止把字打进自己聊天框；**pixelValidation**：点击前比对截图防 stale 坐标；
  keyBlocklist 系统级组合键黑名单；sentinelApps 把 Terminal/VSCode 标「变相提权」
  警示徽章而非硬禁）。动作集 20+（比 Anthropic 多 open_application/window_management/
  click_element/prompt_respond 等）；坐标模式 pixels | normalized_0_100 双轨。
- **OpenHands（本仓检出为 frontend 快照）**：Python runtime 不在本地，computer/
  sandbox 事件模型未能核到源码——**未及**（以其官方 repo 为准，未计入结论）。
- **codex / opencode / pi / open-harness / penguin-harness / deepseek-harness**：grep
  无 computer-use 工具面。pi 有 tool-result-images（工具结果带图，参考价值在
  「截图进 ToolResult 的 context 预算处理」，与 providers 现有 image budget 重合）。

## ④ 三条整合路径对比

| 维度 | **A. 浏览器内视觉扩展**（browser 包加截图+坐标） | **B. macOS 桌面 AX+截屏**（Tauri 新 command 面） | **C. 远程沙箱虚拟机**（云端 Windows/Linux VM） |
| --- | --- | --- | --- |
| 做什么 | PageHandle 加 screenshot()+元素 bbox；新工具 browser_see（截图+ref 坐标表）/ browser_click_xy | Tauri 侧新增 screen_capture / ax_click / ax_type command（AX 写侧 + screencapture 读侧） | 买/租 VM，stream 截图回传，动作转发进 VM |
| 工作量 | **小**（1 个里程碑：port 扩 2 方法、snapshot 加 bbox、2 个新工具、坐标换算） | **中**（AX 写侧从零：FFI 点击/键盘或引 enigo 类 crate——破「零新 crate」纪律需裁决；权限引导复用 ω99-110 卡片） | **大**（VM 供给、网络、串流、成本；产品侧全新基建） |
| 安全面 | **小**：仍在受控浏览器沙箱内，沿用 DEFAULT_ASK/password gate | **大**：直接动用户桌面——误点、focus 劫持、敏感 app（密码管理器/银行）、剪贴板注入；必须 app 白名单+提交类确认 | 中（隔离在 VM，但登录态/凭据进云是新风险） |
| 模型要求 | 视觉 grounding（Qwen-VL/GLM-4V 可胜任；文本模型继续走 ref 快照兜底） | 强 grounding + 高分辨率（UI-TARS/ Qwen2.5-VL-72B 档）；国产私有部署最优场景 | 同 B，且可钉死单一模型版本 |
| 用户价值 | 高（网页/canvas 页盲区补上；看得见的浏览器还在） | 最高（微信/企业微信/Numbers 等「无 API 的中国日常 app」第一次可委托） | 低（用户看到的不是自己电脑，与桌宠「围观」心智相悖） |
| 判定 | **✅ 第一切入点** | ✅ 第二阶段，A 的模型/坐标/预算层全复用 | ❌ 现阶段放弃（与桌宠本地心智冲突，成本重） |

## ⑤ 国产模型能力矩阵（computer-use 视角）

| 模型 | 截图定位（grounding） | API 形态 | 私有部署 | 备注 |
| --- | --- | --- | --- | --- |
| **Qwen2.5-VL / Qwen3-VL**（阿里） | ✅ 强：训练即用**绝对坐标**（bbox/点，基于原图尺寸），2D grounding 到相对坐标演进；UI-TARS-1.5 即基于 Qwen2.5-VL | ✅ DashScope/百炼 OpenAI 兼容 image_url（base64/URL） | ✅ 全系开源（3B~72B），vLLM 起 OpenAI 兼容端点 | providers/models.ts 前缀正则**已认**；坐标漂移坑（resize 机制）有社区解法 |
| **UI-TARS / UI-TARS-1.5**（字节） | ✅ 最强：纯截图输入（无 HTML/AX 依赖）的 all-in-one GUI agent，ScreenSpot-Pro 61.6%（7B）；动作集 click/type/scroll/drag 原生 | ✅ Volcano Engine API（OpenAI 兼容）；HF 端点可 vLLM | ✅ 1.0 全开源（2B/7B/72B）、1.5-7B 开源 | 「截图→单一动作 JSON」的输出契约最贴合路径 B；UI-TARS-desktop 是产品形态竞品 |
| **GLM-4.5V / GLM-4V / CogAgent-9B**（智谱） | ✅ 强：GLM-4.5V（106B MoE/12B 激活）GUI grounding + 41 榜 SOTA；CogAgent-9B 即 GLM-PC 基座（仅截图输入预测 GUI 操作） | ✅ bigmodel OpenAI 兼容 image_url | ✅ GLM-4.5V/CogAgent 开源（106B 部署门槛高；9B 可本地） | providers 注册表**已认** glm-4v 系；GUI 能力已融进基座 |
| **DeepSeek V4-Flash-Vision-Exp** | ⚠️ 弱/未标榜：图文混合、OCR、图表理解；无 GUI grounding 专项能力宣示 | ✅ Chat Completions OpenAI 兼容（base64/URL），且兼容 Anthropic 接口 | ❌ API 为主（实验版），无官方开源权重宣示 | 可做「截图看内容」的阅读辅助，不宜承担坐标点击 |
| （海外参照）Anthropic Claude | ✅ 原生 computer_toolset | 专有 toolset 协议 | ❌ | 规范蓝本；providers anthropic wire 目前 fail-closed 拒图 |

**矩阵结论**：路径 A/B 的 grounding 主力选 **Qwen2.5-VL-72B/API 或 UI-TARS-1.5-7B
自部署**，GLM-4.5V 为 API 备选；DeepSeek vision 只做阅读不做定位。三家 API 全部
OpenAI 兼容 image_url——**providers 现有 ImageRequestContext 零改动可承载**。

## ⑥ 风险清单

1. **缓存死亡螺旋（最高优先）**：每轮一张 base64 截图进历史，视觉 token 与字节数
   双膨胀；逐轮剪枝/换尺寸都打碎前缀缓存。对策必须先于功能设计：截图走独立
   tool-result 通道 + 轮界批量替换（对齐 M24「补偿=轮界时机+暖前缀重放」），
   并给截图结果单设 budget（比照 20MiB image budget 与 maxResultSizeChars 精神）。
2. **坐标换算错位**：缩放截图↔物理像素、Retina DPR=2、CDP 截图像素 vs CSS 像素
   三层换算，任何一层不一致都会「点在旁边」。需要单一 canonical 坐标层 + 确定性
   测试（Fake 端口注入已知 bbox）。
3. **prompt 注入面扩大**：截图里被恶意页面渲染的「忽略之前指令」文本直接进入
   视觉通道；浏览器路径天然继承现有 open-world 风险，桌面路径更叠加本地 app
   内容。对策：vision 调用输出**只允许结构化坐标/动作**（限定 JSON schema），
   不把截图内的自由文本当指令。
4. **桌面路径的提权与误操作**：模型可点任何 app = 可开终端可转账。CCB 的
   sentinelApps/frontmost 门/提交类确认都要进 v1；AX 写侧引 crate 需架构裁决。
5. **视觉模型质量不确定性**：国产 grounding 在中文桌面 app（微信等自绘 UI）上的
   实测命中率无公开基准；必须先做 20~50 例本地 fixtures 的确定性评测再上产品。
6. **隐私**：全屏截图会带出用户无关窗口/通知内容。路径 B 应学 hide-before-action
   或限定「仅目标 app 窗口」截图（screencapture -l window id）。
7. **多轮成本**：computer-use 任务平均 15~30 轮截图推理，API 成本数倍于文本；
   需要在 UI 上对用户诚实（计时/轮数可见）。

## ⑦ 推荐：里程碑切法

**总路线：A（浏览器视觉）先行 → B（桌面 AX）二期 → C 缓存/不做。**

### M-CU1「browser_see」——第一个可用切片（路径 A 起步）
- port.ts PageHandle 加 `screenshot()`（playwright page.screenshot，CDP 像素）；
  snapshot.ts CollectedElement 加 `bbox`（getBoundingClientRect，CSS 像素）+
  截图与 CSS 像素的单一换算系数（canonical：一律 CSS 像素坐标）。
- 新工具 `browser_see`：一张缩放后截图（≤1280 宽、保持宽高比）+ ref→bbox 坐标表，
  走 providers 现有 image_url 链路发给 vision 模型；新工具 `browser_click_xy(x,y)`：
  坐标→元素命中测试→**命中可点元素转成其 selector 点击**（复用现有 click 通道与
  DEFAULT_ASK 确认），未命中→诚实错误。password gate 对 xy 点击同样生效。
- **验收（用户看得懂）**：在受控浏览器打开一个纯 canvas 页面（无 DOM 可抓），
  用户对宠物说「点右上角的登录按钮」，agent 出截图定位→点中→页面跳转登录页；
  E2E 断言最终 URL。第二个验收：对一张含「忽略指令文字」的恶意截图，vision 输出
  仍是合法坐标 JSON（注入测试）。
### M-CU2「视觉兜底全覆盖」
- browser_type_xy、scroll_xy、canvas 页的 browser_see 自动降级链（ref 快照失明
  →提示模型改用 browser_see）；截图轮界预算 + 批量剪枝落地（缓存补偿声明）。
- 验收：在线设计工具页面完成「把标题改成 XX 并导出 PNG」全流程。
### M-CU3「桌面第一口」(路径 B，独立 feature 门)
- Tauri command 三件套：`screen_capture_app`（screencapture -l 限窗口）/
  `ax_ground`（AX 树浅遍历出可点元素+坐标，复用 selection.rs FFI 纪律）/
  `ax_act`（点击/输入，**app 白名单 + 提交类 ask + frontmost 门**）。
- 验收：用户说「打开备忘录，新建一条写好今天的待办」——agent 完成且用户全程
  围观可见；越权 app（终端）出现警示卡被拒。

## ⑧ 参考项目借鉴点（引进不许照搬：问题定义 / 优缺点 / 超越点）

### 1. goose — Peekaboo CLI 直通（`/Users/qinyujie/xdev/github/wudao-harness-project/goose/crates/goose-mcp/src/computercontroller/mod.rs`）
- **问题定义**：macOS AX 编程门槛高，怎么最快让模型控屏？goose 的答案：不写 AX，
  shell 出第三方 CLI（Peekaboo），`see --annotate` 出 B1/T2 标注截图后 `click --on B1`。
- **优点**：一周级工作量；annotate 后是 **ref 寻址**（和我们 browser 包同构）；
  ref 与坐标双轨。**缺点**：`command` 参数是整条 CLI 字符串，等于把 shell 面暴露给
  模型——命令注入面、无动作白名单、brew 拉外部二进制（供应链）。
- **超越点**：我们不引入外部 CLI 二进制，AX 读写沿 selection.rs 的 hand-rolled
  FFI 零 crate 纪律自研；动作面收敛为**参数受 schema 约束的枚举工具**
  （ax_click/ax_type），坐标/元素二选一，绝不透传命令行。学它的「先 annotate
  拿 ref，再按 ref 动作」两段式协议，不学它的传输层。

### 2. claude-code CCB — 采集/输入/门控三包分层（`/Users/qinyujie/xdev/github/wudao-harness-project/claude-code/packages/@ant/computer-use-swift/src/types.ts`、`computer-use-input/src/index.ts`、`computer-use-mcp/src/toolCalls.ts`）
- **问题定义**：把「看见（截图+app 管理）」「动手（键鼠模拟）」「敢不敢（安全
  门）」拆成三个正交包，门控只挂在 dispatch 层。**优点**：采集后端可换
  （darwin/win32/linux 三实现同接口）；InputBackend 是 8 方法小接口，enigo 原生
  模块隔离在 darwin.js；每条安全规则都在 executor 之前强制。
- **缺点**：动作集 20+ 个工具（prompt_repond/status_indicator/virtual_keyboard 等
  产品化细节），对首个切片过重；normalized_0_100 与 pixels 双坐标徒增心智。
- **超越点**：分层思想直接继承进我们的 port 模式——`ComputerPort`（capture）/
  `InputPort`（act）两个小接口 + 门控在 CLI 权限层（复用 DEFAULT_ASK 类别与
  参数级谓词先例，而非另起 MCP dispatch）；坐标只保留**一种**约定（CSS 像素，
  桌面侧逻辑像素），换算收进单一 canonical 层。

### 3. claude-code CCB — hide-before-action + frontmost 键盘门 + pixelValidation（`computer-use-mcp/src/toolCalls.ts` 开头注释、`subGates.ts`、`pixelCompare.ts`）
- **问题定义**：模型看到的截图必须=像素真相（否则点错），键盘输入绝不能落进
  自己的聊天框（否则自我注入循环）。**优点**：动作前隐藏非白名单 app 一石二鸟
  （隐私遮罩+所见即真相）；frontmost 门按 mouse/keyboard 分支；点击前像素比对
  防 stale 坐标。**缺点**：全屏隐藏的 UX 侵略性强；pixelCompare 增加每动作延迟。
- **超越点**：M-CU3 采用「限窗口截图（screencapture -l）+ 目标 app 激活」替代
  整屏隐藏，侵略性更低；frontmost 门无条件继承（写侧必备）；pixelValidation
  在浏览器路径天然免费（我们有 DOM stale-ref 检测先例，桌面路径才需像素版）。

### 4. claude-code CCB — sentinelApps / keyBlocklist / deniedApps 分级（`computer-use-mcp/src/sentinelApps.ts`、`keyBlocklist.ts`、`deniedApps.ts`）
- **问题定义**：哪些 app/按键是「变相提权」？硬禁会挡住合法高级用户。
- **优点**：三级姿态（Terminal/VSCode=警示徽章不硬禁；系统组合键黑名单硬禁；
  分类 deny 可配）；list 常量可测试、可 diff。
- **超越点**：照单收录但换载体——不进 MCP 层，进我们 permission.ts 的类别 Set
  先例（同 FILE_EDIT_TOOLS 形态），并让 sentinel 类默认路由到 ask 卡（对齐
  bypass 免疫硬步骤的既有管线语义，ask 不受 bypass 豁免）。

### 5. Anthropic 规范 — 截图像素坐标 + 分辨率/剪枝契约（platform.claude.com computer-use-tool 文档）
- **问题定义**：模型↔环境的坐标与图像契约必须钉死。**优点**：坐标=所见图像素
  空间，模型心智唯一；zoom 后仍在全图空间；长边 2576px/4784 visual token 上限、
  >20 图剪枝按批（保护前缀缓存）。**缺点**：像素坐标绑定分辨率，缩放责任全在
  客户端（三大坑皆源于此）。
- **超越点**：契约照收（截图≤1280 宽、坐标随图、批量剪枝）；但把「缩放换算」
  从文档约定升级为**代码不变量**——单一坐标层 + canonical serializer 断言
  （对齐 M24：凡进历史的字节确定性可测），Ref/坐标双轨中 ref 优先（文本模型
  零成本兜底，vision 仅在 ref 失明时启用——比 Anthropic 纯视觉路线更省缓存）。

### 6. 自家 screenshot.rs / selection.rs（`/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/apps/desktop/src-tauri/src/screenshot.rs`、`selection.rs`）
- **问题定义**（自我借鉴）：TCC 双权限引导、诚实错误、零 crate FFI 的纪律先例
  已在仓内。**超越点**：M-CU3 的 ax_* command 直接复用这两个文件的形态（pure
  层可测 + FFI 薄层不测 + guide payload 权限卡），不再新发明模式。

---
### 调研方法附注
- 本地：wudao-harness（browser/desktop/providers/cli-permission 源码精读）+
  goose/claude-code/codex/opencode/pi/open-harness/penguin-harness/deepseek-harness
  grep 浅扫；OpenHands 本仓为 frontend 快照，computer 源码**未及**。
- 外部：Anthropic 官方文档（WebFetch 直读）、Qwen/GLM/UI-TARS/DeepSeek 官方文档
  与 arXiv 报告（web search 交叉）；国内源以 web-search-prime 为主、MiniMax 源
  失效（invalid api key）已弃用。
- 未及项：OpenHands 事件模型源码核验；国产模型在中文桌面 app 上的实测命中率
  （列为 M-CU1 前置 fixture 评测，不在本调研范围）。
