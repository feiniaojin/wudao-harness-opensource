// 调研 141 #1（OpenHands da4c7564d #18408 同形，M34 ask_user seam 家族）—
// request_secret：模型发现缺 API key / 凭据时，向用户请求该凭据的**会话内**
// 注入通道。三纪律（OpenHands 形，按我方架构落地）：
//
//   1. 专用凭据卡，不是自由文本框：执行走前端注入的 `requestSecret` 缝
//      （AskUserFn 同形——core 保持 interaction-free），前端弹密码形输入
//      （type=password，值不回显）。用户看到要注入的变量名与调用理由。
//   2. 值永不入对话：用户提交的密钥值绝不写会话 JSONL / 不进模型消息 /
//      不进任何持久层。ack 路径只回「已注入（环境变量 X 已设置，本会话
//      有效）」——不含值。shell 工具的输出面另有一层遮蔽（shell.ts 的
//      sessionSecrets 同时是 env overlay 与 output redaction 源）。
//   3. 以 env var 暴露：值进 SessionSecrets（会话内存）+ shell 子进程 env
//      overlay，会话结束即消失。与 providers 的 vault/key 管理是两码事
//      ——那是配置态，这是会话态。
//
// 审批姿势：isReadOnly:false + 不进 READ_TOOLS/META_TOOLS 名册 → 权限管线
// 的 fail-closed 未知工具分支在 workspace/ask 档走 ask（用户在审批面看到
// 变量名与理由）；auto 档放行后凭据卡本身就是用户交互（不输入即拒绝）；
// plan 档只读栅栏拒绝。forked subagent 拒绝（subagent.ts
// FORK_REFUSED_TOOLS）——只有顶层会话能请求凭据。
import { buildTool } from "./tool.js";
import type { Tool } from "./tool.js";

/** The frontend seam (AskUserFn 同形): show the credential card for `name`
 *  (with `reason`) and resolve with the secret VALUE — which goes ONLY into
 *  the session store, never into any result/message. Rejecting = the user
 *  dismissed or declined the card. */
export type RequestSecretFn = (name: string, reason: string) => Promise<string>;

/** A session's in-memory secrets. The value's ONLY routes out are the shell
 *  env overlay (a provider reading `snapshot()`) — nothing serializes this,
 *  and `clear()` is the session-end death. */
export interface SessionSecrets {
  set(name: string, value: string): void;
  get(name: string): string | undefined;
  has(name: string): boolean;
  names(): readonly string[];
  /** A fresh copy of the name→value map (the shell env overlay's source). */
  snapshot(): Readonly<Record<string, string>>;
  /** Session end: every value dies here (no disk, no lingering reference). */
  clear(): void;
}

export function createSessionSecrets(): SessionSecrets {
  const map = new Map<string, string>();
  return {
    set(name, value) { map.set(name, value); },
    get: (name) => map.get(name),
    has: (name) => map.has(name),
    names: () => [...map.keys()],
    snapshot: () => Object.fromEntries(map),
    clear() { map.clear(); },
  };
}

/** Env-var shape (OpenHands rule): starts with a letter, letters/digits/
 *  underscores only, at most 64 characters. */
const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const NAME_MAX = 64;
const REASON_MAX = 500;

/** A credential fetch can outlast a question (the user may leave the terminal
 *  to get the key), so the default race is deliberately longer than
 *  ask_user's 120s. */
export const REQUEST_SECRET_TIMEOUT_MS = 300_000;

export function createRequestSecretTool(options?: {
  /** Absent (non-interactive runs, unwired frontends) → fail-closed. */
  readonly requestSecret?: RequestSecretFn;
  /** Absent → a private store (the ack still works; nothing consumes it). */
  readonly secrets?: SessionSecrets;
  /** Default 300s. */
  readonly timeoutMs?: number;
}): Tool {
  const requestSecret = options?.requestSecret;
  const secrets = options?.secrets ?? createSessionSecrets();
  const timeoutMs = options?.timeoutMs ?? REQUEST_SECRET_TIMEOUT_MS;
  return buildTool({
    name: "request_secret",
    promptSnippet: "ask the user for a missing API key/credential and get it injected as a session env var",
    promptGuidelines: [
      "Use it the moment a task needs a credential you do not have; never ask the user to paste a secret into the chat.",
      "One call per missing secret; reference the value as $NAME in commands and never print or echo it.",
    ],
    description:
      "Ask the user to securely provide ONE secret (an API key, token, password or other credential) through a password-style credential card — never through the chat. " +
      "Call this when a task needs a credential that is not available; do NOT ask the user to paste a secret into the conversation, and NEVER put a secret value in this tool's arguments. " +
      "Not for MCP server connections or OAuth sign-ins. " +
      "requiresUserInteraction: yes — available ONLY in the interactive top-level session; subagents and non-interactive runs get an error result instead. " +
      "The value is stored in session memory only (never written to the conversation) and exposed to shell commands as an environment variable named `name`; reference it as $NAME and never print or echo it. " +
      "On success the result confirms the injection (it never contains the value). On error (no user, declined, timeout) proceed without the credential or ask the user how to proceed — never fall back to chat pasting.",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Environment variable name for the secret, e.g. 'GITHUB_TOKEN'. Starts with a letter; letters, digits and underscores only; at most 64 characters.",
        },
        reason: {
          type: "string",
          description: "One sentence shown to the user on the credential card: what the secret is for and which permissions/scopes it needs.",
        },
      },
      required: ["name", "reason"],
      additionalProperties: false,
    },
    // Honest flags: NOT read-only (it mutates the session env — the ask-tier
    // posture in the permission pipeline depends on this), but also not
    // destructive/open-world (it touches session-local state only).
    isReadOnly: () => false,
    isConcurrencySafe: () => false,
    isDestructive: () => false,
    isOpenWorld: () => false,
    async execute({ name, reason }) {
      if (typeof name !== "string" || !NAME_PATTERN.test(name) || name.length > NAME_MAX) {
        return {
          content: `request_secret failed: "name" must be an environment-variable-shaped string (starts with a letter; letters, digits and underscores only; at most ${NAME_MAX} characters)`,
          isError: true,
        };
      }
      if (typeof reason !== "string" || reason.trim() === "") {
        return { content: 'request_secret failed: "reason" must be a non-empty one-sentence explanation for the credential card', isError: true };
      }
      if (reason.length > REASON_MAX) {
        return { content: `request_secret failed: "reason" must be at most ${REASON_MAX} characters (the card shows one sentence)`, isError: true };
      }
      if (requestSecret === undefined) {
        return {
          content:
            "request_secret unavailable: no interactive credential prompt in this run — continue without the credential, or tell the user to set the environment variable themselves before re-running. NEVER ask the user to paste a secret into the conversation.",
          isError: true,
        };
      }
      try {
        const value = await Promise.race([
          requestSecret(name as string, reason as string),
          new Promise<never>((_, reject) => {
            const t = setTimeout(
              () => reject(new Error(`request_secret timed out after ${Math.round(timeoutMs / 1000)}s — the user did not provide ${name}`)),
              timeoutMs,
            );
            t.unref?.();
          }),
        ]);
        const trimmed = value.trim();
        if (trimmed === "") {
          return {
            content: `request_secret declined: the user submitted an empty value for ${name} — nothing was injected. Ask the user how they want to proceed; never ask them to paste the secret into the conversation.`,
            isError: true,
          };
        }
        secrets.set(name as string, trimmed);
        return {
          content:
            `request_secret: ${name} is set for this session — available to shell commands as an environment variable (reference it as $${name}; never print or echo it). ` +
            "The value was NOT recorded in the conversation and disappears when the session ends.",
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          content: `request_secret failed: ${message} — proceed without the credential or ask the user how they want to proceed; never ask them to paste a secret into the conversation.`,
          isError: true,
        };
      }
    },
  });
}
