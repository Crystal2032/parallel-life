/**
 * 预算大逃杀 · 整合版
 * 计算全部走 B 的 core（buildSelection / suggestBattlePlans / toggleKeep），
 * 选中结果通过 onCommit 回写主页面唯一的 alternativeIds。
 * 组合与主购买对象共用同一份预算，因此允许把主商品一起放进组合（三件全选可复现超支）。
 */
import { useMemo, useState } from 'react';
import { buildSelection, suggestBattlePlans, toggleKeep } from '../../core';
import { formatShare, formatYuan } from '../../shared/money';
import type { BattleToolProps } from '../../shared/types';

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

  const selection = useMemo(
    () => buildSelection(items, selected, availableCents),
    [items, selected, availableCents],
  );

  const plans = useMemo(
    () =>
      suggestBattlePlans(items, {
        budgetCents: availableCents,
        priorityIds: primaryItemId ? [primaryItemId, ...selected] : selected,
        maxPlans: 2,
      }),
    [items, availableCents, primaryItemId, selected],
  );

  const sharePercent =
    selection.budgetShare === null ? 100 : Math.min(100, selection.budgetShare * 100);

  const toggle = (id: string) => setSelected((prev) => toggleKeep(prev, id));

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
          return (
            <button
              key={item.id}
              type="button"
              className={`battle__tile${isOn ? ' is-on' : ' is-off'}`}
              onClick={() => toggle(item.id)}
              aria-pressed={isOn}
            >
              <span className="battle__state">{isOn ? '保留' : '淘汰'}</span>
              <span className="battle__info">
                <b>
                  {item.emoji || '🛍️'} {item.name}
                </b>
                <em>
                  {formatYuan(item.priceCents)} · 预计 {item.expectedUses} 次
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

      {plans.length > 0 && (
        <div className="battle__plans">
          <p className="battle__plans-title">极速推荐 · 不超预算的组合</p>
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
        <button className="btn btn--ghost btn--sm" type="button" onClick={() => setSelected([])}>
          全部清空
        </button>
      </div>
    </div>
  );
}
