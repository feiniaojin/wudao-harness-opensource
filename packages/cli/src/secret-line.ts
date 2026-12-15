// 调研 141 #1 — request_secret 的行式凭据卡（REPL 与 one-shot CLI 共用）：
// 打印变量名 + 用途说明的头，然后以 raw-mode 读一行**不回显**的值
//（type=password 的终端形）。Enter 提交；Ctrl+C / Esc = 拒绝（用户取消）。
// 值从 stdin 直接进 Promise resolve——不落任何日志/不回显/不缓存。
// TUI 走自己的 Ink 凭据卡（tui/secret-prompt.tsx）；本文件只服务行式前端。
import { formatSecretPrompt } from "./secret-format.js";

/** Read ONE secret line with echo suppressed. Resolves with the trimmed
 *  value; rejects when the user cancels (Ctrl+C / Esc) — the tool turns a
 *  rejection into its declined error result. */
export function readSecretLine(
  stdin: NodeJS.ReadStream & { setRawMode?: (mode: boolean) => void },
  stdout: NodeJS.WriteStream,
  name: string,
  reason: string,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    stdout.write(formatSecretPrompt(name, reason));
    let value = "";
    const wasRaw = stdin.isRaw ?? false;
    try {
      stdin.setRawMode?.(true);
    } catch {
      /* best-effort: a non-TTY just reads without echo suppression */
    }
    stdin.resume();
    const restore = (): void => {
      stdin.removeListener("data", onData);
      try {
        stdin.setRawMode?.(wasRaw);
      } catch {
        /* ignore */
      }
      stdin.pause();
    };
    const onData = (chunk: Buffer | string): void => {
      const text = String(chunk);
      for (const ch of text) {
        // Ctrl+C (0x03) or Esc (0x1b) = the user declines.
        if (ch === "\x03" || ch === "\x1b") {
          restore();
          stdout.write("\n");
          reject(new Error("user declined to provide the secret"));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          restore();
          stdout.write("\n");
          resolve(value.trim());
          return;
        }
        // Backspace (0x7f) / Ctrl+H (0x08) edit; other control chars ignored.
        if (ch === "\x7f" || ch === "\x08") {
          value = value.slice(0, -1);
          continue;
        }
        if (ch < " ") continue;
        value += ch;
      }
    };
    stdin.on("data", onData as (chunk: unknown) => void);
    // A password arrives as MANY data events (one per keypress) — the
    // listener stays attached until restore() so every keystroke is seen;
    // restore() runs exactly once on the first settle (submit or cancel),
    // so nothing can double-settle.
  });
}
