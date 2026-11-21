import { z } from 'zod';
import { lessonSchema, stepSchema } from '../../../lib/lesson';

export const draftSchema = lessonSchema
  .pick({ title: true, objectives: true, practice: true })
  .extend({
    steps: z
      .array(stepSchema.extend({ sourceNumbers: z.array(z.int().positive()).max(5) }))
      .min(2)
      .max(6),
  });
export type LessonDraft = z.infer<typeof draftSchema>;

export function tutorSchema(
  sourceCount: number,
  renderDiagram: (code: string) => string | null,
  routeExercise = false,
) {
  return draftSchema.superRefine((draft, ctx) => {
    if (!draft.steps.some((s) => s.diagram) || !draft.steps[0]?.check) {
      ctx.addIssue({
        code: 'custom',
        message: 'Include a diagram and a self-contained opening question.',
      });
    }
    if (routeExercise && draft.steps[0]?.check?.kind !== 'short_answer') {
      ctx.addIssue({
        code: 'custom',
        path: ['steps', 0, 'check'],
        message: 'A route exercise must open with independent written work.',
      });
    }
    if (draft.steps.some((step) => step.sourceNumbers.some((n) => n > sourceCount))) {
      ctx.addIssue({ code: 'custom', message: 'Cite only supplied passages by number.' });
    }
    for (const [i, step] of draft.steps.entries()) {
      if (step.diagram && !renderDiagram(step.diagram.code))
        ctx.addIssue({
          code: 'custom',
          path: ['steps', i, 'diagram'],
          message: 'Invalid lesson diagram.',
        });
    }
  });
}

const auditCheck = z.strictObject({
  criterion: z.int().positive(),
  task: z.string().trim().min(1).max(40).nullable(),
  evidence: z.string().trim().min(1).max(140),
});

export const lessonAuditSchema = z.strictObject({
  checks: z.array(auditCheck),
  edits: z
    .array(
      z.strictObject({
        quote: z.string().trim().min(1).max(220),
        instruction: z.string().trim().min(1).max(320),
      }),
    )
    .max(3),
});
export type LessonAudit = z.infer<typeof lessonAuditSchema>;
