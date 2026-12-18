# 07: Data Normalization and De-duplication

> Part of the [InsightFlow AI Engineering Handbook](../learning/README.md). Verified against commit `3e005e9` (2026-12-18).
>
> **Status:** ✅ Row normalization and content hashing are implemented and unit-tested (9 tests). Every example below was run through the real `normalize.ts`. 🟡 Gaps: `duplicateRows` is miscounted after partial retries; identical short texts without an external id collapse into one row; no Unicode normalization; ambiguous dates.

## 1. What problem does this feature solve?

Raw CSV cells are messy: extra spaces and line breaks, ratings like `"5/5"` or `"4.0"`, dates in different formats, empty rows, and the same feedback uploaded twice. Normalization turns each raw row into a **clean, predictable record**. De-duplication ensures the same piece of feedback is **stored once per workspace**, even across multiple uploads.

## 2. Why is this feature needed?

- AI analysis and statistics are only as good as the input. Duplicates inflate counts ("200 complaints" might really be 100).
- Users re-upload overlapping exports all the time (this month's export overlaps last month's).
- Invalid ratings or dates shouldn't throw away the useful text.

## 3. Fundamental concepts (beginner level)

- **Normalization:** converting different representations of the same value into one canonical form, e.g. `"  Late\n delivery "` → `"Late delivery"`.
- **Hash function:** turns any text into a fixed-length fingerprint (SHA-256 → 64 hex characters). The same input always gives the same hash; different inputs (practically) never collide. Comparing hashes is cheap, and a hash is short enough to index.
- **Content hash for de-duplication:** compute the fingerprint of the normalized content, store it, and let a **unique index** reject a second row with the same fingerprint.
- **Natural key / external id:** an id from the source system (e.g. a ticket number). It tells you whether two identical texts are really the same record.
- **Lenient vs strict parsing:** lenient replaces bad values with `null` and keeps the row; strict rejects the row. This code is lenient for ratings and dates, strict only for empty content.

## 4. How it works in InsightFlow AI

For every parsed CSV row, the worker calls `normalizeRow(raw, mapping)`:

| Output field | Rule |
|---|---|
| `content` | `clean()` the mapped column: collapse **all** whitespace (spaces, tabs, newlines) to single spaces, then trim. **Empty → the row is "failed"** (`null` returned). |
| `externalId`, `customerId`, `product` | `clean()`, then an empty string becomes `null`. `null` if not mapped. |
| `rating` | `Number(value)` must be an **integer from 1 to 5**, else `null` |
| `submittedAt` | `new Date(value)`; invalid → `null` |
| `contentHash` | `sha256(externalId + "\n" + lowercase(content))`, or `sha256(lowercase(content))` when there's no external id |

Rows are inserted with `createMany({ skipDuplicates: true })`. PostgreSQL's `ON CONFLICT DO NOTHING` skips any row whose `(workspace_id, content_hash)` already exists, **from this upload or any earlier one in the same workspace**.

Counters on the job:
- `failedRows` = rows with no usable content.
- `processedRows` = rows actually inserted.
- `duplicateRows` = `valid − processedRows`.
- `totalRows` = all parsed rows.

**Verified behaviour examples:**

| Input | Result |
|---|---|
| `"Line one\n\nLine   two"` | `"Line one Line two"` (paragraph breaks are lost) |
| `"Great"` vs `"great"`, no external id | **Same hash**, so the second is a duplicate |
| `"great"` with id `A1` vs `"great"` with id `B2` | Different hashes, both kept |
| `"great"` with id `A1` vs `"great"` with no id | Different hashes, both kept |
| `"great!"` vs `"great"` | Different hashes (punctuation matters) |
| `"café"` composed (NFC) vs decomposed (NFD) | **Different hashes**: no Unicode normalization |
| rating `"4.0"` / `"5/5"` / `""` / `" 3 "` | `4` / `null` / `null` / `3` |
| date `"2026-10-12"` | `2026-10-12T00:00:00.000Z` |
| date `"12/10/2026"` | `2026-12-10`: read as **month first** (US style) |
| date `"31/12/2026"` | `null`: day-first dates silently become null when the day is over 12 |

## 5. Actual source file paths

| File | Role |
|---|---|
| [apps/worker/src/services/normalize.ts](../../apps/worker/src/services/normalize.ts) | `clean`, `parseRating`, `parseDate`, `hashContent`, `normalizeRow`, `ColumnMapping` type |
| [apps/worker/src/services/normalize.test.ts](../../apps/worker/src/services/normalize.test.ts) | 9 unit tests |
| [apps/worker/src/processors/csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts) | Calls `normalizeRow`, batches, counts |
| [packages/database/prisma/schema.prisma](../../packages/database/prisma/schema.prisma) | `@@unique([workspaceId, contentHash])` on `Feedback` |
| [migration 20261201070418_add_duplicate_rows](../../packages/database/prisma/migrations/20261201070418_add_duplicate_rows/migration.sql) | Adds the `duplicate_rows` column |

## 6. Important functions and responsibilities

| Function | Responsibility |
|---|---|
| `clean(v)` | `(v ?? "").replace(/\s+/g, " ").trim()`. Also turns `undefined` (a missing cell) into `""`. |
| `parseRating(v)` | Integer 1–5 or `null` |
| `parseDate(v)` | A valid `Date` or `null` |
| `hashContent(content, externalId)` | Case-insensitive SHA-256 fingerprint, optionally scoped by external id |
| `normalizeRow(raw, mapping)` | Builds a `NormalizedRow`, or `null` when content is empty |

## 7. Step-by-step execution flow (one row)

1. Raw row from csv-parse: `{ external_id: "FB001", feedback: " Delivery  was late\n", rating: "2" }`.
2. Mapping: `{ content: "feedback", externalId: "external_id", rating: "rating" }`.
3. `content = clean(" Delivery  was late\n")` = `"Delivery was late"` (non-empty, so continue).
4. `externalId = "FB001"`; `customerId`, `product`, `submittedAt` = `null` (not mapped).
5. `rating = parseRating("2")` = `2`.
6. `contentHash = sha256("FB001\ndelivery was late")`.
7. The processor adds the row to the batch with `workspaceId`, `dataSourceId`, `ingestionJobId`.
8. At 500 rows (or the end), `createMany(..., skipDuplicates)`; `processed += inserted count`.

**Why the `\n` separator in the hash is safe:** `clean()` has already replaced every newline in both `content` and `externalId` with a space. Neither part can contain the separator, so `("A", "B\nC")` and `("A\nB", "C")` can never hash to the same value.

## 8. Important code snippets

```ts
// apps/worker/src/services/normalize.ts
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
```

Duplicate counting (from [csv.processor.ts](../../apps/worker/src/processors/csv.processor.ts), condensed), added in the latest commit `3e005e9`:

```ts
for (const raw of rows) {
  const n = normalizeRow(raw, mapping);
  if (!n) { failed++; continue; }
  valid++;
  batch.push({ workspaceId: job.workspaceId, dataSourceId: job.dataSourceId, ingestionJobId: job.id, ...n });
  if (batch.length >= BATCH) await flush();
}
await flush();
// … duplicateRows: valid - processed
```

## 9. Technical decisions and why they were made

| Decision | Reason |
|---|---|
| Pure functions in a separate `services/normalize.ts` | Easy to unit-test without a database or queue (9 tests run in milliseconds) |
| De-duplicate in the **database** (unique index), not in memory | Works across uploads, across concurrent workers, and across retries |
| Lower-case only the **hash input**; store the original text | Case differences shouldn't create duplicates, but the original wording is preserved for display and AI |
| Include the external id in the hash when present | Two different customers writing the identical sentence are different records |
| Lenient rating and date parsing | One bad cell shouldn't throw away the feedback text, which is the most valuable field |
| Formula-looking text kept as-is | It's data, not a formula; the test "keeps formula text as plain text" enforces this |

## 10. Alternative approaches and trade-offs

| Alternative | Trade-off |
|---|---|
| Unique on `(workspace_id, external_id)` when present | Captures "same record updated" (an edited review would update instead of duplicating); needs upsert logic |
| Fuzzy / near-duplicate detection (MinHash, SimHash, embeddings) | Catches "Delivery was late!!" vs "delivery was late"; costly and probabilistic. Embeddings arrive with the AI phases. |
| Unicode normalization (`content.normalize("NFC")`) and punctuation stripping before hashing | Fewer missed duplicates; risk of merging texts that really differ |
| Strict date formats per mapping (e.g. `"DD/MM/YYYY"`) with a date library | Removes the month/day ambiguity; the user must specify the format |
| Report per-row errors (which row failed and why) | Better user experience; needs storage for row-level errors |

## 11. Failure scenarios and edge cases

| Case | Effect |
|---|---|
| **Partial insert, then retry** (BullMQ retry or manual retry) | 🔍 Rows from the earlier attempt conflict with themselves and are counted as **duplicates**, not processed. Data is correct; counters are wrong. Fix: count `feedback WHERE ingestion_job_id = job.id` at completion. |
| Short identical texts with **no external id** ("Great", "Thanks") | Only the **first** is stored per workspace. Sentiment counts are understated. This is the most important analytic trade-off of this design. |
| Re-uploading an **edited** review with the same external id | Different hash → stored as a **new** row; the old one remains |
| Day-first dates (`31/12/2026`, `05/04/2026`) | `null`, or **silently wrong** (April 5th read as May 4th) |
| Date-times without a time zone (`2026-10-12 14:00`) | Parsed in the worker's local time zone, so results depend on server time-zone settings |
| Composed vs decomposed Unicode | Not treated as duplicates |
| Ratings on other scales (1–10, stars, `"5/5"`) | `null` |
| Mapping column missing from a ragged row | `clean(undefined)` → `""`. Empty content → failed row; empty optional field → `null`. |
| `mapping` is null on the job | `m.content` throws → the job fails (no guard) |

## 12. Security considerations

- Content is stored **verbatim** (after whitespace cleanup). No HTML or formula escaping at write time. That's correct for storage; **output encoding** must happen where data is displayed or exported (HTML escaping in the future frontend, formula escaping in CSV exports).
- SHA-256 here is for **identity**, not security. Hashes aren't secret and don't need to be.
- Prisma uses parameterized queries, so feedback text can't cause SQL injection.

## 13. Testing approach

[normalize.test.ts](../../apps/worker/src/services/normalize.test.ts), 9 tests:

| Test | Checks |
|---|---|
| trims and collapses whitespace | `" Late  delivery \n"` → `"Late delivery"`; rating `"2"` → 2 |
| keeps formula text as plain text | `"=SUM(A1)"` unchanged |
| returns null for empty content | whitespace-only content → `null` |
| nulls out invalid rating and date | rating 9 → null, `"nope"` → null, row still valid |
| hash is case-insensitive and stable | `"Late"` vs `"late"` (same id) |
| hash differs by external id | ids `1` vs `2` |
| matches across rows without an id | `"late"` vs `"LATE"` |
| parses ratings 1 to 5 only | `5` ok; `0`, `3.5` → null |
| parses valid dates | ISO date → `Date`; `""` → null |

**Not tested:** `duplicateRows` counting, batching over 500, behaviour on retries, date ambiguity, Unicode.

## 14. Common interview questions

1. *How do you de-duplicate feedback?* A SHA-256 hash of the normalized, lower-cased text (prefixed by the external id when there is one), a unique index on `(workspace_id, content_hash)`, and `INSERT … ON CONFLICT DO NOTHING`.
2. *Why do it in the database instead of in code?* The database enforces it atomically across uploads, workers and retries. An in-memory `Set` only sees one file.
3. *Why keep rows with an invalid rating?* The text is the valuable part; a bad rating cell becomes `null`.
4. *What counts as a failed row?* Only rows whose content is empty after cleaning.

## 15. Advanced follow-up questions

- *Your duplicate counter is wrong after retries. Why, and how would you fix it?* `skipDuplicates` can't tell "a duplicate of another upload" from "I already inserted this in an earlier attempt". Count the job's own rows at the end, or use `INSERT … RETURNING` and track ids per batch.
- *Is it right that two customers saying "Great" become one row?* Only when no external id is mapped. For analytics it understates volume. Options: require an external or customer id for de-duplication, include `customerId` and `submittedAt` in the hash, or de-duplicate only within one upload.
- *How would you handle 10 million rows?* A streaming parser, `COPY` into a staging table, then one `INSERT … SELECT … ON CONFLICT DO NOTHING`; compute counts with SQL.
- *Hash collisions?* SHA-256 collisions are practically impossible. The real risk is *semantic* collisions caused by normalization choices.

## 16. Interview explanation (DRAFT: personalize before using)

> "Each CSV row goes through a pure normalization function. It collapses whitespace, turns ratings into integers from 1 to 5 or null, parses dates leniently, and drops rows with no text. For de-duplication I hash the lower-cased content, prefixed with the source system's id when there is one, and rely on a unique index on workspace plus hash, inserting with `ON CONFLICT DO NOTHING`. That makes re-uploads and job retries safe for the data. The job stores counts of failed, processed and duplicate rows. Two honest caveats: the duplicate counter is wrong if a partially processed job is retried, and without an external id, identical short messages like 'Great' collapse into one row, which understates volume. I'd fix the first by counting the job's own rows at the end."
