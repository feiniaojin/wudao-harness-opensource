// 调研 143 #2（dsh-computer-use exposure.ts 同源）—— 工具渐进暴露状态机
// （locked→observe→act 单调不放回）+ shell 侧 OCR/截屏旁路封堵（deny 规则族
// 联动：正则族识别 ad-hoc OCR 栈，强制走受控 computer 观察/截屏面）。
// 纯单元零 IO；工具名集合与 createComputerTools 实际产出钉死（防漂移）。
import { describe, expect, it } from "vitest";
import {
  COMPUTER_ACTION_TOOL_NAMES,
  COMPUTER_READ_TOOL_NAMES,
  createComputerExposureGate,
  ocrBypassDenyReason,
} from "../src/computer/exposure.js";
import { createComputerTools } from "../src/computer/tools.js";
import { decideRichPermission } from "../src/services/permission.js";

describe("调研 143 #2 — 渐进暴露状态机", () => {
  it("observe 相位：读面可用、动作面拒绝并给授权指引", () => {
    const g = createComputerExposureGate("observe");
    expect(g.phase()).toBe("observe");
    expect(g.refusalFor("screen_observe")).toBeUndefined();
    expect(g.refusalFor("screen_capture")).toBeUndefined();
    const r = g.refusalFor("computer_type");
    expect(r).toBeDefined();
    expect(r).toContain("授权");
  });

  it("locked 相位：读面也拒（宿主显式冷启动）", () => {
    const g = createComputerExposureGate("locked");
    expect(g.refusalFor("screen_observe")).toBeDefined();
    expect(g.refusalFor("computer_click")).toBeDefined();
  });

  it("act 相位：全部可用；authorizeAct 单调——observe→act 成功一次后不再重复", () => {
    const g = createComputerExposureGate("observe");
    expect(g.authorizeAct()).toBe(true);
    expect(g.phase()).toBe("act");
    expect(g.refusalFor("computer_type")).toBeUndefined();
    expect(g.authorizeAct()).toBe(false); // 已在 act：幂等不放回
    const locked = createComputerExposureGate("locked");
    expect(locked.authorizeAct()).toBe(false); // locked 需宿主解锁，不越级
  });

  it("读写工具名集合与 createComputerTools 十面钉死（每员恰属一面，防名漂移）", () => {
    const tools = createComputerTools({ platform: "darwin", env: {}, helperExists: () => false });
    expect(tools).toHaveLength(10);
    for (const t of tools) {
      const inRead = COMPUTER_READ_TOOL_NAMES.has(t.name);
      const inAct = COMPUTER_ACTION_TOOL_NAMES.has(t.name);
      expect(inRead !== inAct).toBe(true); // 恰属一面
    }
    expect([...COMPUTER_READ_TOOL_NAMES].sort()).toEqual(["app_list", "computer_wait", "screen_capture", "screen_observe"]);
    expect([...COMPUTER_ACTION_TOOL_NAMES].sort()).toEqual(["app_activate", "computer_click", "computer_drag", "computer_key", "computer_scroll", "computer_type"]);
  });
});

describe("调研 143 #2 — shell OCR 旁路封堵", () => {
  const hit = (command: string): string | undefined => ocrBypassDenyReason("shell", { command });

  it("直跑 tesseract / 带路径 / sudo / env 包装 → 拒", () => {
    expect(hit("tesseract /tmp/s.png out")).toBeDefined();
    expect(hit("/usr/local/bin/tesseract a b")).toBeDefined();
    expect(hit("sudo tesseract /tmp/s.png out")).toBeDefined();
    expect(hit("env FOO=1 tesseract /tmp/s.png out")).toBeDefined();
  });

  it("探针（which/type/command -v tesseract|screencapture）→ 拒", () => {
    expect(hit("which tesseract")).toBeDefined();
    expect(hit("type screencapture")).toBeDefined();
    expect(hit("command -v tesseract")).toBeDefined();
  });

  it("装 OCR 栈（brew/pip 系）→ 拒", () => {
    expect(hit("brew install tesseract-ocr")).toBeDefined();
    expect(hit("pip install pytesseract")).toBeDefined();
    expect(hit("pip3.11 install easyocr")).toBeDefined();
    expect(hit("uv pip install ocrmypdf")).toBeDefined();
  });

  it("脚本化 OCR（python/swift + OCR 标记）→ 拒；无 OCR 标记的脚本不误伤", () => {
    expect(hit("python3 -c 'import pytesseract'")).toBeDefined();
    expect(hit("python3 -c 'import pytesseract; print(1)'")).toBeDefined();
    expect(hit("swift -e 'VNRecognizeTextRequest'")).toBeDefined();
    expect(hit("python3 /tmp/app.py")).toBeUndefined(); // 无 OCR 标记
    expect(hit("swift /tmp/ocr.swift")).toBeUndefined(); // 标记在文件里看不见——诚实边界
  });

  it("shell 截屏工具直跑（screencapture）→ 拒", () => {
    expect(hit("screencapture -x /tmp/s.png")).toBeDefined();
  });

  it("复合命令逐段评估：cd infra && tesseract → 拒", () => {
    expect(hit("cd infra && tesseract a b")).toBeDefined();
  });

  it("负例：普通命令不误伤", () => {
    expect(hit("ls -la")).toBeUndefined();
    expect(hit("git status")).toBeUndefined();
    expect(hit("brew install wget")).toBeUndefined();
    expect(hit("python3 /tmp/app.py")).toBeUndefined();
    expect(hit("echo 支付")).toBeUndefined();
    expect(hit("cat payment.json")).toBeUndefined();
  });

  it("工具名门：只拦 shell/shell_start；其它工具名（read_file 等）零拦截", () => {
    expect(ocrBypassDenyReason("read_file", { command: "tesseract a b" })).toBeUndefined();
    expect(ocrBypassDenyReason("shell_start", { command: "tesseract a b" })).toBeDefined();
    expect(ocrBypassDenyReason("shell", {})).toBeUndefined(); // 无 command 参数不拦
  });
});

describe("调研 143 #2 — OCR 旁路与权限管线联动（bypass 免疫层）", () => {
  it("computerOcrGuard 命中 → deny 压过 auto 档与 session `a` 放行（deny 规则族联动）", () => {
    const decision = decideRichPermission({
      mode: "auto",
      toolName: "shell",
      input: { command: "tesseract /tmp/s.png out" },
      session: ["shell"], // 会话 a 规则——旧路径会放行
      computerOcrGuard: (toolName, input) => ocrBypassDenyReason(toolName, input),
    });
    expect(decision).toEqual({ behavior: "deny", reason: expect.stringContaining("computer") });
  });

  it("guard 缺席 → 字节级旧行为（auto+session 放行不受影响）", () => {
    const decision = decideRichPermission({
      mode: "auto",
      toolName: "shell",
      input: { command: "tesseract /tmp/s.png out" },
      session: ["shell"],
    });
    expect(decision).toEqual({ behavior: "allow" });
  });

  it("guard 在场但命令干净 → 不拦（联动不扩大面）", () => {
    const decision = decideRichPermission({
      mode: "auto",
      toolName: "shell",
      input: { command: "ls -la" },
      session: ["shell"],
      computerOcrGuard: (toolName, input) => ocrBypassDenyReason(toolName, input),
    });
    expect(decision).toEqual({ behavior: "allow" });
  });
});
