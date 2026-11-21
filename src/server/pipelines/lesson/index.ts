import { z } from 'zod';
import { lessonSchema } from '../../../lib/lesson';
import { auditLesson, generateLesson, type LessonMaterials } from '../../agents/tutor';
import { draftSchema, lessonAuditSchema } from '../../agents/tutor/schema';
import type { generateStructured } from '../../ai';
import type { CallContext } from '../../ai/call-record';
import type { KnowledgeCard } from '../../content/knowledge-card';
import type { RoleConfig } from '../../content/role-config';
import { searchKnowledgeCards, tokenize } from '../../retrieval/search-knowledge-cards';

export function prepareLesson(
  role: RoleConfig,
  cards: readonly KnowledgeCard[],
  skillId: string,
  feedback: LessonMaterials['feedback'],
  route?: {
    title: string;
    exercise: string;
    criteria: string[];
    learningGoal: string;
    learnerGoal?: string;
    catalogSkill: string | null;
  },
) {
  const skill = role.skills
    .flatMap((a) => a.topics)
    .find((t) => t.skillId === skillId && !t.deprecated);
  if (!skill) return null;
  const criteria =
    route?.criteria ??
    role.criteria.filter((c) => c.skillId === skillId && !c.deprecated).map((c) => c.description);
  const query = [
    route?.title ?? skill.title,
    route?.exercise,
    ...criteria,
    feedback?.question,
    feedback?.claim,
  ]
    .filter(Boolean)
    .join('\n');
  // A route can introduce a skill that has no catalogue tag. Search that role's corpus
  // with the locked exercise; the tutor may leave every candidate passage uncited.
  const skillIds = route && !cards.some((card) => card.skills.includes(skillId)) ? [] : [skillId];
  const retrieval = searchKnowledgeCards(role.roleId, cards, { query, skillIds });
  // Role packs cover many topics. Only pass the teaching activity most relevant to this skill.
  const terms = new Set(
    tokenize([skill.title, ...criteria, ...retrieval.hits.map((h) => h.text)].join('\n')),
  );
  // An original route topic has no equivalent bank activity, even if its role has a pack.
  const activities = route?.catalogSkill === null ? [] : role.lessonRequirements;
  const requirements = activities
    .map((text) => ({
      text,
      matches: [...new Set(tokenize(text))].filter((t) => t.length > 1 && terms.has(t)).length,
    }))
    .filter((r) => r.matches > 0)
    .sort((a, b) => b.matches - a.matches)
    .slice(0, 1)
    .map((r) => r.text);
  const materials: LessonMaterials = {
    role: role.name,
    skill: route?.title ?? skill.title,
    ...(route && {
      learningGoal: route.learningGoal,
      ...(route.learnerGoal && { learnerGoal: route.learnerGoal }),
      exercise: route.exercise,
      questionReferences: role.questionTemplates
        .filter((q) => !q.deprecated && q.skillIds.includes(skillId))
        .slice(0, 2)
        .map((q) => q.prompt),
    }),
    criteria,
    requirements,
    feedback,
    passages: retrieval.hits.map((h, i) => ({ number: i + 1, title: h.title, text: h.text })),
  };
  return { skillId, retrieval, materials };
}

// The actual calls retain their full usage and model metadata in llm_calls.
const callSchema = z.object({
  invocationId: z.uuid(),
  attempt: z.int().positive(),
  promptRef: z.string(),
  responseModel: z.string().nullable(),
  requestedModel: z.string(),
});

const authored = z.object({ output: draftSchema, call: callSchema });

const audited = z.object({ output: lessonAuditSchema, call: callSchema });
const revisionPass = z.object({ draft: authored, audit: audited.optional() });
const maxRevisions = 2;

export class LessonQualityError extends Error {}

export const lessonProgressSchema = z.object({
  initial: authored,
  revised: authored.optional(),
  audit: audited.optional(),
  revisions: z.array(revisionPass).max(maxRevisions).optional(),
});
type LessonProgress = z.infer<typeof lessonProgressSchema>;

export async function runLesson(
  input: NonNullable<ReturnType<typeof prepareLesson>>,
  ctx: CallContext,
  signal?: AbortSignal,
  generate?: typeof generateStructured,
  progress?: LessonProgress,
  checkpoint?: (
    step: 'auditing' | 'revising' | 'publishing' | 'review_failed',
    progress: LessonProgress,
  ) => Promise<void>,
) {
  let initial = progress?.initial;
  if (!initial) {
    const { output, ...call } = await generateLesson(input.materials, ctx, signal, generate);
    initial = { output, call: callSchema.parse(call) };
    await checkpoint?.('auditing', { initial });
  }
  let audit = progress?.audit;
  if (!audit) {
    const { output, ...call } = await auditLesson(
      input.materials,
      initial.output,
      ctx,
      signal,
      generate,
    );
    audit = { output, call: callSchema.parse(call) };
    await checkpoint?.(audit.output.edits.length ? 'revising' : 'publishing', { initial, audit });
  }
  let final = initial;
  let finalAudit = audit;
  const revisions: z.infer<typeof revisionPass>[] =
    progress?.revisions ?? (progress?.revised ? [{ draft: progress.revised }] : []);
  for (let index = 0; finalAudit.output.edits.length; index++) {
    if (index >= maxRevisions) {
      // Keep the rejected versions inspectable until a learner explicitly retries from a fresh draft.
      await checkpoint?.('review_failed', { initial, audit, revisions });
      throw new LessonQualityError('The course still requires corrections.');
    }
    let pass = revisions[index];
    if (!pass) {
      const { output, ...call } = await generateLesson(input.materials, ctx, signal, generate, {
        draft: final.output,
        edits: finalAudit.output.edits,
      });
      pass = { draft: { output, call: callSchema.parse(call) } };
      revisions.push(pass);
      await checkpoint?.('auditing', { initial, audit, revisions });
    }
    final = pass.draft;
    if (!pass.audit) {
      const { output, ...call } = await auditLesson(
        input.materials,
        final.output,
        ctx,
        signal,
        generate,
        finalAudit.output.edits,
      );
      pass.audit = { output, call: callSchema.parse(call) };
      await checkpoint?.(output.edits.length ? 'revising' : 'publishing', {
        initial,
        audit,
        revisions,
      });
    }
    finalAudit = pass.audit;
  }
  const { output, call } = final;
  const steps = output.steps.map(({ sourceNumbers, ...step }, i) => ({
    ...step,
    id: 'step-' + (i + 1),
    sourcePassageIds: [
      ...new Set(sourceNumbers.map((n) => input.retrieval.hits[n - 1]!.passageId)),
    ],
  }));
  const content = lessonSchema.parse({
    ...output,
    skillId: input.skillId,
    ...(input.materials.exercise && {
      target: { exercise: input.materials.exercise, criteria: input.materials.criteria },
    }),
    steps,
    sourcePassageIds: [...new Set(steps.flatMap((s) => s.sourcePassageIds))],
  });
  return { content, call, initial, audit, finalAudit, revisions };
}
