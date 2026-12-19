import { z } from "zod";

/** A text field that may be left empty; empty becomes null before it reaches the database. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters`)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const centerCreateSchema = z.object({
  name: z.string().trim().min(2, "Center name must be at least 2 characters").max(120),
  address: optionalText(500),
  description: optionalText(1000),
  contactPhone: optionalText(40),
  contactEmail: z
    .string()
    .trim()
    .max(200)
    .optional()
    .nullable()
    .refine((v) => !v || z.string().email().safeParse(v).success, "Enter a valid contact email")
    .transform((v) => (v ? v : null)),
});
export type CenterCreateValues = z.infer<typeof centerCreateSchema>;

export const centerUpdateSchema = z
  .object({
    name: z.string().trim().min(2, "Center name must be at least 2 characters").max(120),
    address: optionalText(500),
    description: optionalText(1000),
    contactPhone: optionalText(40),
    contactEmail: z
      .string()
      .trim()
      .max(200)
      .optional()
      .nullable()
      .refine((v) => !v || z.string().email().safeParse(v).success, "Enter a valid contact email")
      .transform((v) => (v ? v : null)),
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type CenterUpdateValues = z.infer<typeof centerUpdateSchema>;

const weekday = z.number().int().min(0).max(6);

/**
 * Chapter settings. `classStructure: "separate_days"` needs two DIFFERENT weekdays (0 = Sunday ...
 * 6 = Saturday); `same_day` ignores any weekdays sent with it. The database enforces the same
 * rule (CHECK constraint and set_class_structure()), this only gives the form a readable message.
 */
export const chapterUpdateSchema = z
  .object({
    name: z.string().trim().min(2, "Chapter name must be at least 2 characters").max(120).optional(),
    classStructure: z.enum(["same_day", "separate_days"]).optional(),
    mathWeekday: weekday.nullable().optional(),
    englishWeekday: weekday.nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.name === undefined && v.classStructure === undefined) {
      ctx.addIssue({ code: "custom", message: "Nothing to update" });
    }
    if (v.classStructure === "separate_days") {
      if (v.mathWeekday == null || v.englishWeekday == null) {
        ctx.addIssue({ code: "custom", message: "Choose a weekday for Mathematics and one for English" });
      } else if (v.mathWeekday === v.englishWeekday) {
        ctx.addIssue({ code: "custom", message: "Mathematics and English need different days in this structure" });
      }
    }
  });
export type ChapterUpdateValues = z.infer<typeof chapterUpdateSchema>;

export const centerLeaderSchema = z.object({ userId: z.string().uuid("Choose a person") });
export const activeCenterSchema = z.object({ centerId: z.string().uuid().nullable() });
