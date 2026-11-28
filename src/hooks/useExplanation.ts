/**
 * AI 解读状态机（整合版）
 * 采用 B 的 explanation 服务：服务端重算金额、严格降级、请求序号守卫。
 * 界面先渲染本地计算，文本异步补充；失败只影响这一段，不阻塞主路径。
 */
import { useEffect, useRef, useState } from 'react';
import { getPersonaProfile } from '../shared/persona';
import type { ExplainRequest, Item } from '../shared/types';
import { LatestRequestGuard, createRequestId, requestExplanation } from '../services/explanation';
import type { Explanation, ExplanationRequestPayload } from '../services/explanation';

export interface ExplanationState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  explanation: Explanation | null;
}

const IDLE: ExplanationState = { status: 'idle', explanation: null };

/** 把主页面状态映射成 B 的解释请求：只传事实，金额由服务端重算 */
export function toExplanationPayload(input: ExplainRequest): ExplanationRequestPayload {
  const byId = new Map(input.items.map((item) => [item.id, item]));

  // 有组合时解释组合；否则解释主购买对象。组合现在允许包含主商品，去重避免重复计算。
  const scenarioItems: Item[] =
    input.alternativeIds.length > 0
      ? (input.alternativeIds.map((id) => byId.get(id)).filter(Boolean) as Item[])
      : input.primaryItemId
        ? ([byId.get(input.primaryItemId)].filter(Boolean) as Item[])
        : [];

  const persona = input.persona ? getPersonaProfile(input.persona)?.label ?? '' : '';
  const note = [persona && `偏好：${persona}`, input.goalLabel && `目标：${input.goalLabel}`]
    .filter(Boolean)
    .join('；')
    .slice(0, 200);

  return {
    requestId: '',
    budgetCents: input.budgetCents,
    reserveCents: input.reserveCents,
    keptItems: scenarioItems.map((item) => ({
      id: item.id,
      name: item.name,
      priceCents: item.priceCents,
    })),
    note: note || undefined,
  };
}

export function useExplanation(input: ExplainRequest | null): ExplanationState {
  const [state, setState] = useState<ExplanationState>(IDLE);
  const guardRef = useRef(new LatestRequestGuard());
  const key = input ? JSON.stringify(input) : '';

  useEffect(() => {
    if (!input) {
      guardRef.current.invalidate();
      setState(IDLE);
      return;
    }

    const controller = new AbortController();
    const token = guardRef.current.begin();
    setState({ status: 'loading', explanation: null });

    const timer = window.setTimeout(() => {
      const payload = { ...toExplanationPayload(input), requestId: createRequestId() };
      requestExplanation(payload, { signal: controller.signal })
        .then((explanation) => {
          if (guardRef.current.isLatest(token)) {
            setState({ status: 'ready', explanation });
          }
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          if (guardRef.current.isLatest(token)) {
            setState({ status: 'error', explanation: null });
          }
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
