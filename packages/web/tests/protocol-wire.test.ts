// pet-file-command v1 — petSubmit.images 的 wire 往返钉（协议面单测）。
// 本仓库 ClientOp 的真实序列化/解析往返 = WudaoClient.sendOp 的
// JSON.stringify → fake WS → clientFrames() 的 JSON.parse（mock-ws），
// 镜像 protocol.test.ts 的 harness 形状。ref 块逐字节保留；老客户端不带
// images 字段 → 键缺席（不是 images: undefined —— 服务端兼容钉依赖键缺席
// 语义，同 submit 的 M79 §4 increment 纪律：old clients omit it, no
// behavior change）。
import { describe, expect, it } from "vitest";
import { WudaoClient } from "../src/protocol.js";
import { fakeServer, authOk } from "./mock-ws.js";
import type { FakeServer } from "./mock-ws.js";
import type { ImageBlockWire } from "../src/protocol.js";

function connectedClient(): { client: WudaoClient; server: FakeServer } {
  const server = fakeServer();
  const client = new WudaoClient({
    url: "ws://127.0.0.1:9999",
    token: "sekrit",
    wsFactory: () => server.spawn(),
    setTimeout: () => 0,
    clearTimeout: () => {},
  });
  client.connect();
  server.socket.serverOpen();
  authOk(server.socket);
  return { client, server };
}

/** The op payload of the client's LAST sent frame (post JSON round-trip). */
function lastOp(server: FakeServer): Record<string, unknown> {
  const frames = server.clientFrames();
  const last = frames[frames.length - 1] as { op?: Record<string, unknown> } | undefined;
  const op = last?.op;
  if (op === undefined) throw new Error("no client op frame — the client sent nothing");
  return op;
}

describe("petSubmit.imagePaths (pet-file-command v1.2)", () => {
  const paths: readonly string[] = [".wudao/attachments/inbox/1000-a.png"];

  it("往返：带路径逐字节保留（真 JSON 序列化 → 解析）", () => {
    const { client, server } = connectedClient();
    void client.petSubmit("看看这张", paths);
    expect(lastOp(server)).toEqual({ op: "petSubmit", text: "看看这张", imagePaths: paths });
  });

  it("老客户端不带 imagePaths 字段照旧（向后兼容钉：键缺席，非 undefined）", () => {
    const { client, server } = connectedClient();
    void client.petSubmit("老客户端");
    const op = lastOp(server);
    expect(op).toEqual({ op: "petSubmit", text: "老客户端" });
    expect("imagePaths" in op).toBe(false);
  });

  it("显式空数组也不带字段（length>0 门，与 submit 同款）", () => {
    const { client, server } = connectedClient();
    void client.petSubmit("空图", []);
    expect("imagePaths" in lastOp(server)).toBe(false);
  });
});
