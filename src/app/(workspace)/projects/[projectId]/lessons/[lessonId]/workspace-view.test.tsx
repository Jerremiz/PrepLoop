import { renderToReadableStream } from 'react-dom/server';
import type * as navigation from 'next/navigation';
import { expect, it, vi } from 'vitest';
import { StepQuestion } from '@/components/lessons/step-question';
import { CoursePractice } from '@/components/lessons/course-practice';
import { ClassroomChat } from '@/components/lessons/classroom-chat';
import { LessonContent } from './workspace-view';

vi.mock('@/components/lessons/step-question', { spy: true });
vi.mock('@/components/lessons/course-practice', { spy: true });
vi.mock('@/components/lessons/classroom-chat', { spy: true });
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof navigation>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('./actions', () => ({
  submitLessonAnswer: vi.fn(),
  completeAction: vi.fn(),
  practiceAction: vi.fn(),
}));

const question = {
  kind: 'short_answer' as const,
  prompt: '两位客户预约同一个时段。你会先向谁核实？',
  answer: '查已确认的预约。',
  explanation: '等候名单仍有可能变动。',
};
const step = {
  id: 'step-1',
  title: '核实预约',
  body: '先查看当天已确认的预约记录。',
  narration: '看这条已确认记录。',
  sourcePassageIds: [],
  check: question,
};
const course = {
  id: 'lesson',
  ownerId: 'owner',
  projectId: 'project',
  skillId: 'appointments',
  learningTaskId: null,
  source: { kind: 'skill' as const, skillId: 'appointments' },
  roleConfigVersion: '1',
  promptRef: 'sample',
  model: 'sample',
  idempotencyKey: 'sample',
  createdAt: new Date(0),
  retrieval: {
    method: 'bm25-v1' as const,
    roleId: 'backend',
    query: '',
    skillIds: [],
    limit: 0,
    hits: [],
  },
  content: {
    skillId: 'appointments',
    title: '预约判断',
    objectives: ['能选出要核实的记录。'],
    target: {
      exercise: '核对两个预约的先后顺序，说明如何分配时段。',
      criteria: ['给出可以核实的依据。'],
    },
    steps: [
      step,
      {
        id: 'step-2',
        title: '沟通结果',
        body: '与等候的客户另约时段。',
        narration: '现在来商量时间。',
        sourcePassageIds: [],
      },
    ],
    practice: [
      question,
      {
        ...question,
        prompt: '新时段开放了，如何安排等候名单？',
        answer: '按已公布的候补规则通知。',
      },
    ],
    sourcePassageIds: [],
  },
};

async function readPage({
  answered = false,
  explain = false,
  selected = 'step-1',
  legacy = false,
  practiceAnswer = '',
} = {}) {
  const content = legacy ? { ...course.content, target: undefined } : course.content;
  const tree = await LessonContent({
    projectId: course.projectId,
    lessonId: course.id,
    explain,
    selected,
    practiceAnswer,
    view: {
      kind: 'ready',
      course: { ...course, content },
      completed: false,
      chat: [],
      attempts: [],
      answers: answered ? { 'step-1': '我会查确认记录' } : {},
    },
  });
  const stream = await renderToReadableStream(tree);
  await stream.allReady;
  return new Response(stream).text();
}

it('shows the saved route exercise and the prediction before prose, audio or answers', async () => {
  const html = await readPage();
  expect(vi.mocked(StepQuestion).mock.lastCall?.[0].question).toEqual({
    kind: question.kind,
    prompt: question.prompt,
    solution: undefined,
  });
  expect(JSON.stringify(vi.mocked(ClassroomChat).mock.lastCall?.[0])).not.toContain(
    question.answer,
  );
  expect(html).toContain(course.content.target.exercise);
  expect(html).toMatch(/<details[^>]*><summary[^>]*>对照路线里的原练习/);
  expect(html).toContain(question.prompt);
  expect(html).toContain('给我一点提示');
  expect(html).toContain('直接看讲解');
  expect(html).not.toContain(course.content.target.criteria[0]);
  expect(html).not.toContain(question.answer);
  expect(html).not.toContain(step.body);
  expect(html).not.toContain(step.narration);
  expect(html).not.toContain('朗读本步');
});

it.each([{ answered: true }, { explain: true }])(
  'shows the explanation on return or deliberate reveal %o',
  async (mode) => {
    const html = await readPage(mode);
    expect(html).toContain(course.content.target.criteria[0]);
    expect(html).toContain(question.answer);
    expect(html).toContain(step.body);
    expect(html).toContain('朗读本步');
    expect(html).not.toContain('给我一点提示');
  },
);

it('reads a legacy lesson or a step without a question', async () => {
  const html = await readPage({ selected: 'step-2', legacy: true });
  expect(html).toContain(course.content.steps[1]!.body);
  expect(html).toContain('学习目标');
  expect(html).not.toContain('路线里的练习');
  expect(html).not.toContain('直接看讲解');
});

it('sends reference answers to the practice client only for the item deliberately revealed', async () => {
  const html = await readPage({ selected: 'practice', practiceAnswer: '2' });
  const props = vi
    .mocked(CoursePractice)
    .mock.calls.slice(-2)
    .map(([input]) => input.question);
  expect(props[0]).toEqual({ kind: question.kind, prompt: question.prompt, solution: undefined });
  expect(props[1]?.solution?.answer).toBe(course.content.practice[1]!.answer);
  expect(html).not.toContain(question.answer);
  expect(html).toContain(course.content.practice[1]!.answer);
});
