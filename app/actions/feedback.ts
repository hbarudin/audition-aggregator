'use server';

import { createIssue } from '@/lib/github';

export async function submitFeedback(
  _prevState: { success: boolean; error?: string } | null,
  formData: FormData
): Promise<{ success: boolean; error?: string }> {
  const message = (formData.get('message') as string).trim();
  if (!message) return { success: false, error: 'Message is required.' };

  const error = await createIssue(
    `Feedback: ${message.slice(0, 60)}${message.length > 60 ? '…' : ''}`,
    message,
    ['feedback'],
  );
  return error ? { success: false, error } : { success: true };
}
