import { describe, expect, it } from "vitest";
import { isUuid } from "./uuid";

describe("isUuid", () => {
  it("accepts a real uuid", () => {
    expect(isUuid("5581906e-3c3b-416c-ab8d-28c67b8697e3")).toBe(true);
  });

  it("rejects malformed values", () => {
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("5581906e-3c3b-416c-28c67b8697e3")).toBe(false);
  });
  
});