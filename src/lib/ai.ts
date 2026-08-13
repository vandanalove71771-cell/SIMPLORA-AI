import { supabase } from './supabase';

const tutorUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/simplora-tutor`;
const createUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/simplora-create`;
async function callEdgeFunction(url: string, body: Record<string, unknown>): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string; needsSetup?: boolean }> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { ok: false, error: 'Please sign in to use this feature.' };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(body),
    });
    const json = await response.json();
    if (!response.ok) return { ok: false, error: json.error || 'Request failed.', needsSetup: json.needsSetup };
    return { ok: true, data: json };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
  }
}

export async function askTutor(question: string, level: string, language: string, context?: string) {
  return callEdgeFunction(tutorUrl, { question, level, language, context });
}

export async function generateContent(kind: 'notes' | 'pdf' | 'image' | 'plan' | 'exam', params: Record<string, unknown>) {
  return callEdgeFunction(createUrl, { kind, ...params });
}

export function isSetupError(result: { ok: boolean; needsSetup?: boolean }): boolean {
  return !result.ok && !!result.needsSetup;
}
