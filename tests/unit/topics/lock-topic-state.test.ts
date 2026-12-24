import { describe, expect, it, vi } from "vitest";
import { lockTopicState } from "@/modules/topics/repository/topics";

describe("lockTopicState", () => {
  it("aynı UUID'nin büyük ve küçük harfli yazımlarını tek küçük harfli kilit anahtarında birleştirir", async () => {
    const lowerId = "00000000-0000-4000-8000-abcdef123456";
    const upperId = lowerId.toUpperCase();
    const keys: string[] = [];
    const transaction = {
      $executeRaw: vi.fn(async (_strings: TemplateStringsArray, value: string) => {
        keys.push(value);
        return 0;
      }),
    };

    await lockTopicState(transaction as never, [upperId, lowerId]);

    expect(keys).toEqual([`topic-state:${lowerId}`]);
  });

  it("farklı büyük/küçük harfli UUID'leri küçük harfe çevirip deterministik sırayla kilitler", async () => {
    const first = "00000000-0000-4000-8000-00000000000a";
    const second = "00000000-0000-4000-8000-00000000000b";
    const keys: string[] = [];
    const transaction = {
      $executeRaw: vi.fn(async (_strings: TemplateStringsArray, value: string) => {
        keys.push(value);
        return 0;
      }),
    };

    await lockTopicState(transaction as never, [second.toUpperCase(), first.toUpperCase()]);

    expect(keys).toEqual([`topic-state:${first}`, `topic-state:${second}`]);
  });
});
