// @vitest-environment jsdom
// 2026-12-09 草稿探活（spec §4）：新建供应商时不保存即可测试连接，
// 协议自动识别并回写表单；失败回执带尝试记录。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { WudaoClient } from "../src/protocol.js";
import { ProviderDetail } from "../src/components/ProviderDetail.js";
import { authOk, fakeServer } from "./mock-ws.js";
import type { FakeServer } from "./mock-ws.js";
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(el));
  return container;
};
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

function connectedClient(server: FakeServer): WudaoClient {
  const client = new WudaoClient({ url: "ws://127.0.0.1:1", token: "t", wsFactory: () => server.spawn(), reconnect: false });
  act(() => {
    client.connect();
    server.socket.serverOpen();
  });
  act(() => {
    authOk(server.socket);
  });
  return client;
}

type Frame = { id: number; op: Record<string, unknown> };
const opsOf = (server: FakeServer): Frame[] =>
  server.clientFrames().filter((f): f is Frame => typeof f === "object" && f !== null && "op" in (f as Record<string, unknown>));

const findButton = (container: HTMLElement, label: string): HTMLButtonElement | undefined =>
  Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes(label));

/** React 19 tracks the DOM value itself; assigning `el.value` directly is ignored.
 *  Bypass via the prototype setter (the provider-detail-form.test.tsx pattern). */
const type = (el: HTMLInputElement, text: string): void => {
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const setInput = (container: HTMLElement, ariaLabel: string, value: string): void => {
  const el = container.querySelector<HTMLInputElement>(`input[aria-label="${ariaLabel}"]`);
  if (el === null) throw new Error(`input not found: ${ariaLabel}`);
  type(el, value);
};


/** The full prop set ProviderDetail requires (mirrors provider-detail-form.test.tsx). */
const mountDetail = (client: WudaoClient): HTMLElement =>
  mount(
    <ProviderDetail
      client={client as never}
      card={null}
      draftId={undefined}
      models={[]}
      currentProvider={undefined}
      currentModel=""
      defaultModel={undefined}
      notify={vi.fn()}
      refresh={vi.fn()}
      onClose={() => {}}
    />,
  );

describe("ProviderDetail — 草稿探活（新建模式）", () => {
  it("测试按钮可用，点击发出 settingsProbeDraft 草稿载荷并渲染结论", async () => {
    const server = fakeServer();
    const client = connectedClient(server);
    const container = mountDetail(client);

    setInput(container, "Base URL", "http://127.0.0.1:8788");
    setInput(container, "API Key", "sk-x");

    const btn = findButton(container, "测试连接");
    expect(btn).toBeDefined();
    expect(btn!.disabled).toBe(false);

    await act(async () => {
      btn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const op = opsOf(server).find((o) => o.op.op === "settingsProbeDraft");
    expect(op).toBeDefined();
    expect(op!.op).toMatchObject({ op: "settingsProbeDraft", baseUrl: "http://127.0.0.1:8788", key: "sk-x" });

    await act(async () => {
      server.socket.serverSend({
        t: "result",
        id: op!.id,
        ok: {
          ok: true,
          state: "ok",
          message: "已自动识别为 OpenAI 协议（POST /chat/completions），鉴权同时携带 Bearer 与 x-api-key",
          detectedWire: "openai-chat",
          detectedAuth: "bearer+x-api-key",
          attempts: [],
          effectiveBaseUrl: "http://127.0.0.1:8788",
        },
      });
    });
    expect(container.textContent).toContain("已自动识别为 OpenAI 协议");
  });

  it("失败回执渲染尝试记录", async () => {
    const server = fakeServer();
    const client = connectedClient(server);
    const container = mountDetail(client);
    setInput(container, "Base URL", "http://h:1");

    const btn = findButton(container, "测试连接");
    await act(async () => {
      btn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    const op = opsOf(server).find((o) => o.op.op === "settingsProbeDraft");
    await act(async () => {
      server.socket.serverSend({
        t: "result",
        id: op!.id,
        ok: {
          ok: false,
          state: "auth",
          message: "端点可达但鉴权失败\n   尝试记录：openai-chat(http://h:1/chat/completions) → 401；anthropic(http://h:1/v1/messages) → 401",
          attempts: [],
          effectiveBaseUrl: "http://h:1",
        },
      });
    });
    expect(container.textContent).toContain("尝试记录");
  });

  it("Base URL 为空时按钮禁用", () => {
    const server = fakeServer();
    const client = connectedClient(server);
    const container = mountDetail(client);
    const btn = findButton(container, "测试连接");
    expect(btn!.disabled).toBe(true);
  });
});
