/**
 * 预算大逃杀 3.0 · 游戏化消费竞技场
 *
 * - 组合枚举、金额与回合裁决全部来自 core/strategy.ts，确定性可复现。
 * - AI 只担任裁判，解释商品之间的竞争关系；失败时明确标注基础模式。
 * - 最终组合通过 onCommit 回写主页面（空组合 = 暂不购买）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildSelection, toggleKeep } from '../../core';
import {
  ARENA_ROUNDS,
  buildStrategyPlans,
  evaluateRound,
  type ArenaItem,
  type StrategyPlan,
} from '../../core/strategy';
import { formatShare, formatYuan } from '../../shared/money';
import { personaLabel } from '../../shared/persona';
import type { BattleToolProps } from '../../shared/types';
import { LatestRequestGuard } from '../../services/explanation';
import { loadInsights } from '../../services/insights';
import {
  requestArenaAnalysis,
  type ArenaAnalysisResult,
  type ArenaRoundNote,
} from '../../services/valueEngine';
import { useApp } from '../../state/store';
import './arena.css';

const FINAL_INDEX = ARENA_ROUNDS.length;

function ImportanceDots({ value }: { value: number }) {
  return (
    <span className="arena__dots" aria-label={`需求匹配度 ${value}/5`}>
      {[1, 2, 3, 4, 5].map((dot) => (
        <i key={dot} className={dot <= value ? 'is-on' : ''} />
      ))}
      <em>{value}/5</em>
    </span>
  );
}

function planNoteOf(result: ArenaAnalysisResult | null, plan: StrategyPlan) {
  return result?.plans.find((note) => note.goal === plan.goal) ?? null;
}

export function BattleTool({
  items,
  availableCents,
  currentAlternativeIds,
  primaryItemId,
  onCommit,
  onClose,
}: BattleToolProps) {
  const { state } = useApp();
  const [insights] = useState(() => loadInsights());

  const initial = useMemo(
    () => currentAlternativeIds.filter((id) => items.some((item) => item.id === id)),
    [currentAlternativeIds, items],
  );
  const [selected, setSelected] = useState<string[]>(initial);
  const [roundIndex, setRoundIndex] = useState(0);
  const [adoptedGoal, setAdoptedGoal] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<ArenaAnalysisResult | null>(null);
  const [aiPending, setAiPending] = useState(false);
  const guardRef = useRef(new LatestRequestGuard());
  const abortRef = useRef<AbortController | null>(null);

  const arenaItems = useMemo<ArenaItem[]>(
    () =>
      items.map((item) => {
        const insight = insights.items[item.id];
        return {
          id: item.id,
          name: item.name,
          priceCents: item.priceCents,
          importance: item.importance,
          expectedUses: item.expectedUses,
          purpose: insight?.purpose || null,
          existingAlternatives: insight?.existingAlternatives || null,
        };
      }),
    [items, insights],
  );

  const plans = useMemo(
    () =>
      buildStrategyPlans(arenaItems, {
        availableCents,
        goalLabel: state.goalLabel,
        persona: state.persona,
      }),
    [arenaItems, availableCents, state.goalLabel, state.persona],
  );

  const selection = useMemo(
    () => buildSelection(items, selected, availableCents),
    [items, selected, availableCents],
  );

  const currentRound = roundIndex < FINAL_INDEX ? ARENA_ROUNDS[roundIndex] : null;
  const verdicts = useMemo(
    () =>
      currentRound
        ? evaluateRound(currentRound.id, arenaItems, {
            availableCents,
            insightOf: (id) => {
              const insight = insights.items[id];
              return insight ?? undefined;
            },
          })
        : [],
    [currentRound, arenaItems, availableCents, insights],
  );
  const verdictById = useMemo(
    () => new Map(verdicts.map((verdict) => [verdict.itemId, verdict])),
    [verdicts],
  );

  // 影响组合或裁判分析的事实变化 → 让在途 AI 请求失效，避免过期结果。
  const factsSignature = useMemo(
    () =>
      JSON.stringify({
        availableCents,
        goal: state.goalLabel,
        persona: state.persona,
        items: arenaItems.map((item) => [item.id, item.priceCents, item.importance, item.expectedUses, item.purpose, item.existingAlternatives]),
      }),
    [availableCents, state.goalLabel, state.persona, arenaItems],
  );

  useEffect(() => {
    guardRef.current.invalidate();
    abortRef.current?.abort();
    abortRef.current = null;
    setAiResult(null);
    setAiPending(false);
  }, [factsSignature]);

  const sharePercent =
    selection.budgetShare === null ? 100 : Math.min(100, selection.budgetShare * 100);

  const toggle = (id: string) => {
    setSelected((prev) => toggleKeep(prev, id));
    setAdoptedGoal(null);
  };

  const adoptRound = () => {
    const keepIds = verdicts.filter((verdict) => verdict.action === 'keep').map((verdict) => verdict.itemId);
    setSelected(keepIds);
    setAdoptedGoal(null);
  };

  const adoptPlan = (plan: StrategyPlan) => {
    setSelected(plan.keptIds);
    setAdoptedGoal(plan.goal);
    setRoundIndex(FINAL_INDEX);
  };

  const runAiJudge = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const token = guardRef.current.begin();
    setAiPending(true);
    try {
      const result = await requestArenaAnalysis(
        {
          availableCents,
          goalLabel: state.goalLabel,
          persona: state.persona,
          items: arenaItems,
          plans,
        },
        { signal: controller.signal },
      );
      if (!guardRef.current.isLatest(token)) return;
      setAiResult(result);
    } catch {
      /* 主动取消：不更新任何状态 */
    } finally {
      if (guardRef.current.isLatest(token)) setAiPending(false);
    }
  };

  const currentRoundNote: ArenaRoundNote | null =
    currentRound && aiResult ? aiResult.rounds.find((round) => round.id === currentRound.id) ?? null : null;

  const modeLabel = aiResult
    ? aiResult.mode === 'ai'
      ? 'AI 裁判'
      : '规则裁判 · 未进行 AI 分析'
    : '尚未请求 AI 裁判';

  return (
    <div className="battle">
      <p className="tool-lede">
        每件商品进入竞技场，先过需求、使用价值、替代性与机会成本四关，最后按不同目标生成预算内组合。
        金额与组合由确定性程序计算，AI 只担任裁判解释竞争关系。
      </p>

      <p className="arena__dna">
        裁判视角：{personaLabel(state.persona)}
        {state.goalLabel ? ` · 个人目标「${state.goalLabel}」` : ' · 尚未填写个人目标'}
        {primaryItemId ? ' · 主商品已计入同一份预算' : ''}
      </p>

      <div className="battle__meter">
        <div>
          <span>当前组合总价</span>
          <b>{formatYuan(selection.spendCents)}</b>
        </div>
        <div>
          <span>可动用</span>
          <b>{formatYuan(selection.disposableCents)}</b>
        </div>
        <div className={selection.isOverBudget ? 'is-over' : ''}>
          <span>{selection.isOverBudget ? '超出' : '剩余'}</span>
          <b>{formatYuan(selection.isOverBudget ? selection.overspendCents : selection.balanceCents)}</b>
        </div>
      </div>

      <div
        className="battle__rail"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(sharePercent)}
        aria-label="预算使用进度"
      >
        <span className={selection.isOverBudget ? 'is-over' : ''} style={{ width: `${sharePercent}%` }} />
      </div>
      <p className={`battle__balance${selection.isOverBudget ? ' is-over' : ''}`}>
        预算占比 {formatShare(selection.budgetShare)} ·{' '}
        {selection.isEmpty
          ? '当前组合为空（暂不购买）'
          : selection.isOverBudget
            ? `已超出可动用预算 ${formatYuan(selection.overspendCents)}`
            : `保留后可剩 ${formatYuan(selection.balanceCents)}`}
      </p>

      <div className="arena__rounds" role="tablist" aria-label="竞技回合">
        {ARENA_ROUNDS.map((round, index) => (
          <button
            key={round.id}
            type="button"
            role="tab"
            aria-selected={roundIndex === index}
            className={`arena__round${roundIndex === index ? ' is-on' : ''}${
              roundIndex > index ? ' is-done' : ''
            }`}
            onClick={() => setRoundIndex(index)}
          >
            <span>{round.label}</span>
            <b>{round.title}</b>
          </button>
        ))}
        <button
          type="button"
          role="tab"
          aria-selected={roundIndex === FINAL_INDEX}
          className={`arena__round is-final${roundIndex === FINAL_INDEX ? ' is-on' : ''}`}
          onClick={() => setRoundIndex(FINAL_INDEX)}
        >
          <span>FINAL</span>
          <b>最终组合</b>
        </button>
      </div>

      {currentRound && (
        <section className="arena__panel">
          <div className="arena__panel-head">
            <div>
              <h3>
                {currentRound.label} · {currentRound.title}
              </h3>
              <p>{currentRound.question}</p>
            </div>
            <span className="arena__count">
              保留 {verdicts.filter((verdict) => verdict.action === 'keep').length} · 待定{' '}
              {verdicts.filter((verdict) => verdict.action === 'hold').length} · 淘汰{' '}
              {verdicts.filter((verdict) => verdict.action === 'drop').length}
            </span>
          </div>

          <div className="arena__cards">
            {arenaItems.map((item, index) => {
              const source = items[index];
              const verdict = verdictById.get(item.id);
              const isOn = selected.includes(item.id);
              const perUse = Math.round(item.priceCents / item.expectedUses);
              const keepReason =
                item.importance >= 4
                  ? `重要性 ${item.importance}/5，属于你标记的重要需求`
                  : `预计使用 ${item.expectedUses} 次，单次约 ${formatYuan(perUse)}`;
              const dropReason =
                item.importance <= 2
                  ? `重要性只有 ${item.importance}/5，容易闲置`
                  : item.expectedUses < 20
                    ? `预计只用 ${item.expectedUses} 次，使用价值偏低`
                    : item.existingAlternatives
                      ? `已有替代品：${item.existingAlternatives}`
                      : '未填写替代信息，无法排除重复消费';

              return (
                <article
                  key={item.id}
                  className={`arena__card${isOn ? ' is-on' : ' is-off'}${
                    verdict?.action === 'drop' ? ' is-eliminated' : ''
                  }`}
                >
                  <header className="arena__card-head">
                    <b>
                      {source?.emoji || '🛍️'} {item.name}
                    </b>
                    <span>{formatYuan(item.priceCents)}</span>
                  </header>
                  <p className="arena__purpose">{item.purpose || '未填写用途：补一句它要解决什么问题'}</p>
                  <div className="arena__facts">
                    <ImportanceDots value={item.importance} />
                    <span>预计 {item.expectedUses} 次 · 每次 {formatYuan(perUse)}</span>
                  </div>
                  <p className="arena__reason is-keep">
                    <b>保留理由</b>
                    {keepReason}
                  </p>
                  <p className="arena__reason is-drop">
                    <b>淘汰理由</b>
                    {dropReason}
                  </p>
                  {verdict && (
                    <p className={`arena__verdict is-${verdict.action}`}>
                      <b>
                        {verdict.action === 'keep' ? '本轮保留' : verdict.action === 'drop' ? '本轮淘汰' : '本轮待定'}
                      </b>
                      {verdict.reason}
                    </p>
                  )}
                  <button
                    type="button"
                    className={`arena__toggle${isOn ? ' is-on' : ''}`}
                    aria-pressed={isOn}
                    onClick={() => toggle(item.id)}
                  >
                    {isOn ? '从组合中淘汰' : '保留进组合'}
                  </button>
                </article>
              );
            })}
          </div>

          {arenaItems.length === 0 && (
            <p className="tool-empty">还没有可参与竞技的商品，先回主页面添加。</p>
          )}

          {currentRoundNote && (
            <div className="arena__judge">
              <b>AI 裁判 · {currentRoundNote.verdict}</b>
              <p>{currentRoundNote.commentary}</p>
            </div>
          )}

          <div className="arena__actions">
            <button
              className="btn btn--ghost btn--sm"
              type="button"
              onClick={adoptRound}
              disabled={arenaItems.length === 0}
            >
              采用本轮结论
            </button>
            <button
              className="btn btn--primary btn--sm"
              type="button"
              onClick={() => setRoundIndex((index) => Math.min(FINAL_INDEX, index + 1))}
            >
              {roundIndex === FINAL_INDEX - 1 ? '进入 FINAL' : '下一回合'}
            </button>
            <button
              className="btn btn--ghost btn--sm"
              type="button"
              onClick={() => setRoundIndex(FINAL_INDEX)}
            >
              跳过回合 · 极速分析
            </button>
          </div>
        </section>
      )}

      <section className="arena__ai">
        <div>
          <h3 className="arena__section-title">AI 裁判</h3>
          <p className="arena__hint">
            回合裁决与五组金额全部由确定性程序完成；AI 只解释竞争关系，失败时保留规则结果并明确标注。
          </p>
        </div>
        <div className="arena__ai-actions">
          <span className={`arena__badge${aiResult?.mode === 'ai' ? ' is-ai' : ''}`}>{modeLabel}</span>
          <button
            className="btn btn--primary btn--sm"
            type="button"
            onClick={runAiJudge}
            disabled={aiPending || arenaItems.length === 0}
          >
            {aiPending ? '裁判分析中…' : '请 AI 裁判分析'}
          </button>
        </div>
      </section>

      {aiResult?.notice && <p className="tool-warn">{aiResult.notice}</p>}
      {aiResult && (
        <div className="arena__judge is-main">
          <b>{aiResult.headline}</b>
          <p>{aiResult.finalReflection}</p>
        </div>
      )}

      {roundIndex === FINAL_INDEX && (
        <section className="arena__final">
          <div className="arena__panel-head">
            <div>
              <h3>FINAL · 最终组合</h3>
              <p>五种目标的组合都已满足预算约束；不把「花光预算」当作默认目标。</p>
            </div>
            <span className="arena__count">已选 {selected.length} 件</span>
          </div>

          <div className="arena__plans">
            {plans.map((plan) => {
              const note = planNoteOf(aiResult, plan);
              return (
                <article
                  key={plan.goal}
                  className={`arena__plan${adoptedGoal === plan.goal ? ' is-adopted' : ''}`}
                >
                  <header>
                    <b>{plan.label}</b>
                    <span>{plan.isEmptyPlan ? '暂不购买' : formatYuan(plan.summary.spendCents)}</span>
                  </header>
                  <p className="arena__plan-tagline">{plan.tagline}</p>
                  <p className="arena__plan-keep">
                    保留：{plan.keptItems.map((item) => item.name).join('、') || '无'}
                  </p>
                  <p className="arena__plan-drop">
                    淘汰：{plan.droppedItems.map((item) => item.name).join('、') || '无'}
                  </p>
                  <p className="arena__plan-money">
                    总支出 {formatYuan(plan.summary.spendCents)} · 剩余{' '}
                    {formatYuan(plan.summary.balanceCents)}
                  </p>
                  <ul className="arena__plan-reasons">
                    {plan.reasons.slice(0, 3).map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                  <p className="arena__plan-opportunity">{plan.opportunityCost}</p>
                  {note && (
                    <p className="arena__plan-note">
                      <b>{note.verdict}</b>
                      {note.rationale}
                    </p>
                  )}
                  <button
                    type="button"
                    className="btn btn--primary btn--sm arena__plan-btn"
                    onClick={() => adoptPlan(plan)}
                  >
                    {adoptedGoal === plan.goal ? '已采用 · 可继续修改' : '采用此组合'}
                  </button>
                </article>
              );
            })}
          </div>

          <div className="arena__final-bar">
            <div>
              <b>
                最终保留：
                {arenaItems
                  .filter((item) => selected.includes(item.id))
                  .map((item) => item.name)
                  .join('、') || '暂不购买'}
              </b>
              <span>
                总支出 {formatYuan(selection.spendCents)} · 剩余 {formatYuan(selection.balanceCents)}
              </span>
            </div>
            <button
              className="btn btn--ghost btn--sm"
              type="button"
              onClick={() => setRoundIndex(0)}
            >
              重新走回合
            </button>
          </div>
        </section>
      )}

      {selection.isOverBudget && (
        <p className="tool-warn">
          超出可动用预算 {formatYuan(selection.overspendCents)}，带回主页面会显示真实缺口，建议先淘汰一件。
        </p>
      )}

      <div className="tool-foot">
        <button
          className="btn btn--primary"
          type="button"
          onClick={() => {
            onCommit(selected);
            onClose();
          }}
        >
          {selected.length === 0 ? '暂不购买 · 回传主页面' : '把这个组合带回主页面'}
        </button>
      </div>
    </div>
  );
}
