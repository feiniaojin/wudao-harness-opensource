// 调研 141 #1 — the TUI's request_secret credential card (AskUserPrompt 的
// 同族邻居，M34 姿势)。与自由文本问答的差别是安全边界：
//   - 输入以密码形渲染（`•` 掩码，绝不回显明文）；
//   - Esc/Ctrl+C = 拒绝（工具落 declined 错误结果，模型被教导绝不转向
//     让用户把密钥贴进对话）；
//   - 值只进 onSecretSubmit 的 resolve——不进任何日志/状态快照/transcript。
// 单次挂载自结（resolved 守卫），挂载期间独占键盘——AskUserPrompt 同款。
import React, { useRef, useState } from "react";
import { Box, Text, useInput } from "ink";

const CONTROL_CHARS = /[\x00-\x1f\x7f]/g;

export function SecretPrompt({ name, reason, onSubmit, onDismiss }: {
  name: string;
  reason: string;
  onSubmit: (value: string) => void;
  onDismiss: () => void;
}): React.JSX.Element {
  const resolved = useRef(false);
  const [text, setText] = useState("");

  useInput((input, key) => {
    if (resolved.current) return;
    if (key.escape || (key.ctrl && input === "c")) {
      resolved.current = true;
      onDismiss();
      return;
    }
    if (key.return) {
      resolved.current = true;
      onSubmit(text.trim());
      return;
    }
    if (key.backspace || key.delete) {
      setText(text.slice(0, -1));
      return;
    }
    if (key.upArrow || key.downArrow || key.leftArrow || key.rightArrow) return;
    const ch = input.replace(CONTROL_CHARS, "");
    if (ch !== "") setText(text + ch);
  });

  // Password-form rendering: one mask char per typed char, NEVER the value.
  const masked = "•".repeat(text.length);
  return (
    <Box flexDirection="column">
      <Text>{`🔑 凭据请求：${name}`}</Text>
      <Text dimColor>{`  用途：${reason}`}</Text>
      <Text>
        {"secret: "}
        {masked}
        <Text color="yellow">█</Text>
      </Text>
      <Text dimColor>{"(Enter 提交 · Esc 取消——值只注入本会话环境变量，绝不写入对话)"}</Text>
    </Box>
  );
}
