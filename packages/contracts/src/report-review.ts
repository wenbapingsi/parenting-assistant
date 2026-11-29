import { z } from 'zod';

export const ReportReviewFieldsSchema = z.array(
  z.strictObject({
    path: z.string(),
    value: z.union([z.string(), z.number()]),
    page: z.int().positive().optional(),
  }),
);

export type ReportReviewField = z.infer<typeof ReportReviewFieldsSchema>[number];
