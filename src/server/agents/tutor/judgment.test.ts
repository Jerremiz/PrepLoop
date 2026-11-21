import { expect, it } from 'vitest';
import { createModelAdapter } from '../../ai/model';
import { FakeLLM } from '../../ai/fake';
import { planJudgment } from './judgment';
import { auditLesson, type LessonMaterials } from './index';

const materials: LessonMaterials = {
  role: '示范岗位',
  skill: '判断未知',
  criteria: ['识别还需核实的事实'],
  learnerGoal: '今天我只想听讲解。',
  exercise: '请列出待确认项。',
  requirements: [],
  passages: [],
  feedback: null,
};
const observation = {
  studyMode: 'observe',
  learnerQuote: '只想听讲解',
  judgment: '哪些证据仍然缺少？',
  demonstration: '逐项说明哪些信息已有出处。',
  reason: '学员希望看示范。',
  variation: null,
};
const ctx = { evalRunId: 'unit', recordCall: () => {} };
it('checks a stated preference against the learner’s own words and disallows a variation in observation mode', async () => {
  for (const proposal of [
    { ...observation, learnerQuote: '请列出待确认项。' },
    {
      ...observation,
      variation: { changedEvidence: '证据来源有冲突。', differentDecision: '需要核实原件。' },
    },
  ]) {
    const fake = new FakeLLM({
      'lesson.plan': [proposal, proposal].map((item) => ({ content: JSON.stringify(item) })),
    });
    await expect(
      planJudgment(materials, ctx, undefined, createModelAdapter(fake, 'fake').generateStructured),
    ).rejects.toMatchObject({ code: 'invalid_schema' });
  }
  const fake = new FakeLLM({ 'lesson.plan': [{ content: JSON.stringify(observation) }] });
  expect(
    (
      await planJudgment(
        materials,
        ctx,
        undefined,
        createModelAdapter(fake, 'fake').generateStructured,
      )
    ).output,
  ).toEqual(observation);
});

it('requires separate statistical and progression findings anchored to the actual draft', async () => {
  const current = {
    title: '分别阅读两组统计数',
    objectives: ['判断还要查哪条记录'],
    practice: [
      {
        kind: 'short_answer' as const,
        prompt: '查哪一项？',
        answer: '查原件。',
        explanation: '需要依据。',
      },
    ],
    steps: ['两组 P95 之差等于每次等待。', '需要查同一笔记录。'].map((narration) => ({
      title: '对照',
      body: '先看分位数。',
      narration,
      sourceNumbers: [],
    })),
  };
  const scoped = {
    ...materials,
    sequence: {
      previous: {
        title: '读单据',
        exercise: '定位出处',
        lesson: { id: 'previous', teaching: [], questions: [] },
      },
    },
  };
  const base = {
    checks: [{ criterion: 1, task: 'step-1', evidence: '有明确数字。' }],
    edits: [{ quote: current.steps[0]!.narration, instruction: '分别说明两组观测。' }],
  };
  const statistics = {
    kind: 'statistics',
    field: 'step-1.narration',
    conclusion: 'revise',
    reason: '缺少配对记录。',
  };
  const population = {
    kind: 'population',
    field: 'step-2.narration',
    conclusion: 'supported',
    reason: '需要配对记录。',
  };
  const progression = {
    kind: 'progression',
    field: 'step-2.narration',
    conclusion: 'supported',
    reason: '本节引入配对。',
  };
  const run = (result: object) =>
    auditLesson(
      scoped,
      current,
      ctx,
      undefined,
      createModelAdapter(
        new FakeLLM({
          'lesson.audit': [result, result].map((value) => ({ content: JSON.stringify(value) })),
        }),
        'fake',
      ).generateStructured,
    );
  for (const invalid of [
    { ...base, reviews: [statistics] },
    { ...base, reviews: [statistics, population, statistics] },
    { ...base, reviews: [statistics, population, { ...progression, field: 'step-8.body' }] },
    { ...base, reviews: [statistics, population, { ...progression, field: 'question-1.prompt' }] },
    { ...base, reviews: [statistics, population, progression], edits: [] },
    { ...base, reviews: [{ ...statistics, field: 'step-2.narration' }, population, progression] },
  ])
    await expect(run(invalid)).rejects.toMatchObject({ code: 'invalid_schema' });
  expect(
    (await run({ ...base, reviews: [statistics, population, progression] })).output.edits,
  ).toEqual(base.edits);
});
