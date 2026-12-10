import { apiFetch } from './csrf-client';

export interface AiTaskResponse {
  ok: boolean;
  provider: 'gemini' | 'fallback';
  text: string;
  warning?: string;
}

export async function callAiEndpoint(
  task: string,
  input: string,
  options?: Record<string, string>,
  pdfBase64?: string,
): Promise<AiTaskResponse> {
  try {
    const res = await apiFetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task, input, options: options ?? {}, ...(pdfBase64 ? { pdfBase64 } : {}) }),
    });
    const data = await res.json();
    if (!res.ok) {
      return {
        ok: false,
        provider: 'fallback',
        text: data?.fallbackText || '',
        warning: data?.error || `Server responded with status ${res.status}`,
      };
    }
    return {
      ok: true,
      provider: data.provider === 'gemini' ? 'gemini' : 'fallback',
      text: String(data.text || ''),
      warning: data.warning,
    };
  } catch {
    return {
      ok: false,
      provider: 'fallback',
      text: '',
      warning: 'Network unavailable — offline fallback mode active.',
    };
  }
}
