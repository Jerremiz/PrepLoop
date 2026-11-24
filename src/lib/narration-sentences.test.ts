import { describe, expect, it } from 'vitest';
import type { AuthoredDiagram } from './lesson';
import { diagramView, splitSentences, stageSentences } from './narration-sentences';

const flow: AuthoredDiagram = {
  kind: 'flow',
  direction: 'right',
  nodes: [
    { id: 'miss', label: '读请求未命中' },
    { id: 'db', label: '读到 18 元' },
    { id: 'fill', label: '回填缓存' },
  ],
  edges: [
    { from: 'miss', to: 'db' },
    { from: 'db', to: 'fill' },
  ],
  caption: '旧值被写回。',
};
const sequence: AuthoredDiagram = {
  kind: 'sequence',
  participants: [
    { id: 'r', label: '读请求' },
    { id: 'c', label: '缓存' },
  ],
  messages: [
    { from: 'r', to: 'c', text: '查价格' },
    { from: 'c', to: 'r', text: '未命中', reply: true },
    { from: 'r', to: 'c', text: '回填 18 元' },
  ],
  caption: '读请求先查缓存。',
};

describe('splitSentences', () => {
  it('splits on sentence ends and line breaks and keeps short fragments with their sentence', () => {
    expect(splitSentences('先看读请求。它读到了 18 元！为什么？\n后来回填。')).toEqual([
      '先看读请求。',
      '它读到了 18 元！',
      '为什么？',
      '后来回填。',
    ]);
    expect(splitSentences('看这里。”好')).toEqual(['看这里。”好']);
    expect(splitSentences('没有句号的一句话')).toEqual(['没有句号的一句话']);
  });
});

describe('stageSentences', () => {
  it('keeps pointers that name real nodes or messages and drops the rest', () => {
    expect(
      stageSentences('先看未命中。再看数据库。最后回填。', ['miss', 'nowhere', null], flow),
    ).toEqual([
      { text: '先看未命中。', node: 'miss' },
      { text: '再看数据库。' },
      { text: '最后回填。' },
    ]);
    expect(stageSentences('先查。再回填。', ['1', '9'], sequence)).toEqual([
      { text: '先查。', message: 1 },
      { text: '再回填。' },
    ]);
    // Numbers the model writes for sequence messages count the same as their text form.
    expect(stageSentences('先查。再回填。', [3, 'db'], sequence)).toEqual([
      { text: '先查。', message: 3 },
      { text: '再回填。' },
    ]);
    expect(stageSentences('只有图。', ['db'], undefined)).toEqual([{ text: '只有图。' }]);
    expect(stageSentences('一句。两句。', undefined, flow)).toEqual([
      { text: '一句。' },
      { text: '两句。' },
    ]);
  });
});

describe('diagramView', () => {
  const sentences = stageSentences(
    '先看未命中。再看数据库。最后回填。',
    ['miss', 'db', 'fill'],
    flow,
  );

  it('reveals pointed nodes as the narration reaches them and shows everything when idle', () => {
    expect(diagramView(sentences, null, flow)).toEqual({});
    expect(diagramView(sentences, 0, flow)).toEqual({ visibleNodes: ['miss'], focusNode: 'miss' });
    expect(diagramView(sentences, 1, flow)).toEqual({
      visibleNodes: ['miss', 'db'],
      focusNode: 'db',
    });
    // Jumping straight to a later sentence gives the same picture as playing up to it.
    expect(diagramView(sentences, 2, flow).visibleNodes).toEqual(['miss', 'db', 'fill']);
    // Replaying the step from its first sentence starts from the opening picture again.
    expect(diagramView(sentences, 0, flow).visibleNodes).toEqual(['miss']);
  });

  it('always shows nodes that no sentence points at', () => {
    const partial = stageSentences('看数据库。', ['db'], flow);
    expect(diagramView(partial, 0, flow).visibleNodes).toEqual(['miss', 'db', 'fill']);
  });

  it('shows messages up to the furthest one reached', () => {
    const lines = stageSentences('先看第二条。再看第三条。', ['2', '3'], sequence);
    expect(diagramView(lines, 0, sequence)).toEqual({ visibleMessages: 2, focusMessage: 1 });
    expect(diagramView(lines, 1, sequence)).toEqual({ visibleMessages: 3, focusMessage: 2 });
    expect(diagramView(stageSentences('无指向。', [null], sequence), 0, sequence)).toEqual({});
  });
});
