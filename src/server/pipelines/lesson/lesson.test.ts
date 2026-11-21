import { expect, it, vi } from 'vitest';
import { createModelAdapter } from '../../ai/model';
import { FakeLLM } from '../../ai/fake';
import { loadRoleConfig } from '../../content/load-role-config';
import { loadKnowledgeCards } from '../../content/load-knowledge-cards';
import { lessonDiagramRenderer } from '../../domain/lesson-diagram';
import { tutorSchema } from '../../agents/tutor/schema';
import { practiceSchema } from '../../../lib/lesson';
import { prepareLesson, runLesson } from './index';

it.each([
  ['backend', 'backend.cache.invalidation'],
  ['ai_app', 'ai_app.rag.retrieval'],
] as const)(
  'generates a scoped %s lesson and maps citations back to the original snapshot',
  async (roleId, skillId) => {
    const role = await loadRoleConfig(roleId);
    const input = prepareLesson(role, await loadKnowledgeCards(role), skillId, null)!;
    expect(input.materials.feedback).toBeNull();
    expect(input.retrieval.hits.length).toBeGreaterThan(0);
    if (roleId === 'ai_app') expect(input.materials.requirements.join('')).toContain('召回段落');
    const fake = new FakeLLM();
    const recordCall = vi.fn();
    const { content, call } = await runLesson(
      input,
      { evalRunId: 'unit', recordCall },
      undefined,
      createModelAdapter(fake, 'fake').generateStructured,
    );
    expect(content.skillId).toBe(skillId);
    expect(content.sourcePassageIds).toEqual([input.retrieval.hits[0]!.passageId]);
    expect(content.steps[0]!.sourcePassageIds).toEqual(content.sourcePassageIds);
    expect(call.promptRef).toMatch(/^tutor\.lesson@/);
    expect(recordCall.mock.calls.map(([row]) => row.purpose)).toEqual([
      'lesson.generate',
      'lesson.audit',
    ]);
    const render = await lessonDiagramRenderer();
    const svg = render(content.steps[0]!.diagram!.code);
    expect(svg).toContain('<svg');
    expect(svg).not.toContain('@import');
    const schema = tutorSchema(1, render);
    const draft = {
      title: content.title,
      objectives: content.objectives,
      practice: content.practice,
      steps: content.steps.map((s) => ({
        title: s.title,
        body: s.body,
        narration: s.narration,
        diagram: s.diagram,
        check: s.check,
        sourceNumbers: s.sourcePassageIds.length ? [2] : [],
      })),
    };
    expect(schema.safeParse(draft).success).toBe(false);
    draft.steps[0]!.sourceNumbers = [1];
    expect(schema.safeParse(draft).success).toBe(true);
  },
);

it('checks Mermaid syntax, message endpoints and bounded diagrams before rendering', async () => {
  const render = await lessonDiagramRenderer();
  const seq =
    'sequenceDiagram\nparticipant R as 读者\nparticipant C as 缓存\nR->>C: 查询价格\nC-->>R: 返回旧值';
  expect(render(seq)).toContain('返回旧值');
  for (const code of [
    seq.replace('R->>C', 'X->>C'),
    seq + '\nunsupported syntax',
    'flowchart TD\nA --> B',
    'flowchart TD\nA["断开的节点"]',
  ])
    expect(render(code)).toBeNull();
});

it('rejects a single-choice answer outside the options and duplicate options', () => {
  const question = {
    kind: 'single_choice',
    prompt: '先检查哪个阶段？',
    options: ['候选', '上下文'],
    answer: '候选',
    explanation: '先看候选是否保留了证据。',
  };
  expect(practiceSchema.safeParse(question).success).toBe(true);
  expect(practiceSchema.safeParse({ ...question, answer: 'A' }).success).toBe(false);
  expect(practiceSchema.safeParse({ ...question, options: ['候选', '候选'] }).success).toBe(false);
});

it('keeps the route exercise and criteria ahead of optional bank material', async () => {
  const role = await loadRoleConfig('backend');
  const cards = await loadKnowledgeCards(role);
  const skillId = 'backend.practice1.topic1';
  role.skills.push({
    areaId: 'practice1',
    title: '规划主题',
    topics: [{ skillId, title: '自定练习' }],
  });
  const route = {
    catalogSkill: null,
    title: '估算缓存空间',
    exercise: '用记录数和对象大小算出需要的空间。',
    criteria: ['给出算式并交代额外开销'],
    learningGoal: '选择能验证的容量方案。',
  };
  const input = prepareLesson(role, cards, skillId, null, route)!;
  expect(input.materials).toMatchObject({
    skill: route.title,
    exercise: route.exercise,
    criteria: route.criteria,
    questionReferences: [],
    requirements: [],
  });
  expect(input.retrieval.query).toContain(route.exercise);
  expect(input.retrieval.skillIds).toEqual([]);
  const first = await runLesson(
    input,
    { evalRunId: 'unit', recordCall: vi.fn() },
    undefined,
    createModelAdapter(new FakeLLM(), 'fake').generateStructured,
  );
  expect(first.content.target).toEqual({ exercise: route.exercise, criteria: route.criteria });
  const uncited = {
    ...first.initial.output,
    steps: first.initial.output.steps.map((s) => ({ ...s, sourceNumbers: [] })),
  };
  const schema = tutorSchema(cards.length, await lessonDiagramRenderer(), true);
  const choiceOnly = {
    kind: 'single_choice',
    prompt: '哪个是正确结果？',
    options: ['甲', '乙'],
    answer: '甲',
    explanation: '甲符合题设。',
  };
  expect(
    schema.safeParse({
      ...uncited,
      steps: uncited.steps.map((s, i) => (i ? s : { ...s, check: choiceOnly })),
    }).success,
  ).toBe(false);
  expect(schema.safeParse(uncited).success).toBe(true);
  expect(
    schema.safeParse({
      ...uncited,
      steps: uncited.steps.map((s, i) => (i ? s : { ...s, check: undefined })),
    }).success,
  ).toBe(false);
});

it('keeps bank activities for equivalent tasks and drops them for original tasks in another role', async () => {
  const role = await loadRoleConfig('ai_app');
  const cards = await loadKnowledgeCards(role);
  const skillId = 'ai_app.rag.retrieval';
  const route = {
    title: '诊断检索结果',
    exercise: '对比两次召回记录后指出证据数目。',
    criteria: ['统计候选召回段落并说明差异。'],
    learningGoal: '准备 AI 应用面试',
  };
  const matched = prepareLesson(role, cards, skillId, null, { ...route, catalogSkill: skillId })!;
  const original = prepareLesson(role, cards, skillId, null, { ...route, catalogSkill: null })!;
  expect(matched.materials.requirements.length).toBeGreaterThan(0);
  expect(original.materials.requirements).toEqual([]);
  expect(original.materials.passages).toEqual(matched.materials.passages);
  expect(prepareLesson(role, cards, skillId, null)!.materials.requirements.length).toBeGreaterThan(
    0,
  );
});

it('revises only anchored audit issues and can resume the same draft', async () => {
  const role = await loadRoleConfig('backend');
  const input = prepareLesson(role, [], 'backend.cache.invalidation', null)!;
  const ctx = { evalRunId: 'unit', recordCall: vi.fn() };
  const full = await runLesson(
    input,
    ctx,
    undefined,
    createModelAdapter(new FakeLLM(), 'fake').generateStructured,
  );
  const edits = [{ quote: full.initial.output.title, instruction: '把开场写成熟悉的工作语言。' }];
  const corrected = { ...full.initial.output, title: '下一次轮到你怎么处理' };
  const recording = vi.fn();
  const result = await runLesson(
    input,
    { ...ctx, recordCall: recording },
    undefined,
    createModelAdapter(
      new FakeLLM({
        'lesson.audit': [
          { content: JSON.stringify({ checks: full.audit.output.checks, edits }) },
          { content: JSON.stringify(full.audit.output) },
        ],
        'lesson.revise': [{ content: JSON.stringify(corrected) }],
      }),
      'fake',
    ).generateStructured,
    { initial: full.initial },
  );
  expect(result.content.title).toBe(corrected.title);
  expect(result.finalAudit.output.edits).toEqual([]);
  expect(result.revisions[0]?.audit?.call.invocationId).toEqual(
    result.finalAudit.call.invocationId,
  );
  expect(recording.mock.calls.map(([r]) => r.purpose)).toEqual([
    'lesson.audit',
    'lesson.revise',
    'lesson.audit',
  ]);
  const invalid = {
    checks: full.audit.output.checks,
    edits: [{ quote: '初稿里没有的引文', instruction: '重写。' }],
  };
  await expect(
    runLesson(
      input,
      ctx,
      undefined,
      createModelAdapter(
        new FakeLLM({
          'lesson.audit': [
            { content: JSON.stringify(invalid) },
            { content: JSON.stringify(invalid) },
          ],
        }),
        'fake',
      ).generateStructured,
      { initial: full.initial },
    ),
  ).rejects.toMatchObject({ code: 'invalid_schema' });
});
