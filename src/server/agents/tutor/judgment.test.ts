import { expect, it } from 'vitest';
import { createModelAdapter } from '../../ai/model';
import { FakeLLM } from '../../ai/fake';
import { planJudgment } from './judgment';
import type { LessonMaterials } from './index';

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
