import Image from 'next/image';
import { LessonChart } from '@/components/lessons/lesson-chart';
import { LessonDiagramFigure } from '@/components/lessons/lesson-diagram-figure';
import { LessonLayoutComparison } from '@/components/lessons/lesson-layout-comparison';
import type { LessonDiagram } from '@/lib/lesson';
import { lessonDiagramRenderer } from '@/server/domain/lesson-diagram';

export async function LessonVisual({ diagram }: { diagram: LessonDiagram }) {
  if (diagram.kind === 'mermaid') {
    const svg = (await lessonDiagramRenderer())(diagram.code);
    const dimensions = svg?.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    if (!svg || !dimensions) return null;
    const width = Math.ceil(Number(dimensions[1]));
    return (
      <LessonDiagramFigure width={width} caption={diagram.caption}>
        <Image
          unoptimized
          className="block h-auto w-full"
          src={'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')}
          width={width}
          height={Math.ceil(Number(dimensions[2]))}
          alt={diagram.caption}
        />
      </LessonDiagramFigure>
    );
  }
  return (
    <LessonDiagramFigure width={800} caption={diagram.caption}>
      {diagram.kind === 'chart' ? (
        <LessonChart diagram={diagram} />
      ) : (
        <LessonLayoutComparison diagram={diagram} />
      )}
    </LessonDiagramFigure>
  );
}
