import { generateStructured } from '../../ai';
import type { CallContext } from '../../ai/call-record';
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
  questionReferences?: string[];
  criteria: string[];
  requirements: string[];
  passages: { number: number; title: string; text: string }[];
  feedback: { question: string; claim: string; quotes: string[]; instruction: string } | null;
}

// Production examples describe the shape without seeding a scenario, vocabulary, or decision.
function example(): LessonDraft {
  const question = {
    kind: 'short_answer' as const,
    prompt: '本题的事实、约束，以及请学员独立完成的事。',
    answer: '符合题设的一份作答，注明它成立的条件。',
    explanation: '用本题的事实解释这份作答为什么成立。',
  };
  return {
    title: '本次要解决的工作问题',
    objectives: ['学完后能独立完成的事。'],
    steps: [
      {
        title: '当前要解决的问题',
        check: question,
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
    practice: [{ ...question, prompt: '有一个条件已经改变，交代新条件并提问。' }],
  };
}

function offlineLesson(materials: LessonMaterials): LessonDraft {
  const goals = materials.criteria.join('；');
  const exercise = materials.exercise ?? materials.feedback?.instruction;
  const check = {
    kind: 'short_answer' as const,
    prompt:
      exercise && exercise.length <= 480
        ? exercise
        : '请从题设中找出影响判断的事实，写下你的做法与依据。',
    answer: goals.slice(0, 1400) || '写出你选的做法，以及它依赖的条件。',
    explanation: '逐句对照你用到的事实，检查能否用它来说明自己的选择。',
  };
  const practice = {
    kind: 'short_answer' as const,
    prompt: '挑一个会改变原答的条件，写出它发生变化后你会怎么回应。',
    answer: '明确写出新条件、改动后的回答和理由。',
    explanation: '对照前后两份答案，圈出不同的那一步。',
  };
  return {
    title: materials.skill + '练习',
    objectives: ['独立完成一次岗位练习，并说明作答依据。'],
    steps: [
      {
        title: '试着作答',
        check,
        body: (materials.passages[0]?.text ?? exercise ?? check.answer).slice(0, 2400),
        narration: '读一遍你刚才写的答案，找出其中用到的一条题设。',
        sourceNumbers: materials.passages.length ? [1] : [],
        diagram: {
          kind: 'mermaid',
          code: 'flowchart TD\nA["题目给的事实"]\nB["取决于它的选择"]\nA --> B',
          caption: '用题目给的事实说明一次选择。',
        },
      },
      {
        title: '换个条件再看',
        body: '挑出你刚才用到的一条事实。假设它变了，看看原来的回答还成立吗？',
        narration: '具体说出你会改哪句话，为什么改。',
        sourceNumbers: [],
      },
    ],
    practice: [practice],
  };
}
export async function generateLesson(
  materials: LessonMaterials,
  ctx: CallContext,
  signal?: AbortSignal,
  generate = generateStructured,
  revision?: { draft: LessonDraft; edits: LessonAudit['edits'] },
) {
  const sample = example();
  return generate({
    purpose: revision ? 'lesson.revise' : 'lesson.generate',
    prompt: revision ? lessonRevisionPrompt : lessonPrompt,
    schema: tutorSchema(
      materials.passages.length,
      await lessonDiagramRenderer(),
      Boolean(materials.exercise),
    ),
    example: sample,
    offlineOutput: () => revision?.draft ?? offlineLesson(materials),
    messages: [
      { role: 'user', content: JSON.stringify(revision ? { materials, ...revision } : materials) },
    ],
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
      ...(step.diagram ? [step.diagram.caption, step.diagram.code] : []),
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
  const tasks = [
    ...draft.steps.flatMap((step, i) =>
      step.check ? [{ id: 'step-' + (i + 1), prompt: step.check.prompt }] : [],
    ),
    ...draft.practice.map((q, i) => ({ id: 'practice-' + (i + 1), prompt: q.prompt })),
  ];
  const sample = {
    checks: materials.criteria.map((_, i) => ({
      criterion: i + 1,
      task: tasks[0]!.id,
      evidence: '说明作答者需要给出的可观察结果。',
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
            (check.task !== null && !tasks.some((task) => task.id === check.task)),
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Provide one audit check in order per criterion; reference an actual question.',
        });
      }
      if (audit.checks.some((check) => check.task === null) && !audit.edits.length) {
        ctx.addIssue({ code: 'custom', message: 'A missing task needs a concrete edit.' });
      }
      if (!audit.edits.every((edit) => fields.some((field) => field.includes(edit.quote)))) {
        ctx.addIssue({ code: 'custom', message: 'Quote a contiguous passage of the draft.' });
      }
    }),
    example: sample,
    offlineOutput: () => sample,
    messages: [{ role: 'user', content: JSON.stringify({ materials, tasks, draft, priorEdits }) }],
    ctx,
    signal,
  });
}
