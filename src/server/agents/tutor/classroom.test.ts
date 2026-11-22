import { expect, it, vi } from 'vitest';
import { FakeLLM } from '../../ai/fake';
import { createModelAdapter } from '../../ai/model';
import { practiceFeedback, tutorReply } from './classroom';
import type { streamChat } from '../../ai';
import { retrievalDefaults } from '../../retrieval/retrieval-snapshot';

const question = {
  kind: 'short_answer' as const,
  prompt: '用已经收回的两份问卷说明，还需向哪一组求证？',
  answer: '先问未填写问卷的那组人。',
  explanation: '只看已经答卷的人会遗漏另一组的经历。',
};
const course = { content: { title: '访谈招募', steps: [] } };
const ctx = { evalRunId: 'scratch', recordCall: vi.fn() };

it('checks written work privately, gives the hint writer only public input, and rejects a copied solution', async () => {
  const scripted = new FakeLLM({
    'tutor.practice': [
      {
        content: JSON.stringify({
          disposition: 'retry',
          feedback: '参考方案是先问未填写问卷的那组人。',
          focus: '两份问卷',
        }),
      },
      {
        content: JSON.stringify({
          hint: '先问未填写问卷的那组人。',
          cue: '两份问卷',
          openQuestion: '先问未填写问卷的那组人。',
        }),
      },
    ],
  });
  const calls = vi.spyOn(scripted, 'complete');
  const adapter = createModelAdapter(scripted, 'fake');
  const result = await practiceFeedback(
    ctx,
    course,
    question,
    '我先增加投放。',
    undefined,
    adapter.generateStructured,
  );
  expect(result.retrySuggested).toBe(true);
  expect(result.feedback).toContain('两份问卷');
  expect(result.feedback).not.toContain(question.answer);
  const hintMessages = calls.mock.calls[1]![0].messages;
  expect(JSON.stringify(hintMessages)).not.toContain('未填写问卷');
});

it('accepts a different supported judgment without requesting a needless retry', async () => {
  const scripted = new FakeLLM({
    'tutor.practice': [
      {
        content: JSON.stringify({
          disposition: 'ready',
          feedback: '你抓住了还没有被访到的人。',
          focus: '',
        }),
      },
    ],
  });
  const calls = vi.spyOn(scripted, 'complete');
  const result = await practiceFeedback(
    ctx,
    course,
    question,
    '联系还没有反馈的参与者。',
    undefined,
    createModelAdapter(scripted, 'fake').generateStructured,
  );
  expect(result).toMatchObject({
    retrySuggested: false,
    isCorrect: null,
    feedback: '你抓住了还没有被访到的人。',
  });
  expect(calls).toHaveBeenCalledTimes(1);
});

it('replaces a punctuation-only nudge with a question about the stated situation', async () => {
  const item = { ...question, prompt: '客人说材料还在审核，写一句下一次沟通的追问。' };
  const scripted = new FakeLLM({
    'tutor.practice': [
      {
        content: JSON.stringify({
          disposition: 'retry',
          feedback: '没有确认材料的状态。',
          focus: '材料还在审核',
        }),
      },
      {
        content: JSON.stringify({
          cue: '材料还在审核',
          hint: '你写的是问句吗，怎么没有问号？',
          openQuestion: '题里说材料还在审核，你想先核实哪条实际进展？',
        }),
      },
    ],
  });
  const result = await practiceFeedback(
    ctx,
    course,
    item,
    '我先发折扣。',
    undefined,
    createModelAdapter(scripted, 'fake').generateStructured,
  );
  expect(result.retrySuggested).toBe(true);
  expect(result.feedback).toContain('材料还在审核');
  expect(result.feedback).not.toContain('问号');
});

it('supplies chart labels and stated input cells without forwarding worked values or the caption', async () => {
  const item = { ...question, prompt: '用给出的记录解释这两批货有什么区别。' };
  const visualCourse = {
    content: {
      ...course.content,
      target: { exercise: '四月 到货 20 个。五月到货量还需要核对。', criteria: ['比较到货'] },
      steps: [
        {
          id: 'step-1',
          title: '读记录',
          body: '课堂已经算出的结果',
          narration: '讲解',
          sourcePassageIds: [],
          diagram: {
            kind: 'chart' as const,
            chartType: 'bar' as const,
            xLabel: '月份',
            yLabel: '到货',
            unit: '个',
            categories: ['四月', '五月'],
            series: [{ name: '到货', values: [20, 85] }],
            caption: '没有对学员公开的解读',
          },
        },
      ],
    },
  };
  const scripted = new FakeLLM({
    'tutor.practice': [
      { content: JSON.stringify({ disposition: 'retry', feedback: '缺依据。', focus: '' }) },
      {
        content: JSON.stringify({
          cue: '给出的记录',
          hint: '先看四月的到货，你要和哪条记录比较？',
          openQuestion: '你会如何使用四月的到货记录？',
        }),
      },
    ],
  });
  const calls = vi.spyOn(scripted, 'complete');
  await practiceFeedback(
    ctx,
    visualCourse,
    item,
    '我先联系采购。',
    undefined,
    createModelAdapter(scripted, 'fake').generateStructured,
  );
  const input = JSON.parse(calls.mock.calls[1]![0].messages[0]!.content) as {
    visibleChart: unknown;
  };
  expect(input.visibleChart).toEqual([
    { labels: ['到货'], values: [{ series: '到货', category: '四月', value: 20 }] },
  ]);
  expect(JSON.stringify(input)).not.toMatch(/85|没有对学员公开|课堂已经算出/);
});

it('keeps an open prompt when evidence can occur in multiple places', async () => {
  const scripted = new FakeLLM({
    'tutor.practice': [
      {
        content: JSON.stringify({
          disposition: 'retry',
          feedback: '缺少记录。',
          focus: '两份问卷',
        }),
      },
      {
        content: JSON.stringify({
          cue: '两份问卷',
          hint: '第一份还是第二份？',
          openQuestion: '两份问卷中，哪些记录能支持你刚才的判断？',
        }),
      },
    ],
  });
  const result = await practiceFeedback(
    ctx,
    course,
    question,
    '我先投放。',
    undefined,
    createModelAdapter(scripted, 'fake').generateStructured,
  );
  expect(result.feedback).toBe('两份问卷中，哪些记录能支持你刚才的判断？');
});

it('grounds classroom explanations in the visible figure and distinguishes expected effects from observed outcomes', () => {
  const stream = vi.fn(
    (_request: Parameters<typeof streamChat>[0]) => new ReadableStream<string>(),
  );
  const step = {
    id: 'step-1',
    title: '重点在哪里',
    body: '这里谈预期。',
    narration: '请看状态。',
    sourcePassageIds: [],
    diagram: { kind: 'mermaid' as const, code: 'flowchart TD\nA["状态"]', caption: '页面示意' },
    check: question,
  };
  const visibleCourse = {
    content: {
      title: '教学',
      target: { exercise: '读屏后确定下一步', criteria: ['说明理由'] },
      objectives: ['读图'],
      skillId: 'open.read',
      sourcePassageIds: [],
      practice: [],
      steps: [step],
    },
    retrieval: { ...retrievalDefaults, roleId: 'open', query: '', skillIds: [], hits: [] },
  };
  const message = {
    turnId: '05d0ff90-ae05-4058-a7ec-22d039c73e30',
    stepId: 'step-1',
    question: '先看图。图上看见什么？之后仍可能改变吗？两句话即可。',
  };
  tutorReply(ctx, visibleCourse, [], message, undefined, stream);
  expect(stream.mock.calls[0]![0].prompt.template).toContain('没有观察或测量相应结果');
  expect(stream.mock.calls[0]![0].messages[0]!.content).toContain('页面示意');
  expect(stream.mock.calls[0]![0].messages[0]!.content).toContain(step.narration);
  expect(stream.mock.calls[0]![0].messages[0]!.content).toContain('读屏后确定下一步');
  expect(JSON.parse(stream.mock.calls[0]![0].messages.at(-1)!.content)).toMatchObject({
    questions: ['图上看见什么？', '之后仍可能改变吗？'],
    question: message.question,
  });
  tutorReply(ctx, visibleCourse, [], { ...message, intent: 'hint' }, undefined, stream);
  const hintInput = stream.mock.calls[1]![0].messages[0]!.content;
  expect(hintInput).toContain(question.prompt);
  expect(hintInput).not.toContain(question.answer);
  expect(hintInput).not.toContain('页面示意');
  expect(hintInput).not.toContain(step.narration);
  expect(hintInput).not.toContain('读屏后确定下一步');
});
