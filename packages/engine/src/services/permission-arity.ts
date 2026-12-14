// 夜移 006（2026-08-28 night porting，opencode permission/arity port，加强版）：
// `a`/`p` 批准一条 shell 时记录的 allowlist 规则。此前 wudao 记录裸
// `shell` —— 批准一条命令 = 放开本会话/项目所有命令。移植 opencode 的
// BashArity 前缀思路，收紧三处（opencode 均未做）：
//   1. 复合命令（引号外出现 ; | & < > ` $( 或换行）不记录规则 —— 管道的
//      第二段永远不会被第一段的前缀预先放行；
//   2. 破坏性命令头（rm/dd/kill…）退化为精确匹配，绝不记前缀；
//   3. 未知命令头记录精确命令 —— opencode 的 arity-1 缺省会把
//      `python a.py` 放大成 `python *`（任意脚本全放行）。
// 匹配侧（permission.ts ruleMatches 的 command lane）复用同一个
// commandHeadTokens，规则生成与匹配共享一套头部语义。
//
// 规则三档（严格程度从宽到窄，全部严格窄于旧的裸工具规则）：
//   `shell:ls`            —— 只读 arity-1 头：族级放行（无害）；
//   `shell:git checkout`  —— arity 表前缀：放行该子命令族；
//   `shell:<整条命令>`     —— 精确匹配：破坏性头或未知头。

/** 引号外出现即判定为复合命令的字符（含 `$(…)` 的 "$("）。 */
const COMPOUND_CHARS = new Set([";", "|", "&", "<", ">", "`", "\n"]);

/** 首 token 命中即退化为精确匹配的破坏性命令头。 */
const DESTRUCTIVE_HEADS = new Set([
  "rm", "rmdir", "dd", "mkfs", "shred", "truncate",
  "shutdown", "reboot", "halt", "poweroff",
  "kill", "pkill", "killall",
]);

/** 只读命令头：arity 1，族级放行无害。
 *  安全审计 2026-11 C6：`env` 已移除——`env CMD` 是 busybox 风格启动器，
 *  族级规则 shell:env 会前缀放行 env rm -rf / 这类任意命令；连裸 `env`
 *  的 1-token "exact" 规则也照样前缀匹配（匹配侧 token 前缀语义），
 *  所以 env 头一律不记族级规则（裸 env 不记规则，带参走整条精确），
 *  见 commandArityRule 的特判。 */
const READONLY_HEADS = new Set([
  "ls", "cat", "pwd", "echo", "which", "head", "tail", "wc", "stat", "file",
  "du", "df", "whoami", "date", "hostname", "uname", "ps",
  "grep", "sort", "uniq", "diff", "tree",
]);

/** 安全审计 2026-11 C6 — 族内扩权 flag：命令 token 命中即不得按族级前缀
 *  规则放行（记录侧退化为整条精确，匹配侧跳过前缀 lane 只留整条相等）。
 *  例：批准 `git push origin main` 记下的族规则 shell:git push 不应放行
 *  `git push --force` / `git push --delete`；批准 `git branch feat` 不应借
 *  族规则放行 `git branch -D main`。裸 `-f`/`-d`/`--amend` 故意不列
 *  （grep -f / docker compose up -d / git commit --amend 等高频无害用法
 *  误伤面大——残余风险见审计报告）。`--force` 取前缀匹配，覆盖
 *  --force-with-lease（仍是改写远端历史的强推）。 */
const ESCALATION_FLAG_EXACT = new Set(["--hard", "--privileged", "--delete", "--purge", "-D", "-ff"]);

export function hasEscalationFlagToken(token: string): boolean {
  if (token.startsWith("--force")) return true; // --force / --force-with-lease / --force-push
  return ESCALATION_FLAG_EXACT.has(token);
}

/** 命令头 token 里是否含扩权 flag（记录侧与匹配侧共用一个判定）。 */
export function headHasEscalationFlags(head: readonly string[]): boolean {
  return head.some((t) => hasEscalationFlagToken(t));
}

/** 安全审计 2026-11 C6 —— env 启动器形状：`env CMD …`（env 后跟真命令，
 *  非 flags/赋值）。任何 1-token 规则（shell:env）都是放行器，匹配侧
 *  对该形状跳过前缀 lane，只留整条相等。裸 `env`（仅打印环境）不算。 */
export function isEnvLauncherHead(head: readonly string[]): boolean {
  if (head[0] !== "env" || head.length < 2) return false;
  return head.slice(1).some((t) => !ENV_ASSIGN.test(t) && !t.startsWith("-"));
}

/** 子命令族 arity 表（最长前缀优先）。值 = 规则取的 token 数。 */
const ARITY: Readonly<Record<string, number>> = {
  // 常见包管理 / 构建 / VCS 族：两段（工具 + 子命令）。
  git: 2, docker: 2, npm: 2, pnpm: 2, yarn: 2, bun: 2, cargo: 2, go: 2,
  kubectl: 2, helm: 2, gh: 2, brew: 2, pip: 2, pip3: 2, uv: 2, poetry: 2,
  composer: 2, deno: 2, dotnet: 2, firebase: 2, flutter: 2, rustup: 2,
  terraform: 2, vagrant: 2, systemctl: 2,
  // 三段：嵌套子命令 / 云 CLI 的 service.operation 粒度。
  "npm run": 3, "pnpm run": 3, "bun run": 3, "cargo run": 3, "deno task": 3,
  "docker compose": 3, aws: 3, gcloud: 3, az: 3,
};

/** 前导环境变量赋值 token（`FOO=1`）—— 环境不是命令头。 */
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * 命令头 token 化（共享给规则生成与 ruleMatches）：引号感知扫描，引号外
 * 的 shell 操作符（; | & < > ` $( 换行）判复合 → null；空输入 → null；
 * 否则按空白切分并剥掉前导 VAR= 赋值。返回的 token 保持原样（含引号）
 * —— 匹配两边走同一函数，形状一致即一致。
 */
export function commandHeadTokens(command: string): string[] | null {
  const s = command.trim();
  if (s === "") return null;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (quote !== null) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (COMPOUND_CHARS.has(c)) return null;
    if (c === "$" && s[i + 1] === "(") return null;
  }
  // 引号未闭合：视为不可解析（保守，不给规则）。
  if (quote !== null) return null;
  const tokens = s.split(/\s+/).filter((t) => t !== "");
  let first = 0;
  while (first < tokens.length && ENV_ASSIGN.test(tokens[first] as string)) first += 1;
  const head = tokens.slice(first);
  return head.length === 0 ? null : head;
}

/**
 * `a`/`p` 批准 shell 时记录的规则（含工具名前缀），null = 不记录
 * （复合命令 / 空命令：本次放行，不留规则）。见文件头的三档设计。
 */
export function commandArityRule(command: string): string | null {
  const head = commandHeadTokens(command);
  if (head === null) return null;
  const first = head[0] as string;
  // 破坏性头 / 未知头：精确匹配（破坏性保留原始形式含 env 前缀 —— 规则
  // 文本即用户批准时看到的命令；匹配侧两边都剥 env，语义一致）。
  const exact = (): string => command.trim().split(/\s+/).join(" ");
  if (DESTRUCTIVE_HEADS.has(first)) return exact();
  // 安全审计 2026-11 C6 —— `env` 启动器特判：`env CMD` 执行任意 CMD。
  // 裸 `env`（或 `env`+flags 打印环境）：任何规则文本都是 1-token 前缀
  // （匹配侧语义），会放行 `env rm -rf /` —— 不记规则（本次放行，逐次问）。
  if (first === "env" && !head.slice(1).some((t) => !ENV_ASSIGN.test(t) && !t.startsWith("-"))) return null;
  // 安全审计 2026-11 C6 —— 扩权 flag：族级规则只放行"同族温和形态"，
  // 带 --force/-D/--hard/--privileged… 的命令退化为整条精确（用户批准
  // 该形态本身；另一个危险变体重新问）。
  if (headHasEscalationFlags(head)) return exact();
  if (READONLY_HEADS.has(first)) return first;
  // arity 表：最长前缀优先（"npm run" 先于 "npm"）。
  const max = Math.min(head.length, 3);
  for (let len = max; len >= 1; len -= 1) {
    const key = head.slice(0, len).join(" ");
    const arity = ARITY[key];
    if (arity !== undefined) return head.slice(0, Math.min(arity, head.length)).join(" ");
  }
  return exact(); // 未知头：精确命令，绝不放大
}

// ---------------------------------------------------------------------------
// 调研 139 A1（2026-12-15，DeepCode d5df6dcf）—— 复合命令逐段评估。
// commandHeadTokens 对复合命令返回 null（识别即弃权），deny/ask 规则只看
// 首段 → `cd infra && terraform apply` 绕过 deny terraform apply。修法：
// commandSegments 按 shell 语义切段——分隔符为 && || ; | & 换行与
// $()/反引号命令替换（引号内分隔符不算；替换内部递归——嵌套替换也可能是
// 复合）；每段给出可执行 head tokens（VAR= 剥离 + 引号原样保留，与
// commandHeadTokens 的 token 形状一致——匹配两边同形即同义）。
// 仅 deny/ask 匹配面（permission-rules 的 strictRuleMatches）消费；
// allow 面（会话/settings 放行、回执）保持旧语义——复合命令仍不前缀
// 放行（夜移 006 的防扩权设计，双向不对称是刻意的）。
// 解析失败（未闭合引号/替换、超深嵌套）返回 null：调用方 fail-closed
// （decideRichPermission 按 ask 处理），绝不静默放行。
// ---------------------------------------------------------------------------

/** 复合命令的一个可执行段。 */
export interface CommandSegment {
  /** 该段可执行的 head tokens：前导 VAR= 赋值已剥、引号原样保留。 */
  readonly head: readonly string[];
  /** 该段原文（fnmatch 类 glob 规则的匹配面）。 */
  readonly raw: string;
}

/** 引号外的段分隔符。&&/|| 无需特判——两字符各自切段，中间空段丢弃。 */
const SEGMENT_SEPARATORS = new Set([";", "|", "&", "\n"]);
/** 命令替换递归深度上限（嵌套 $($( $(…))) 防炸弹；超限 fail-closed null）。 */
const MAX_SUBSTITUTION_DEPTH = 4;

/** 段文本 → 可执行 head tokens（commandHeadTokens 的尾部语义：空白切分
 *  + 前导 VAR= 剥离；段内已无未引用分隔符，无需再弃权）。 */
function headTokensOfSegment(raw: string): readonly string[] {
  const tokens = raw.split(/\s+/).filter((t) => t !== "");
  let first = 0;
  while (first < tokens.length && ENV_ASSIGN.test(tokens[first] as string)) first += 1;
  return tokens.slice(first);
}

/** `$(` 之后的配对 `)` 下标（括号深度 + 内部引号感知；未闭合 -1）。 */
function findSubstitutionEnd(s: string, from: number): number {
  let depth = 1;
  let quote: "'" | '"' | null = null;
  for (let i = from; i < s.length; i++) {
    const c = s[i] as string;
    if (quote !== null) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (c === "\\") i += 1; // 转义字符不参与配对
    else if (c === "(") depth += 1;
    else if (c === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 反引号块的配对 `` ` `` 下标（内部反斜杠转义感知；未闭合 -1）。 */
function findBacktickEnd(s: string, from: number): number {
  for (let i = from; i < s.length; i++) {
    const c = s[i] as string;
    if (c === "\\") i += 1;
    else if (c === "`") return i;
  }
  return -1;
}

/** `src[i]` 的 `&` 是否重定向粘连（2>&1 / >&2 / <& / &>）——不是段分隔符。 */
function ampersandIsRedirect(s: string, i: number): boolean {
  const prev = i > 0 ? s[i - 1] : "";
  const next = i + 1 < s.length ? s[i + 1] : "";
  return prev === ">" || prev === "<" || next === ">";
}

/** 切段扫描主体。返回 false = 无法安全切分（向上传播为 null）。 */
function collectSegments(src: string, depth: number, out: CommandSegment[]): boolean {
  let cur: string[] = [];
  const flush = (): void => {
    const raw = cur.join("").trim();
    cur = [];
    if (raw === "") return;
    const head = headTokensOfSegment(raw);
    if (head.length === 0) return; // 纯 VAR= 赋值段：无可执行命令
    out.push({ head, raw });
  };
  const extractSubstitution = (interior: string): boolean =>
    depth >= MAX_SUBSTITUTION_DEPTH ? false : collectSegments(interior, depth + 1, out);
  let i = 0;
  while (i < src.length) {
    const c = src[i] as string;
    if (c === "'") {
      // 单引号：完全字面量（POSIX——替换与分隔符都不生效）。
      const close = src.indexOf("'", i + 1);
      if (close === -1) return false;
      cur.push(src.slice(i, close + 1));
      i = close + 1;
      continue;
    }
    if (c === '"') {
      // 双引号：分隔符不切段，但 $()/反引号替换照样执行（POSIX）——
      // 内部递归成段；替换本体从段文本中剔除（其余字符原样保留）。
      cur.push(c);
      let j = i + 1;
      while (j < src.length && src[j] !== '"') {
        const d = src[j] as string;
        if (d === "\\" && j + 1 < src.length) {
          cur.push(src.slice(j, j + 2));
          j += 2;
          continue;
        }
        if (d === "$" && src[j + 1] === "(") {
          const end = findSubstitutionEnd(src, j + 2);
          if (end === -1) return false;
          if (!extractSubstitution(src.slice(j + 2, end))) return false;
          j = end + 1;
          continue;
        }
        if (d === "`") {
          const end = findBacktickEnd(src, j + 1);
          if (end === -1) return false;
          if (!extractSubstitution(src.slice(j + 1, end))) return false;
          j = end + 1;
          continue;
        }
        cur.push(d);
        j += 1;
      }
      if (j >= src.length) return false; // 未闭合双引号
      cur.push('"');
      i = j + 1;
      continue;
    }
    if (c === "\\" && i + 1 < src.length) {
      cur.push(src.slice(i, i + 2)); // 转义字符是字面量（\; \| \" …不切段）
      i += 2;
      continue;
    }
    if (c === "$" && src[i + 1] === "(") {
      const end = findSubstitutionEnd(src, i + 2);
      if (end === -1) return false;
      if (!extractSubstitution(src.slice(i + 2, end))) return false;
      i = end + 1;
      continue;
    }
    if (c === "`") {
      const end = findBacktickEnd(src, i + 1);
      if (end === -1) return false;
      if (!extractSubstitution(src.slice(i + 1, end))) return false;
      i = end + 1;
      continue;
    }
    if (SEGMENT_SEPARATORS.has(c) && !(c === "&" && ampersandIsRedirect(src, i))) {
      flush();
      i += 1;
      continue;
    }
    cur.push(c);
    i += 1;
  }
  flush();
  return true;
}

/** 把（可能是复合的）命令按 shell 语义切成可执行段序列。单段命令返回
 *  一个段（head 与 commandHeadTokens 同形）；空/纯空白输入返回 []；
 *  无法安全切分（未闭合引号/替换、超深嵌套替换）返回 null——调用方
 *  fail-closed，绝不静默放行。 */
export function commandSegments(command: string): CommandSegment[] | null {
  const out: CommandSegment[] = [];
  if (!collectSegments(command, 0, out)) return null;
  return out;
}
