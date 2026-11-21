import { generateStructured } from '../../ai';
import type { CallContext } from '../../ai/call-record';
import type { JudgmentPlan } from './judgment';
import { lessonDiagramRenderer } from '../../domain/lesson-diagram';
import {
  lessonAuditPrompt,
  lessonPrompt,
  lessonRevisionPrompt,
  lessonTimingAuditPrompt,
} from './prompts';
import { lessonAuditSchema, tutorSchema, type LessonDraft, type LessonAudit } from './schema';

export interface LessonMaterials {
  role: string;
  skill: string;
  exercise?: string;
  learningGoal?: string;
  learnerGoal?: string;
  questionReferences?: string[];
  criteria: string[];
  requirements: string[];
  passages: { number: number; title: string; text: string }[];
  feedback: { question: string; claim: string; quotes: string[]; instruction: string } | null;
}

// Production examples describe the shape without seeding a scenario, vocabulary, or decision.
function example(): LessonDraft {
  return {
    title: '本次要解决的工作问题',
    objectives: ['学完后能独立完成的事。'],
    steps: [
      {
        title: '当前要解决的问题',
        body: '用题设中的事实讲清一个容易误判的地方。',
        narration: '说一句与本题有关、听完能照做的话。',
        sourceNumbers: [],
        diagram: {
          kind: 'mermaid',
          code: 'flowchart TD\nA["题中条件"]\nB["与之有关的结果"]\nA --> B',
          caption: '本题中图上两个具体对象的关系。',
        },
      },
      {
        title: '后续要处理的问题',
        body: '说明这一步如何用上新条件。',
        narration: '自然地说清这一步怎么判断。',
        sourceNumbers: [],
      },
    ],
    practice: [],
  };
}

function offlineLesson(materials: LessonMaterials, decisionPlan?: JudgmentPlan): LessonDraft {
  const exercise = materials.exercise ?? materials.feedback?.instruction;
  const explanation = materials.passages[0]?.text ?? materials.criteria[0] ?? materials.skill;
  return {
    title: (materials.skill + '练习').slice(0, 100),
    objectives: [(materials.criteria[0] ?? materials.skill).slice(0, 480)],
    steps: [
      {
        title: '看清这个决定依赖的事实',
        body: explanation.slice(0, 2400),
        narration: '从图里“题目给的事实”看过去，本次选择要能用这些事实说得通。',
        sourceNumbers: materials.passages.length ? [1] : [],
        diagram: {
          kind: 'mermaid',
          code: 'flowchart TD\nA["题目给的事实"]\nB["取决于它的选择"]\nA --> B',
          caption: '用题目给的事实说明一次选择。',
        },
      },
      {
        title: '换个条件再看',
        body: '如果使这次选择成立的条件变了，原来的做法也需要重新判断。',
        narration: '比较前后两个场景时，先指出改变的条件，再看它能否影响原来的选择。',
        sourceNumbers: [],
      },
    ],
    practice:
      exercise && (!decisionPlan || decisionPlan.variation)
        ? [
            {
              kind: 'short_answer',
              prompt: exercise.slice(0, 1200),
              answer: materials.criteria.join('；').slice(0, 1400) || explanation.slice(0, 1400),
              explanation: '对照题中给出的事实，说明为什么在这个条件下这样做。',
            },
          ]
        : [],
  };
}
export async function generateLesson(
  materials: LessonMaterials,
  ctx: CallContext,
  signal?: AbortSignal,
  generate = generateStructured,
  revision?: { draft: LessonDraft; edits: LessonAudit['edits'] },
  decisionPlan?: JudgmentPlan,
) {
  const sample = example();
  return generate({
    purpose: revision ? 'lesson.revise' : 'lesson.generate',
    prompt: revision ? lessonRevisionPrompt : lessonPrompt,
    schema: tutorSchema(materials.passages.length, await lessonDiagramRenderer()),
    example: sample,
    offlineOutput: () => revision?.draft ?? offlineLesson(materials, decisionPlan),
    messages: [{ role: 'user', content: JSON.stringify({ materials, decisionPlan, ...revision }) }],
    ctx,
    signal,
  });
}

export function auditLesson(
  materials: LessonMaterials,
  draft: LessonDraft,
  ctx: CallContext,
  signal?: AbortSignal,
  generate = generateStructured,
  priorEdits?: LessonAudit['edits'],
) {
  const questions = [
    ...draft.steps.flatMap((step) => (step.check ? [step.check] : [])),
    ...draft.practice,
  ];
  const fields = [
    draft.title,
    ...draft.objectives,
    ...draft.steps.flatMap((step) => [
      step.title,
      step.body,
      step.narration,
      ...(step.diagram
        ? [
            step.diagram.caption,
            step.diagram.kind === 'mermaid' ? step.diagram.code : JSON.stringify(step.diagram),
          ]
        : []),
    ]),
    ...questions.flatMap((q) => [
      q.prompt,
      q.answer,
      q.explanation,
      ...(q.kind === 'single_choice' ? q.options : []),
    ]),
  ];
  const timingClaim = fields.some(
    (field) =>
      /缓存/.test(field) &&
      /回填/.test(field) &&
      /写库|提交|删除/.test(field) &&
      /必须|只有|一定|保证|不可能|必然|必要条件/.test(field),
  );
  const teachingSteps = draft.steps.map((step, index) => ({
    id: 'step-' + (index + 1),
    title: step.title,
  }));
  const sample = {
    checks: materials.criteria.map((_, i) => ({
      criterion: i + 1,
      task: teachingSteps[0]!.id,
      evidence: '说明这一步用哪项条件、示范或观察解释该学习目标。',
    })),
    edits: [],
  };
  return generate({
    purpose: 'lesson.audit',
    prompt: timingClaim ? lessonTimingAuditPrompt : lessonAuditPrompt,
    schema: lessonAuditSchema.superRefine((audit, ctx) => {
      if (
        audit.checks.length !== materials.criteria.length ||
        audit.checks.some(
          (check, i) =>
            check.criterion !== i + 1 ||
            (check.task !== null && !teachingSteps.some((step) => step.id === check.task)),
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          message:
            'Provide one audit check in order per criterion; reference an actual teaching step.',
        });
      }
      if (audit.checks.some((check) => check.task === null) && !audit.edits.length) {
        ctx.addIssue({ code: 'custom', message: 'A missing explanation needs a concrete edit.' });
      }
      if (!audit.edits.every((edit) => fields.some((field) => field.includes(edit.quote)))) {
        ctx.addIssue({ code: 'custom', message: 'Quote a contiguous passage of the draft.' });
      }
    }),
    example: sample,
    offlineOutput: () => sample,
    messages: [
      { role: 'user', content: JSON.stringify({ materials, teachingSteps, draft, priorEdits }) },
    ],
    ctx,
    signal,
  });
}
