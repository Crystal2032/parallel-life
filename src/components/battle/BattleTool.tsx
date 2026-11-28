/**
 * 预算大逃杀 · 可运行占位实现（B 角色可整体替换）
 * 契约：见 shared/types.ts 的 BattleToolProps；提交后通过 onCommit 回传 alternativeIds。
 */
import { useMemo, useState } from 'react';
import { formatYuan } from '../../shared/money';
import type { BattleToolProps } from '../../shared/types';

export function BattleTool({
  items,
  availableCents,
  currentAlternativeIds,
  primaryItemId,
  onCommit,
  onClose,
}: BattleToolProps) {
  const selectable = useMemo(
    () => items.filter((item) => item.id !== primaryItemId),
    [items, primaryItemId],
  );

  const [selected, setSelected] = useState<string[]>(() =>
    currentAlternativeIds.filter((id) => id !== primaryItemId),
  );

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]));
  };

  const totalCents = selectable
    .filter((item) => selected.includes(item.id))
    .reduce((sum, item) => sum + item.priceCents, 0);
  const overBudget = totalCents > availableCents;
  const remainingCents = availableCents - totalCents;

  return (
    <div className="battle">
      <p className="tool-lede">保留真正想要的，淘汰只是一时心动的。选中的商品会组成「换个组合」。</p>

      <div className="battle__meter">
        <div>
          <span>组合总价</span>
          <b>{formatYuan(totalCents)}</b>
        </div>
        <div>
          <span>可动用</span>
          <b>{formatYuan(availableCents)}</b>
        </div>
        <div className={overBudget ? 'is-over' : ''}>
          <span>{overBudget ? '超出' : '剩余'}</span>
          <b>{formatYuan(Math.abs(remainingCents))}</b>
        </div>
      </div>

      {overBudget && (
        <p className="tool-warn">
          超出可动用预算 {formatYuan(totalCents - availableCents)}，先淘汰一件再提交。
        </p>
      )}

      <div className="battle__tiles">
        {selectable.map((item) => {
          const isOn = selected.includes(item.id);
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

      {selectable.length === 0 && (
        <p className="tool-empty">还没有可参与组合的商品，先回主页面添加。</p>
      )}
      {primaryItemId && selectable.length > 0 && (
        <p className="tool-note">主购买对象不参与替代组合，避免同一件商品被重复计算。</p>
      )}

      <div className="tool-foot">
        <button
          className="btn btn--primary"
          type="button"
          disabled={selected.length === 0 || overBudget}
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
