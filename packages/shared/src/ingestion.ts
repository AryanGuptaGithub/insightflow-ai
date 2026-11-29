import { z } from "zod";

export const columnMappingSchema = z.object({
    content: z.string().min(1),
    externalId: z.string().min(1).optional(),
    customerId: z.string().min(1).optional(),
    rating: z.string().min(1).optional(),
    submittedAt: z.string().min(1).optional(),
    product: z.string().min(1).optional(),
});


export type ColumnMapping = z.infer<typeof columnMappingSchema>;

