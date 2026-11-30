import { describe, expect, it } from "vitest";
import { hashContent, normalizeRow, parseDate, parseRating } from "./normalize";

const mapping = { content: "feedback", externalId: "id", rating: "rating", submittedAt: "date" };

describe("normalizeRow", () => {
    it("trims and collapses whitespace", () => {
        const r = normalizeRow({ feedback: " Late  delivery \n", id: "1", rating: "2", date: "2026-10-12" }, mapping);
        expect(r?.content).toBe("Late delivery");
        expect(r?.rating).toBe(2);
    });

    it("keeps formula text as plain text", () => {
        expect(normalizeRow({ feedback: "=SUM(A1)", id: "1" }, mapping)?.content).toBe("=SUM(A1)");
    });

      it("returns null for empty content", () => {
    expect(normalizeRow({ feedback: "   ", id: "1" }, mapping)).toBeNull();
  });

  it("nulls out invalid rating and date instead of failing", () => {
    const r = normalizeRow({ feedback: "ok", id: "1", rating: "9", date: "nope" }, mapping);
    expect(r?.rating).toBeNull();
    expect(r?.submittedAt).toBeNull();
  });
});

describe("hashContent", () => {
    it("is case-insensitive and stable", () => {
        expect(hashContent("Late", "1")).toBe(hashContent("late", "1"));
    });

    it("differs by external id", () => {
        expect(hashContent("late", "1")).not.toBe(hashContent("late", "2"));
    });
    it("matches across rows without an id", () => {
        expect(hashContent("late", null)).toBe(hashContent("LATE", null));
    });
});

describe("parsers", () => {
    it("parse ratings 1 to 5 only", () => {
        expect(parseRating("5")).toBe(5);
        expect(parseRating("0")).toBeNull();
        expect(parseRating("3.5")).toBeNull();
    });
    it("parse valid dates", () => {
        expect(parseDate("2026-10-12")).toBeInstanceOf(Date);
        expect(parseDate("")).toBeNull();
    })
})


