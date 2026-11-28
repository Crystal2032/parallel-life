import { useEffect, useState } from 'react';
import type { ExplainRequest } from '../shared/types';
import { requestExplanation } from '../services/ai';

export interface ExplanationState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  text: string;
  source: 'ai' | 'fallback' | null;
}

const IDLE: ExplanationState = { status: 'idle', text: '', source: null };

/**
 * 基础计算先渲染，AI 文本异步补充。
 * 请求失败只影响这一块，不阻塞主路径。
 */
export function useExplanation(input: ExplainRequest | null): ExplanationState {
  const [state, setState] = useState<ExplanationState>(IDLE);
  const key = input ? JSON.stringify(input) : '';

  useEffect(() => {
    if (!input) {
      setState(IDLE);
      return;
    }

    const controller = new AbortController();
    setState({ status: 'loading', text: '', source: null });

    const timer = window.setTimeout(() => {
      requestExplanation(input, controller.signal)
        .then((result) => {
          setState({ status: 'ready', text: result.text, source: result.source });
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          setState({ status: 'error', text: '', source: null });
        });
    }, 450);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // input 以序列化结果作为依赖，避免对象引用每次变化导致重复请求
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state;
}
