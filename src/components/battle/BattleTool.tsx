/**
 * 预算大逃杀 2.0 · 整合版
 * 计算全部走 B 的 core（buildSelection / recommendBattlePlan / toggleKeep），
 * 选中结果通过 onCommit 回写主页面唯一的 alternativeIds。
 * 智能组合来自确定性枚举：按用户填写的 importance 优先级排序，不含随机因素。
 */
import { useMemo, useState } from 'react';
import {
  buildSelection,
  recommendBattlePlan,
  suggestBattlePlans,
  toggleKeep,
  type BattleRecommendation,
} from '../../core';
import { formatShare, formatYuan } from '../../shared/money';
import type { BattleToolProps } from '../../shared/types';

const FLASH_MS = 260;

export function BattleTool({
  items,
  availableCents,
  currentAlternativeIds,
  primaryItemId,
  onCommit,
  onClose,
}: BattleToolProps) {
  const initial = useMemo(
    () => currentAlternativeIds.filter((id) => items.some((item) => item.id === id)),
    [currentAlternativeIds, items],
  );
  const [selected, setSelected] = useState<string[]>(initial);
  const [recommendation, setRecommendation] = useState<BattleRecommendation | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);

  /** 优先级：用户填写的 importance 越高越靠前，同级保持原顺序。 */
  const priorityIds = useMemo(
    () =>
      [...items]
        .map((item, index) => ({ item, index }))
        .sort((a, b) => b.item.importance - a.item.importance || a.index - b.index)
        .map((entry) => entry.item.id),
    [items],
  );

  const selection = useMemo(
    () => buildSelection(items, selected, availableCents),
    [items, selected, availableCents],
  );

  const plans = useMemo(
    () => suggestBattlePlans(items, { budgetCents: availableCents, priorityIds, maxPlans: 2 }),
    [items, availableCents, priorityIds],
  );

  const sharePercent =
    selection.budgetShare === null ? 100 : Math.min(100, selection.budgetShare * 100);

  const toggle = (id: string) => {
    setFlashId(id);
    window.setTimeout(() => setFlashId(null), FLASH_MS);
    setSelected((prev) => toggleKeep(prev, id));
  };

  const handleRecommend = () => {
    setRecommendation(recommendBattlePlan(items, { budgetCents: availableCents, priorityIds }));
  };

  return (
    <div className="battle">
      <p className="tool-lede">
        保留真正想要的，淘汰只是一时心动的。选中的商品会组成「换个组合」，与主购买对象共用同一份预算。
      </p>

      <div className="battle__meter">
        <div>
          <span>组合总价</span>
          <b>{formatYuan(selection.spendCents)}</b>
        </div>
        <div>
          <span>可动用</span>
          <b>{formatYuan(selection.disposableCents)}</b>
        </div>
        <div className={selection.isOverBudget ? 'is-over' : ''}>
          <span>{selection.isOverBudget ? '超出' : '剩余'}</span>
          <b>
            {formatYuan(
              selection.isOverBudget ? selection.overspendCents : selection.balanceCents,
            )}
          </b>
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
        <span
          className={selection.isOverBudget ? 'is-over' : ''}
          style={{ width: `${sharePercent}%` }}
        />
      </div>
      <p className={`battle__balance${selection.isOverBudget ? ' is-over' : ''}`}>
        预算占比 {formatShare(selection.budgetShare)} ·{' '}
        {selection.isEmpty
          ? '还没有保留任何商品'
          : selection.isOverBudget
            ? `已超出可动用预算 ${formatYuan(selection.overspendCents)}`
            : `保留后可剩 ${formatYuan(selection.balanceCents)}`}
      </p>

      <div className="battle__tiles">
        {items.map((item) => {
          const isOn = selection.keptIds.includes(item.id);
          const isFlashing = flashId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`battle__tile${isOn ? ' is-on' : ' is-off'}`}
              onClick={() => toggle(item.id)}
              aria-pressed={isOn}
              style={{
                transition: 'transform 220ms ease, opacity 220ms ease',
                transform: isFlashing ? 'translateX(10px) scale(0.97)' : 'none',
                opacity: isFlashing ? 0.55 : 1,
              }}
            >
              <span className="battle__state">{isOn ? '保留' : '淘汰'}</span>
              <span className="battle__info">
                <b>
                  {item.emoji || '🛍️'} {item.name}
                </b>
                <em>
                  {formatYuan(item.priceCents)} · 预计 {item.expectedUses} 次 · 优先级{' '}
                  {item.importance}
                </em>
              </span>
            </button>
          );
        })}
      </div>

      {items.length === 0 && (
        <p className="tool-empty">还没有可参与组合的商品，先回主页面添加。</p>
      )}

      {selection.isOverBudget && (
        <p className="tool-warn">
          超出可动用预算 {formatYuan(selection.overspendCents)}，带回主页面会显示真实缺口，建议先淘汰一件。
        </p>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <button
          className="btn btn--ghost btn--sm"
          type="button"
          onClick={handleRecommend}
          disabled={items.length === 0}
        >
          智能组合 · 按优先级枚举
        </button>
        <button className="btn btn--ghost btn--sm" type="button" onClick={() => setSelected([])}>
          全部清空
        </button>
      </div>

      {recommendation && (
        <div
          role="group"
          aria-label="智能组合推荐"
          style={{
            marginTop: 10,
            padding: 12,
            borderRadius: 14,
            border: '1.5px solid var(--coral)',
            background: 'rgba(255, 255, 255, 0.72)',
          }}
        >
          <p style={{ margin: 0, fontSize: 12, opacity: 0.7 }}>推荐方案 · 非随机</p>
          <p style={{ margin: '4px 0 0', fontWeight: 800 }}>
            {recommendation.keptItems.map((item) => item.name).join(' + ') || '暂不购买'}
          </p>
          <p style={{ margin: '6px 0 0', fontSize: 12 }}>
            总支出 {formatYuan(recommendation.summary.spendCents)} · 剩余{' '}
            {formatYuan(recommendation.summary.balanceCents)}
          </p>
          <p style={{ margin: '4px 0 0', fontSize: 12 }}>
            淘汰：{recommendation.droppedItems.map((item) => item.name).join('、') || '无'}
          </p>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12, opacity: 0.8 }}>
            {recommendation.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button
              className="btn btn--primary btn--sm"
              type="button"
              onClick={() => {
                setSelected(recommendation.keptIds);
                setRecommendation(null);
              }}
            >
              采用推荐
            </button>
            <button
              className="btn btn--ghost btn--sm"
              type="button"
              onClick={() => setRecommendation(null)}
            >
              保留我的选择
            </button>
          </div>
        </div>
      )}

      {plans.length > 0 && (
        <div className="battle__plans">
          <p className="battle__plans-title">备选组合 · 不超预算</p>
          {plans.map((plan) => (
            <button
              key={plan.keptIds.join('-')}
              type="button"
              className="battle__plan"
              onClick={() => setSelected(plan.keptIds)}
            >
              <b>{plan.keptItems.map((item) => item.name).join(' + ')}</b>
              <em>
                支出 {formatYuan(plan.summary.spendCents)} · 剩余{' '}
                {formatYuan(plan.summary.balanceCents)}
              </em>
            </button>
          ))}
        </div>
      )}

      <div className="tool-foot">
        <button
          className="btn btn--primary"
          type="button"
          disabled={selected.length === 0}
          onClick={() => {
            onCommit(selected);
            onClose();
          }}
        >
          把这个组合带回主页面
        </button>
      </div>
    </div>
  );
}
