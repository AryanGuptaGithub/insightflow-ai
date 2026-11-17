

import {describe, expect, it} from "vitest";
import { signAccessToken, verifyAccessToken } from "./jwt";


describe("access tokens", () => {
    it("round-trips the user id", async () => {
        const token = await signAccessToken("user-123");
        expect(await verifyAccessToken(token)).toBe("user-123");
    });

    it("reject a tampared token", async () => {
        const token = await signAccessToken("user-123");
        await expect(verifyAccessToken(token.slice(0, -2) + "xx")).rejects.toThrow();
    });

    it("reject garbage", async () => {
        await expect(verifyAccessToken("not-a-jwt")).rejects.toThrow();
    });
})



