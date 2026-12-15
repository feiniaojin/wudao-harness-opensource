// 调研 141 #3 item 4 —— read_session 台账面确认：emergencyDrop 终档的寻回锚
// 在台账侧可兑现（MiMo a2ad358a 的 history-around 锚在我方架构的对应物）。
//
// 链路钉测（全部确定性、零模型）：
//   1. emergencyDrop 丢掉 droppable 区中段消息、splice 携兜底块的 marker
//      （core 侧已钉形状，这里只取非真空前提）；
//   2. 持久化面按 selectMessagesToPersist 的纪律只落**原始**消息（marker
//      按前缀排除——persist.ts 的职责，这里直接模拟其输出形状）；
//   3. historySearchCorpus（121/123-2 的同一构造器——search_history 与
//      read_session 共用）从台账读出全量：被丢消息原位可读；
//   4. searchHistory 用兜底块预览里的关键词命中被丢消息（可执行寻回——
//      模型侧的动作就是这个调用）；
//   5. readSessionText（123-2 read_session 的渲染面）同样覆盖被丢内容。
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createJsonlSessionStore,
  emergencyDrop,
  estimateTokens,
  searchHistory,
  EMERGENCY_DROP_PREFIX,
} from "@wudao-org/core";
import type { AgentMessage } from "@wudao-org/core";
import { historySearchCorpus } from "../src/services/history-search.js";
import { readSessionText } from "../src/services/read-session.js";

/** Rides the assistant message at index 3 — INSIDE the droppable region. */
const DROPPED_KEYWORD = "onboarding";

function history(): AgentMessage[] {
  return [
    { role: "user", content: "fix the login bug" },
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "src/auth/login.ts" } }] },
    { role: "tool", toolCallId: "c1", name: "read_file", content: "L".repeat(40_000) },
    { role: "assistant", content: `login guard reviewed, per the ${DROPPED_KEYWORD} checklist` },
    { role: "assistant", content: "", toolCalls: [{ id: "c2", name: "shell", arguments: { cmd: "npm test --full" } }] },
    { role: "tool", toolCallId: "c2", name: "shell", content: "T".repeat(40_000) },
    { role: "assistant", content: "all green" },
    { role: "user", content: "now cover the logout path too" },
    { role: "assistant", content: "logout covered" },
    { role: "user", content: "go on" },
  ];
}

/** Marker-overhead-aware budget (the salvage block rides the marker — 141 #3):
 *  tight enough to extend the drop past index 3, loose enough to keep the
 *  keep-recent tail. */
function dropOpts(messages: readonly AgentMessage[]) {
  const probe = emergencyDrop(messages, { fitsTokens: Number.POSITIVE_INFINITY, systemPrompt: "s", tools: [] });
  const markerTokens = probe === null
    ? 0
    : estimateTokens("s", [], probe.messages.filter((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX)));
  const minimal = estimateTokens("s", [], [messages[0]!, ...messages.slice(-4)]);
  return { fitsTokens: minimal + 200 + markerTokens, systemPrompt: "s", tools: [] as const, keepRecent: 4 };
}

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "wudao-anchor-ledger-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("emergencyDrop salvage anchors are redeemable on the ledger face (调研 141 #3 item 4)", () => {
  it("dropped content: gone from the projection, marker carries the salvage preview", () => {
    const messages = history();
    const drop = emergencyDrop(messages, dropOpts(messages));
    expect(drop).not.toBeNull();
    expect(drop!.dropped).toBeGreaterThanOrEqual(4); // the drop extended past index 3
    // The original keyword-bearing message left the live projection — the
    // only remaining carrier is the marker's own salvage preview.
    expect(drop!.messages).not.toContain(messages[3]!);
    expect(
      drop!.messages.filter((m) => !m.content.startsWith(EMERGENCY_DROP_PREFIX)).some((m) => m.content.includes(DROPPED_KEYWORD)),
    ).toBe(false);
    // The salvage block's head projection previews it — the executable keyword.
    const marker = drop!.messages.find((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX))!;
    expect(marker.content).toContain(DROPPED_KEYWORD);
  });

  it("the ledger face sees every original: search_history hits the dropped message by the anchor's keyword", async () => {
    const messages = history();
    // What selectMessagesToPersist would write: ORIGINALS only (the marker
    // rides the request projection, never the ledger).
    const store = createJsonlSessionStore(dir);
    const sid = "anchor-ledger-1";
    for (const m of messages) await store.append(sid, m);
    const corpus = await historySearchCorpus(store, sid);
    // The dropped message is IN the corpus (in place, full content).
    expect(corpus.entries.some((e) => e.content.includes(DROPPED_KEYWORD))).toBe(true);
    // The executable retrieval: the model's action after reading the anchor.
    const { hits } = searchHistory(corpus, DROPPED_KEYWORD, { scope: "all" });
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]!.role).toBe("assistant");
    expect(hits[0]!.snippet.includes(DROPPED_KEYWORD)).toBe(true);
    // The projection's marker never leaked into the ledger.
    const loaded = await store.load(sid);
    expect(loaded.some((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX))).toBe(false);
  });

  it("read_session (123-2) renders the dropped turns from the same corpus", async () => {
    const messages = history();
    emergencyDrop(messages, dropOpts(messages));
    const store = createJsonlSessionStore(dir);
    const sid = "anchor-ledger-2";
    for (const m of messages) await store.append(sid, m);
    const corpus = await historySearchCorpus(store, sid);
    const text = readSessionText(corpus, 24_000);
    expect(text).toContain(DROPPED_KEYWORD);
    expect(text).toContain("压缩过的轮也在其原位可读");
  });
});
