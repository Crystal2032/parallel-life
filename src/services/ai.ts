/**
 * AI 解读服务占位实现（B 角色可整体替换）
 * 契约：POST /api/explain → { text: string; source: 'ai' | 'fallback' }
 */
import type { ExplainRequest, ExplainResponse } from '../shared/types';

export async function requestExplanation(
  input: ExplainRequest,
  signal?: AbortSignal,
): Promise<ExplainResponse> {
  const response = await fetch('/api/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  });

  if (!response.ok) {
    throw new Error(`AI 接口返回 ${response.status}`);
  }

  const data: unknown = await response.json();
  if (
    !data ||
    typeof data !== 'object' ||
    typeof (data as ExplainResponse).text !== 'string' ||
    !(data as ExplainResponse).text.trim()
  ) {
    throw new Error('AI 接口返回格式不符');
  }

  const payload = data as ExplainResponse;
  return {
    text: payload.text.trim(),
    source: payload.source === 'ai' ? 'ai' : 'fallback',
  };
}
