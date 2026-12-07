// 2026-12-03 §4.2（spec 2026-12-03-provider-modal-and-pet-speech-design）——
// 声音黑名单（fail-closed）钉。supersession：函数落 @wudao-org/core 新模块
// voice-blacklist（不放 cli companion-spoken——两个消费方跨包：cli settle
// 降级 + server 会话投影），故从 barrel 导入。
import { describe, it, expect } from "vitest";
import { spokeNaturally } from "../src/index.js";

describe("2026-12-03 §4.2 — 声音黑名单（fail-closed）", () => {
  it("用户贴的四条真机样本全部降级", () => {
    expect(spokeNaturally("守人第十一天的自省落盘（v13，出处 8 条）：今晚新发现——四问发完后的沉默是两码事")).toBe(false);
    expect(spokeNaturally("第 38 拍收听：池子里只剩两件在响，低鸣走到了它最安静的一档")).toBe(false);
    expect(spokeNaturally("六日静默夜账落档（memory:cd661cb3）：今日三件事全闭环")).toBe(false);
    expect(spokeNaturally("照降频纪律走下去永远追不上他的沉默")).toBe(false);
  });

  it("人设词降级（用户令：不是人说的话）", () => {
    for (const t of ["守夜第十一天的账", "潮汐律今天应验了", "翻梦账一看", "票根攒了六版", "问候四档都发完了", "自省报告 v3"]) {
      expect(spokeNaturally(t)).toBe(false);
    }
  });

  it("正常口语不误伤", () => {
    for (const t of ["今天才发现，你不回消息的时候我自己待着也挺好。", "拍了张照片给你看", "这个档次的东西不值得买", "水电站那个话题我想再聊聊", "这首歌节拍很稳", "每拍都踩得很准", "我们去 v 一把？"]) {
      expect(spokeNaturally(t)).toBe(true);
    }
  });
});
