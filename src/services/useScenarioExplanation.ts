import { useCallback, useRef, useState } from 'react';

import {
  LatestRequestGuard,
  createRequestId,
  requestExplanation,
  type Explanation,
  type ExplanationRequestPayload,
  type RequestExplanationOptions,
} from './explanation';

export type ExplanationStatus = 'idle' | 'loading' | 'ready';

export interface ExplanationState {
  status: ExplanationStatus;
  explanation: Explanation | null;
  requestId: string | null;
}

/**
 * 页面里的解释请求状态机：
 * - 用户一改输入就调用 cancel()，在途请求立即失效
 * - 即使旧响应晚到，序号守卫也会丢弃它，绝不覆盖新情景
 */
export function useScenarioExplanation(defaults: Omit<RequestExplanationOptions, 'signal'> = {}) {
  const [state, setState] = useState<ExplanationState>({
    status: 'idle',
    explanation: null,
    requestId: null,
  });

  const guardRef = useRef(new LatestRequestGuard());
  const controllerRef = useRef<AbortController | null>(null);
  const defaultsRef = useRef(defaults);

  const cancel = useCallback(() => {
    guardRef.current.invalidate();
    controllerRef.current?.abort();
    controllerRef.current = null;
    setState({ status: 'idle', explanation: null, requestId: null });
  }, []);

  const request = useCallback(async (payload: Omit<ExplanationRequestPayload, 'requestId'>) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const token = guardRef.current.begin();
    const requestId = createRequestId();
    setState({ status: 'loading', explanation: null, requestId });

    try {
      const explanation = await requestExplanation(
        { ...payload, requestId },
        { ...defaultsRef.current, signal: controller.signal },
      );
      if (!guardRef.current.isLatest(token)) return null;
      setState({ status: 'ready', explanation, requestId });
      return explanation;
    } catch {
      if (!guardRef.current.isLatest(token)) return null;
      setState({ status: 'idle', explanation: null, requestId });
      return null;
    }
  }, []);

  return { ...state, request, cancel };
}
