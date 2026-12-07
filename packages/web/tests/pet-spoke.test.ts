// @vitest-environment jsdom
// 2026-12-03 §3 — pet-spoke 帧链（推送制主路）的钉：① readPetSpoke 的
// wire 解析（好载荷整收、坏载荷整丢）；② WudaoClient 的帧分发（既有
// mock-ws 假 WS 夹具——与 protocol.test.ts 同款 harness）；③ 接线源钉
// （omega99-291 的 readSrc 范式）：协议加形、relay 转发、signals 监听、
// PetApp handler 直调 setSpoken。缝契约注意：omega99-291 钉 PetApp 对
// tauri-invoke 零 import——监听住 signals（总线接线之家），PetApp 只供
// handler（setSpoken/判重/armed 消费），与 usePetToastSignal 同款回调缝。
import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { readPetSpoke, WUDAO_PET_SPOKE_EVENT } from "../src/pet/pet-frame.js";
import { authOk, fakeServer } from "./mock-ws.js";

describe("2026-12-03 §3 — pet-spoke 帧链", () => {
  it("readPetSpoke：好载荷整收，坏载荷整丢", () => {
    expect(readPetSpoke({ text: "说了一句" })).toEqual({ text: "说了一句" });
    expect(readPetSpoke({ text: "" })).toBeNull();
    expect(readPetSpoke({ text: 123 })).toBeNull();
    expect(readPetSpoke("noise")).toBeNull();
    expect(readPetSpoke(null)).toBeNull();
  });

  it("WudaoClient 收 {t:'pet-spoke'} 帧即回调 onPetSpoke（协议分发）", async () => {
    const { WudaoClient } = await import("../src/protocol.js");
    // 既有协议测试的假 WS 夹具（protocol.test.ts 的 makeClient 同款）：
    // wsFactory 注入 fakeServer().spawn()，serverOpen + authOk 过认证，
    // 夹具推帧即驱动客户端 onMessage。
    const server = fakeServer();
    const client = new WudaoClient({
      url: "ws://127.0.0.1:9999",
      token: "sekrit",
      wsFactory: () => server.spawn(),
    });
    client.connect();
    server.socket.serverOpen();
    authOk(server.socket);
    const cb = vi.fn();
    const off = client.onPetSpoke(cb);
    // 关键断言：帧到达 → 回调收到 text。
    server.socket.serverSend({ t: "pet-spoke", text: "hi" });
    expect(cb).toHaveBeenCalledWith("hi");
    // 空串=没说（与 readPetSpoke 同句）：整帧忽略。
    server.socket.serverSend({ t: "pet-spoke", text: "" });
    expect(cb).toHaveBeenCalledTimes(1);
    // 退订即静默。
    off();
    server.socket.serverSend({ t: "pet-spoke", text: "again" });
    expect(cb).toHaveBeenCalledTimes(1);
    client.close();
  });
});

describe("2026-12-03 §3 — pet-spoke 接线（源钉）", () => {
  // jsdom 的 fs 锚用 process.cwd() 候选位（omega99-291 同款）。
  const readSrc = (rel: string): string => {
    const hit = ["src", "packages/web/src"]
      .map((d) => `${process.cwd()}/${d}/${rel}`)
      .find((p) => existsSync(p));
    if (hit === undefined) throw new Error(`source not found: ${rel}`);
    return readFileSync(hit, "utf8");
  };

  it("协议加形：ServerFrame 含 {t:'pet-spoke'}（加性零破坏），客户端帧 switch 分发（P5 下沉后实体在 engine 双传输）", () => {
    // 2026-12-07 合并注记：kernel-architecture P5/A0 起 web/src/protocol*.ts 是
    // engine 透传薄壳——wire 帧型与帧分发的源文本钉随迁 engine 新家（断言语义
    // 不变；分发钉 WS 与 SSE 两个客户端双达——A0 双传输同形）。
    const readEngine = (rel: string): string =>
      readFileSync(`${process.cwd()}/../engine/src/${rel}`, "utf8");
    expect(readEngine("protocol/core.ts")).toContain('| { t: "pet-spoke"; text: string }');
    expect(readEngine("transport/client.ts")).toContain('f.t === "pet-spoke"');
    expect(readEngine("transport/http-sse-client.ts")).toContain('f.t === "pet-spoke"');
  });

  it("relay：onPetSpoke → WUDAO_PET_SPOKE_EVENT 转发（Pick 面加 onPetSpoke）", () => {
    const relay = readSrc("pet/relay.ts");
    expect(relay).toContain('"onPetSpoke"');
    expect(relay).toContain("client.onPetSpoke(");
    expect(relay).toContain("WUDAO_PET_SPOKE_EVENT, { text }");
  });

  it("宠物窗：监听住 signals（omega99-291 缝①），PetApp 的 handler 直调 setSpoken", () => {
    const signals = readSrc("pet/signals.ts");
    const petApp = readSrc("pet/PetApp.tsx");
    expect(signals).toContain("tauriListenEvent(WUDAO_PET_SPOKE_EVENT");
    expect(signals).toContain("readPetSpoke");
    expect(signals).toContain("export function usePetSpokeSignal");
    const at = petApp.indexOf("usePetSpokeSignal(");
    expect(at).toBeGreaterThan(-1);
    // handler：推送直达弹泡（setSpoken）+ 与旧拉制链共享判重（lastSpokenText）
    // + 消费 armed（防双弹）。
    const body = petApp.slice(at, at + 500);
    expect(body).toContain("lastSpokenText.current = text");
    expect(body).toContain("spokenArmed.current = false");
    expect(body).toContain("setSpoken({ text })");
    // 缝②家族序：新信号 hook 在 usePetStateFrames 之前（state 帧殿后——
    // pet-root harness 取最末 transformCallback 注册为 state handler）。
    expect(at).toBeLessThan(petApp.indexOf("usePetStateFrames("));
  });

  it("事件名钉", () => {
    expect(WUDAO_PET_SPOKE_EVENT).toBe("wudao-pet-spoke");
  });
});
