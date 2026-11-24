import type { AuthoredDiagram, NarrationFocus } from './lesson';

/**
 * Splits narration into the sentences the stage speaks one at a time (O1-23). The server's
 * speech route and the browser use this same function, so `?sentence=n` always means the same text.
 */
export function splitSentences(text: string): string[] {
  const parts = text
    .split(/(?<=[。！？!?；;])|\n+/u)
    .map((part) => part.trim())
    .filter(Boolean);
  const sentences: string[] = [];
  for (const part of parts) {
    // A stray fragment (a closing quote and a character or so) belongs to the sentence before it.
    const words = part.replace(/[\p{P}\p{S}\s]/gu, '');
    if (sentences.length && [...words].length < 2) sentences[sentences.length - 1] += part;
    else sentences.push(part);
  }
  return sentences.length ? sentences : [text.trim()].filter(Boolean);
}

export type StageSentence = {
  text: string;
  /** Flow diagram node this sentence points at, after checking the node exists. */
  node?: string;
  /** Sequence diagram message (1-based) this sentence points at, after checking it exists. */
  message?: number;
};

/**
 * Pairs each sentence with the diagram item the lesson says it points at. A pointer that names
 * nothing on the diagram is dropped, never redirected: the sentence is then simply not highlighted.
 */
export function stageSentences(
  narration: string,
  focus: NarrationFocus,
  diagram: AuthoredDiagram | undefined,
): StageSentence[] {
  const nodes = diagram?.kind === 'flow' ? new Set(diagram.nodes.map((n) => n.id)) : null;
  const messages = diagram?.kind === 'sequence' ? diagram.messages.length : 0;
  return splitSentences(narration).map((text, i) => {
    const target = String(focus?.[i] ?? '').trim();
    if (!target) return { text };
    if (nodes?.has(target)) return { text, node: target };
    const number = /^\d{1,2}$/.test(target) ? Number(target) : NaN;
    if (messages && number >= 1 && number <= messages) return { text, message: number };
    return { text };
  });
}

export type DiagramView = {
  /** Nodes to show; undefined shows the whole diagram. */
  visibleNodes?: string[];
  focusNode?: string;
  /** How many messages to show from the top; undefined shows all. */
  visibleMessages?: number;
  /** 0-based index of the highlighted message. */
  focusMessage?: number;
};

/**
 * What the diagram shows while sentence `index` plays. Pointed-at nodes appear as the narration
 * reaches them and stay; nodes never pointed at are always visible. When nothing is playing the
 * whole diagram shows, so reading the diagram alone still works (ADR-0018).
 */
export function diagramView(
  sentences: readonly StageSentence[],
  index: number | null,
  diagram: AuthoredDiagram | undefined,
): DiagramView {
  if (index === null || !diagram) return {};
  const reached = sentences.slice(0, index + 1);
  const current = sentences[index];
  if (diagram.kind === 'flow') {
    const pointed = new Set(sentences.flatMap((s) => (s.node ? [s.node] : [])));
    if (!pointed.size) return {};
    const shown = new Set(reached.flatMap((s) => (s.node ? [s.node] : [])));
    return {
      visibleNodes: diagram.nodes
        .map((n) => n.id)
        .filter((id) => !pointed.has(id) || shown.has(id)),
      ...(current?.node && { focusNode: current.node }),
    };
  }
  if (diagram.kind === 'sequence') {
    const numbers = sentences.flatMap((s) => (s.message ? [s.message] : []));
    if (!numbers.length) return {};
    const furthest = Math.max(0, ...reached.flatMap((s) => (s.message ? [s.message] : [])));
    // Before the first pointer, show the messages that lead up to it.
    const visible = Math.max(furthest, Math.min(...numbers) - 1);
    return {
      visibleMessages: Math.max(1, visible),
      ...(current?.message && { focusMessage: current.message - 1 }),
    };
  }
  return {};
}
