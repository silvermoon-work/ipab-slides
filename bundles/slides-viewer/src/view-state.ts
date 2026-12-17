import { z } from "zod";

export const projectionInputSchema = z
  .object({
    resultId: z.string().min(1).optional(),
    revision: z.number().int().nonnegative().optional(),
    offset: z.number().int().nonnegative().optional(),
  })
  .strict();

export const projectionPageSchema = z
  .object({
    resultId: z.string().min(1),
    revision: z.number().int().nonnegative(),
    json: z.string().min(1),
    nextOffset: z.number().int().positive().nullable(),
  })
  .strict();

export const slideRevealConfigSchema = z
  .object({
    transition: z
      .enum(["none", "fade", "slide", "convex", "concave", "zoom"])
      .optional(),
    controls: z.boolean().optional(),
    progress: z.boolean().optional(),
    slideNumber: z.boolean().optional(),
    center: z.boolean().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  })
  .strict();

export const renderDeckOutputSchema = z
  .object({
    title: z.string().min(1),
    revision: z.number().int().nonnegative(),
    reveal: slideRevealConfigSchema,
    themeCss: z.string(),
    templateStyles: z
      .array(
        z.object({ templateId: z.string().min(1), css: z.string() }).strict(),
      )
      .readonly(),
    sectionsHtml: z.string(),
    slides: z
      .array(
        z
          .object({
            id: z.string().min(1),
            template: z.string().min(1),
            sectionId: z.string().min(1),
            sectionTitle: z.string().min(1),
            html: z.string(),
            notes: z.string().optional(),
          })
          .strict(),
      )
      .readonly(),
  })
  .strict();

export const slidesViewStateSchema = z
  .object({
    slideIndex: z.number().int().nonnegative(),
    slideId: z.string().min(1).nullable(),
  })
  .strict();

export type SlidesViewState = z.infer<typeof slidesViewStateSchema>;

export type DeckView = z.infer<typeof renderDeckOutputSchema>;
