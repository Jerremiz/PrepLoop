'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { lessonPath, lessonStepTarget, type LessonStepTarget } from '@/lib/lesson';
import { publicError } from '@/server/errors';
import { narrationSettingsSchema, type NarrationResult } from '@/lib/narration';
import { interviewSettingsFormSchema, type SettingsResult } from '@/lib/interviews';
import { requireOwner } from '@/server/next/auth';
import {
  saveInterviewSettings,
  saveLessonPracticePreference,
  saveNarrationSettings,
} from '@/server/services/account';

export async function updateInterviewSettings(
  _previous: SettingsResult,
  form: FormData,
): Promise<SettingsResult> {
  const ctx = await requireOwner();
  const input = interviewSettingsFormSchema.safeParse({
    mainQuestionCount: form.get('mainQuestionCount'),
    maxFollowUps: form.get('maxFollowUps'),
  });
  if (!input.success) return { error: '请选择有效的主问题数和追问次数。' };
  await saveInterviewSettings(ctx, input.data);
  revalidatePath('/account');
  return { saved: input.data };
}

export async function updateNarrationSettings(
  _previous: NarrationResult,
  form: FormData,
): Promise<NarrationResult> {
  const ctx = await requireOwner();
  const autoplay = form.get('autoRead');
  const input = narrationSettingsSchema.safeParse({
    voice: form.get('voice'),
    speed: form.get('speed'),
    autoRead: autoplay === null ? false : autoplay === 'on' ? true : autoplay,
  });
  if (!input.success) return { error: '请选择有效的朗读设置。' };
  await saveNarrationSettings(ctx, input.data);
  revalidatePath('/account');
  revalidatePath('/projects/[projectId]/interviews/[interviewId]', 'page');
  return { saved: input.data };
}

export async function updateLessonPracticePreference(
  backTo: LessonStepTarget | null,
  _previous: { error?: string },
  form: FormData,
): Promise<{ error?: string }> {
  const ctx = await requireOwner();
  const target = lessonStepTarget.nullable().safeParse(backTo);
  const value = z.enum(['on', 'off']).safeParse(form.get('practice'));
  if (!value.success || !target.success) return { error: '未能识别课堂练习设置。' };
  try {
    await saveLessonPracticePreference(ctx, value.data === 'on');
  } catch (error) {
    return { error: publicError(error).message };
  }
  revalidatePath('/account');
  revalidatePath('/projects/[projectId]/lessons/[lessonId]', 'page');
  if (target.data) {
    const { projectId, lessonId, stepId } = target.data;
    redirect(lessonPath(projectId, lessonId) + '?step=' + encodeURIComponent(stepId));
  }
  return {};
}
