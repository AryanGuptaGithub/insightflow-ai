import { createHash } from "node:crypto";

export type ColumnMapping = {
    content: string;
    externalId?: string;
    customerId?: string;
    rating?: string;
    submittedAt?: string;
    product?: string;
};


export type NormalizedRow = {
    externalId: string | null;
    customerId: string | null;
    content: string;
    contentHash: string;
    rating: number | null;
    product: string | null;
    submittedAt: Date | null; 
};


const clean = (v: string | undefined): string => (v ?? "").replace(/\s+/g, " ").trim();

export function parseRating(v: string): number | null {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}


export function parseDate(v: string): Date | null {
    if(!v) return null;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
}


export function hashContent(content: string, externalId: string | null): string {
    const base =  content.toLowerCase();
    return createHash("sha256").update(externalId ? `${externalId}\n${base}` : base).digest("hex");
}


/** Returns a normalized row, or null if the row has no usable content. */

export function normalizeRow(raw: Record<string, string>, m: ColumnMapping): NormalizedRow | null {
    const content = clean(raw[m.content]);
    if(!content) return null;
    const externalId = m.externalId ? clean(raw[m.externalId]) || null : null;
    return {
        externalId,
        customerId: m.customerId ? clean(raw[m.customerId]) || null : null,
        content,
        contentHash: hashContent(content, externalId),
        rating: m.rating ? parseRating(clean(raw[m.rating])) : null,
        product: m.product ? clean(raw[m.product]) || null : null,
        submittedAt: m.submittedAt ? parseDate(clean(raw[m.submittedAt])) : null,
    };

}



