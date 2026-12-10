import { describe, expect, it } from "vitest";
import { isProcessing, showsProcessing, trackProcessing } from "./processingActivity";

describe("processing activity", () => {
  it("covers saves but not background reads or requests with their own progress", () => {
    expect(showsProcessing("post", "/reports/members")).toBe(true);
    expect(showsProcessing("patch", "/reports/members/1")).toBe(true);
    expect(showsProcessing("get", "/reports/contracts")).toBe(false);
    expect(showsProcessing("post", "/pdf/extract-claude")).toBe(false);
  });

  it("is busy until the request settles, also when it fails", async () => {
    let finish = () => {};
    const running = trackProcessing("post", "/x", () => new Promise<void>((resolve) => { finish = resolve; }));
    expect(isProcessing()).toBe(true);
    finish();
    await running;
    expect(isProcessing()).toBe(false);
    await expect(trackProcessing("delete", "/x", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(isProcessing()).toBe(false);
  });
});
