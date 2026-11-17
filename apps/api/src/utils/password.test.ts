
import { describe, expect, it } from "vitest";
import {hashPassword, verifyPassword} from "./password";

describe("password hashing", () => {
    it("verifies the correct password", async () => {
        const hash = await hashPassword("correct horse battery staple");
        expect(await verifyPassword(hash, "correct horse battery staple")).toBe(true);
    });

    it("reject a wrong password", async () => {
        const hash = await hashPassword("correct horse battery staple");
        expect(await verifyPassword(hash, "wrong")).toBe(false);
    });
    it("produces different hashes for the same password (random salt)", async () => {
        const a = await hashPassword("same");
        const b = await hashPassword("same");
        expect(a).not.toBe(b);
    });

    it("uses argon2id", async () => {
        expect(await hashPassword("x")).toMatch(/^\$argon2id\$/);
    });
});
