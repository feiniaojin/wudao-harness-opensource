// 调研 141 #1 — the pure half of the line-style credential card: the printed
// header (variable name + the agent's reason + the no-echo hint). Pure so the
// wording is pinnable without a TTY.
export function formatSecretPrompt(name: string, reason: string): string {
  return [
    `🔑 凭据请求：${name}`,
    `   用途：${reason}`,
    `   输入值（不回显；Enter 提交 · Ctrl+C 取消）: `,
  ].join("\n");
}
