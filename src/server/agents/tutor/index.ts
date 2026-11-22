import type { LessonDiagram } from '../../../lib/lesson';
import { capacityMaximum, capacityTrace, eventTrace } from '../../../lib/interactive-lesson';
import { generateStructured } from '../../ai';
import type { CallContext } from '../../ai/call-record';
import type { JudgmentPlan } from './judgment';
import { deliveryReviewIssues } from './delivery-review';
import {
  openingIdentifiers,
  readingEdits,
  readingIssues,
  type ReadingCheck,
} from './reading-checks';
import { lessonDiagramRenderer } from '../../domain/lesson-diagram';
import {
  lessonAuditPrompt,
  lessonPrompt,
  lessonRevisionPrompt,
  lessonTimingAuditPrompt,
} from './prompts';
import {
  currentLessonAuditSchema,
  tutorSchema,
  type LessonDraft,
  type LessonAudit,
} from './schema';

export interface RouteNeighbor {
  title: string;
  exercise: string;
}
export interface LessonSequence {
  previous?: RouteNeighbor & {
    lesson?: {
      id: string;
      teaching: { title: string; body: string; narration: string; diagram?: LessonDiagram }[];
      questions: string[];
    };
  };
  next?: RouteNeighbor;
}

export interface LessonMaterials {
  role: string;
  skill: string;
  exercise?: string;
  sequence?: LessonSequence;
  learningGoal?: string;
  learnerGoal?: string;
  questionReferences?: string[];
  criteria: string[];
  requirements: string[];
  passages: { number: number; title: string; text: string }[];
  feedback: { question: string; claim: string; quotes: string[]; instruction: string } | null;
}

// Production examples describe the shape without seeding a scenario, vocabulary, or decision.
function example(experiment?: JudgmentPlan['visualExperiment']): LessonDraft {
  let opening: LessonDiagram = {
    kind: 'mermaid',
    code: 'flowchart TD\nA["题中条件"]\nB["与之有关的结果"]\nA --> B',
    caption: '本题中图上两个具体对象的关系。',
  };
  if (experiment === 'capacity')
    opening = {
      kind: 'capacity',
      period: '时段',
      unit: '件',
      arrivals: [2, 1],
      capacity: 1,
      queueLimit: 1,
      caption: '调整每个时段能处理的数量。',
    };
  if (experiment === 'event_order')
    opening = {
      kind: 'event_order',
      slots: [{ id: 'item', label: '示意对象', initial: '起始值' }],
      events: [
        { op: 'set', target: 'item', label: '写入第一种值', value: '甲' },
        { op: 'set', target: 'item', label: '写入第二种值', value: '乙' },
      ],
      caption: '交换两步，比较留下的值。',
    };
  return {
    title: '本次要解决的工作问题',
    objectives: ['学完后能独立完成的事。'],
    steps: [
      {
        title: '当前要解决的问题',
        body: '用题设中的事实讲清一个容易误判的地方。',
        narration: '说一句与本题有关、听完能照做的话。',
        sourceNumbers: [],
        diagram: opening,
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
  const sample = example(decisionPlan?.visualExperiment);
  return generate({
    purpose: revision ? 'lesson.revise' : 'lesson.generate',
    prompt: revision ? lessonRevisionPrompt : lessonPrompt,
    schema: tutorSchema(
      materials.passages.length,
      await lessonDiagramRenderer(),
      decisionPlan?.visualExperiment,
    ),
    example: sample,
    offlineOutput: () =>
      revision?.draft ??
      (decisionPlan?.visualExperiment ? sample : offlineLesson(materials, decisionPlan)),
    messages: [{ role: 'user', content: JSON.stringify({ materials, decisionPlan, ...revision }) }],
    ctx,
    signal,
  });
}

export async function auditLesson(
  materials: LessonMaterials,
  draft: LessonDraft,
  ctx: CallContext,
  signal?: AbortSignal,
  generate = generateStructured,
  priorEdits?: LessonAudit['edits'],
  timeFocus?: JudgmentPlan['timeFocus'],
) {
  const questions = [
    ...draft.steps.flatMap((step) => (step.check ? [step.check] : [])),
    ...draft.practice,
  ];
  const draftFields = new Map<string, string>([['title', draft.title]]);
  draft.objectives.forEach((line, i) => draftFields.set('objective-' + (i + 1), line));
  draft.steps.forEach((step, i) => {
    const prefix = 'step-' + (i + 1) + '.';
    draftFields.set(prefix + 'title', step.title);
    draftFields.set(prefix + 'body', step.body);
    draftFields.set(prefix + 'narration', step.narration);
    if (step.diagram) {
      draftFields.set(prefix + 'caption', step.diagram.caption);
      draftFields.set(
        prefix + 'diagram',
        step.diagram.kind === 'mermaid' ? step.diagram.code : JSON.stringify(step.diagram),
      );
    }
  });
  questions.forEach((q, i) => {
    const prefix = 'question-' + (i + 1) + '.';
    draftFields.set(prefix + 'prompt', q.prompt);
    draftFields.set(prefix + 'answer', q.answer);
    draftFields.set(prefix + 'explanation', q.explanation);
    if (q.kind === 'single_choice')
      q.options.forEach((o, j) => draftFields.set(prefix + 'option-' + (j + 1), o));
  });
  const fields = [...draftFields.values()];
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
  const reviewKinds: ('statistics' | 'population' | 'progression')[] = [];
  if (
    fields.some((field) =>
      /\b[pP]\s?(?:[1-9]\d?(?:\.\d+)?|100)\b|分位|百分位|中位数|平均|均值|占比|转化率|百分[比点]|%|％/iu.test(
        field,
      ),
    )
  )
    reviewKinds.push('statistics', 'population');
  if (materials.sequence) reviewKinds.push('progression');
  const reviews = reviewKinds.map((kind) => ({
    kind,
    field: 'step-1.narration',
    conclusion: 'supported' as const,
    reason: '此处讲解能用所给材料说明。',
  }));
  // Line identifiers let the reviewer point to a literal sentence without putting user text in the system example.
  const evidenceLines: Record<string, string> = {};
  for (const [field, value] of draftFields) {
    if (!/^step-\d+\.(body|narration|caption)$/.test(field)) continue;
    const sentences = value
      .split(/(?<=[。！？!?])|\n+/u)
      .map((s) => s.trim())
      .filter(Boolean);
    sentences.forEach((sentence, i) => {
      evidenceLines[field + '/' + (i + 1)] = sentence;
    });
  }
  const narration = 'step-1.narration';
  const identifiers = openingIdentifiers(draftFields.get(narration) ?? '');
  const interactiveReadings = draft.steps.flatMap((step, i): object[] => {
    const diagram = step.diagram;
    const field = 'step-' + (i + 1) + '.diagram';
    if (diagram?.kind === 'event_order')
      return [
        {
          field,
          slots: diagram.slots.map((s) => s.label),
          original: eventTrace(diagram, false),
          swapped: eventTrace(diagram, true),
        },
      ];
    if (diagram?.kind !== 'capacity') return [];
    const capacities = [
      ...new Set([
        diagram.capacity,
        diagram.referenceCapacity ?? diagram.capacity,
        0,
        capacityMaximum(diagram),
      ]),
    ];
    return [
      {
        field,
        trials: capacities.map((capacity) => ({
          capacity,
          periods: capacityTrace(diagram, capacity),
        })),
      },
    ];
  });
  const reading: ReadingCheck = {
    opening: identifiers.map((_, i) => ({ term: '#' + (i + 1), role: 'label', gloss: null })),
    comparison: null,
  };
  const taskFields = new Map(materials.criteria.map((value, i) => ['criterion-' + (i + 1), value]));
  if (materials.exercise) taskFields.set('exercise', materials.exercise);
  const sample = {
    delivery: { condition: null, spoken: null },
    reading: {
      ...reading,
      opening: reading.opening.map((row) => ({ ...row, role: 'term' as const })),
    },
    timeCheck: timeFocus
      ? {
          verdict: 'supported' as const,
          eventAfter: { coverage: 'explained' as const, line: narration + '/1' },
          visibleAfter: { coverage: 'irrelevant' as const, line: null },
          observation: { field: narration, reading: '说明观察发生时所见的事实。' },
          later: { field: narration, reading: '结合过程说明之后还有什么可能。' },
          decidingEvidence: { field: narration, reading: '明确判断所需的证据及其范围。' },
        }
      : null,
    ...(reviews.length > 0 && { reviews }),
    checks: materials.criteria.map((_, i) => ({
      criterion: i + 1,
      task: teachingSteps[0]!.id,
      evidence: '说明这一步用哪项条件、示范或观察解释该学习目标。',
    })),
    edits: [],
  };
  const result = await generate({
    purpose: 'lesson.audit',
    prompt: timingClaim ? lessonTimingAuditPrompt : lessonAuditPrompt,
    schema: currentLessonAuditSchema.superRefine((audit, ctx) => {
      for (const message of readingIssues(audit.reading, draftFields)) {
        ctx.addIssue({ code: 'custom', path: ['reading'], message });
      }
      for (const message of deliveryReviewIssues(
        audit.delivery,
        draftFields,
        taskFields,
        audit.edits,
      )) {
        ctx.addIssue({ code: 'custom', path: ['delivery'], message });
      }
      const timing = audit.timeCheck;
      if (!timing && timeFocus) {
        ctx.addIssue({
          code: 'custom',
          path: ['timeCheck'],
          message: 'Review the temporal decision named by the lesson plan.',
        });
      }
      if (timing) {
        const paths = [timing.eventAfter, timing.visibleAfter];
        if (
          paths.every((p) => p.coverage === 'irrelevant') ||
          paths.some((p) =>
            p.coverage === 'explained'
              ? !p.line ||
                !Object.hasOwn(evidenceLines, p.line) ||
                (!!timeFocus && !p.line.includes('.narration/'))
              : p.line !== null,
          ) ||
          (timing.verdict === 'supported' && paths.some((p) => p.coverage === 'missing'))
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['timeCheck'],
            message:
              'Identify a displayed sentence for each explained path; mark absent relevant paths missing and revise them.',
          });
        }
        const refs = [timing.observation.field, timing.later.field, timing.decidingEvidence.field];
        if (
          refs.some(
            (ref) =>
              !draftFields.has(ref) || !/^step-\d+\.(body|narration|diagram|caption)$/.test(ref),
          ) ||
          (timeFocus && !timing.later.field.endsWith('.narration')) ||
          (timing.verdict === 'revise' &&
            !audit.edits.some((e) => refs.some((ref) => draftFields.get(ref)?.includes(e.quote))))
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['timeCheck'],
            message:
              'Identify actual teaching fields, use narration for the planned later outcome, and quote one of them in a required edit.',
          });
        }
      }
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
      const reviews = audit.reviews ?? [];
      if (
        reviews.length !== reviewKinds.length ||
        !reviewKinds.every((kind) => reviews.some((r) => r.kind === kind)) ||
        reviews.some(
          (r) =>
            !draftFields.has(r.field) ||
            (r.kind === 'progression' && r.field.startsWith('question-')) ||
            (r.conclusion === 'revise' &&
              !audit.edits.some((e) => draftFields.get(r.field)?.includes(e.quote))),
        )
      )
        ctx.addIssue({
          code: 'custom',
          message:
            'Review each requested kind once at a listed draft field. A revise verdict needs an edit quoting that field.',
        });
      if (!audit.edits.every((edit) => fields.some((field) => field.includes(edit.quote)))) {
        ctx.addIssue({ code: 'custom', message: 'Quote a contiguous passage of the draft.' });
      }
    }),
    example: sample,
    offlineOutput: () => ({ ...sample, reading }),
    messages: [
      {
        role: 'user',
        content: JSON.stringify({
          materials: {
            role: materials.role,
            skill: materials.skill,
            learnerGoal: materials.learnerGoal,
            learningGoal: materials.learningGoal,
            exercise: materials.exercise,
            criteria: materials.criteria,
            feedback: materials.feedback,
            passages: materials.passages,
            sequence: materials.sequence,
          },
          teachingSteps,
          draft,
          priorEdits,
          timeFocus,
          evidenceLines,
          openingIdentifiers: identifiers,
          interactiveReadings,
          reviewKinds,
          fieldNames: [...draftFields.keys()],
        }),
      },
    ],
    ctx,
    signal,
  });
  const edits = [...result.output.edits];
  for (const required of readingEdits(result.output.reading, draftFields)) {
    const index = edits.findIndex((edit) => edit.quote === required.quote);
    if (index < 0) edits.push(required);
    else
      edits[index] = {
        quote: required.quote,
        instruction: (required.instruction + ' ' + edits[index]!.instruction).slice(0, 320),
      };
  }
  return { ...result, output: { ...result.output, edits } };
}
