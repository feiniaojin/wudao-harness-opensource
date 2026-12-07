# M46 执行-验证-反馈闭环 + 长输出头尾整形 — Spec

> Date: 2026-08-17. 来源:用户资料(auto-verify / truncation-and-persist 两节)。**时序:M45 之后**(core 工具层,M43-A/M45 均不冲突,但排队保节奏)。旁路构造上下文(记忆筛选/输出预摘要)→ 后备:依赖记忆子系统,记 M48 候选。

## §1 写入即验证(write_file/edit 的执行-验证-反馈闭环)
- 写成功后**立即**按扩展名做轻量语法检查(不回滚、只回传;预算 <500ms,超时跳过并注明):
  - `.json` → JSON.parse;`.js/.mjs/.cjs` → `node --check`;`.ts/.tsx` → 环境有 tsc 时单文件 `--noEmit`(慢则 env `WUDAO_WRITE_VERIFY=ts-off` 关);`.py` → `python3 -m py_compile`(存在时);`.sh/.bash` → `sh -n`;其余跳过。
- 结果形状:成功原样 + 附 `[verified: <checker> ok]`;失败附**结构化错误列表**(`file:line: message` 行解析,≤10 条)—— 模型下一轮即见"第 10 行:未定义变量"级反馈,闭环成立。
- 验证失败**不是 isError**(写入本身成功了;material 语义:反馈而非否决)—— 但列表进结果首部保证可见性。

## §2 长输出头尾整形(run_command;read_file 对齐)
- **头尾保留**:输出超阈值(行数 >200 或字节 >10k,可配 `run_command.headLines=50 / tailLines=50`)→ 返回**头 50 行 + 中间省略标记 + 尾 50 行**:`... [省略 8523 行,完整输出已保存至 <spill 路径>] ...` + 引导行 `如需完整输出,用 read_file 读取该文件`。尾保留是关键(错误信息在末尾);现状只留头部 —— 升级。
- spill 机制沿用 M24(`.wudao/spill/<session>/`);spill 文件本身按 read_file 规则(2000 行/50KB + offset 分页)可续读。
- read_file:文件读取保持现状(头部 + offset 对文件是对的);仅 **日志类读取引导**文档化(建议模型 tail 场景用 `run_command: tail`)。

## §3 配置与可观测
- `settings.json` → `writeVerify: {enabled(默认 true), tsTsc?: boolean}`,`longOutput: {lineThreshold:200, byteThreshold:10000, headLines:50, tailLines:50}`;env:`WUDAO_WRITE_VERIFY=off`、`WUDAO_LONG_OUTPUT=off`(回退现状行为)。
- 结果回执附验证/整形标记(`[verified:tsc 3 errors]` / `[shaped h50/t50, +N 行已落盘]`),状态栏不动(避免噪声)。

## §4 验收
- 单测:各 checker 矩阵(好/坏文件 × 扩展名 × 缺工具跳过 × 超时跳过);错误行解析形状;非 isError 语义;整形矩阵(阈值上下/头尾行数/省略计数/spill 落盘与引导行/关闭开关回退字节等同现状)。
- det-31:确定性 —— 写坏 JSON/坏 TS → 下一轮 ModelInput 的 tool result 含结构化错误行;长输出(造 300 行)→ 头尾保留 + 省略标记 + spill 可 read 续读;开关回退。
- live:让模型故意写错文件观察其自修(闭环体感);长构建输出观察头尾整形。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿(det 34)。

## 不做
验证失败回滚/阻断(反馈不否决);linter 风格类检查(eslint/prettier,只做语法);read_file 尾部模式;旁路预摘要(后备)。
