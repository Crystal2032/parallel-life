/**
 * 价格透镜 · 可运行占位实现（B 角色可整体替换）
 * 契约：见 shared/types.ts 的 PriceLensProps；使用次数通过 onUsesChange 回写主页面。
 */
import { useEffect, useMemo, useState } from 'react';
import { analyzePurchase, estimateTotalUses } from '../../core';
import { priceLens } from '../../core/compute';
import { formatShare, formatYuan } from '../../shared/money';
import type { PriceLensProps } from '../../shared/types';
import { Stat } from '../Stat';

const USE_PRESETS = [10, 30, 100, 156, 300];

const estimateInputStyle = {
  width: 64,
  padding: '6px 8px',
  borderRadius: 8,
  border: '1px solid rgba(16, 16, 16, 0.14)',
  fontSize: 12,
  background: '#fff',
} as const;

export function PriceLens({
  items,
  availableCents,
  focusItemId,
  onUsesChange,
  onClose,
}: PriceLensProps) {
  const [focusId, setFocusId] = useState<string | null>(() => {
    if (focusItemId && items.some((item) => item.id === focusItemId)) return focusItemId;
    return items[0]?.id ?? null;
  });

  const item = items.find((entry) => entry.id === focusId) ?? items[0] ?? null;
  const lens = item ? priceLens(item, availableCents) : null;

  const [usesDraft, setUsesDraft] = useState(() => String(item?.expectedUses ?? 100));
  const [yearsDraft, setYearsDraft] = useState('2');
  const [weeklyDraft, setWeeklyDraft] = useState('3');

  useEffect(() => {
    setUsesDraft(String(item?.expectedUses ?? 100));
  }, [item?.id, item?.expectedUses]);

  const estimate = estimateTotalUses(yearsDraft, weeklyDraft);

  const alternatives = useMemo(
    () =>
      items
        .filter((entry) => entry.id !== item?.id)
        .map((entry) => ({ name: entry.name, priceCents: entry.priceCents })),
    [items, item?.id],
  );

  const analysis = useMemo(
    () =>
      item
        ? analyzePurchase({
            priceCents: item.priceCents,
            budgetCents: availableCents,
            uses: item.expectedUses,
            alternatives,
          })
        : null,
    [item, availableCents, alternatives],
  );

  if (!item || !lens) {
    return (
      <div className="lens">
        <p className="tool-empty">清单里还没有商品，先去添加一件再使用价格透镜。</p>
        <div className="tool-foot">
          <button className="btn btn--ghost" type="button" onClick={onClose}>
            返回
          </button>
        </div>
      </div>
    );
  }

  const sharePercent = lens.budgetShare === null ? null : Math.round(lens.budgetShare * 100);
  // 占比无法计算（可动用预算为 0）时不画满环，避免与「—」文案矛盾
  const ringPercent = sharePercent === null ? 0 : Math.max(0, Math.min(100, sharePercent));

  const commitUses = (value: number) => {
    if (!Number.isFinite(value)) return;
    const next = Math.min(9999, Math.max(1, Math.round(value)));
    setUsesDraft(String(next));
    onUsesChange(item.id, next);
  };

  const handleDraftCommit = () => {
    const parsed = Math.round(Number(usesDraft));
    if (!Number.isFinite(parsed) || parsed < 1) {
      setUsesDraft(String(item.expectedUses));
      return;
    }
    commitUses(parsed);
  };

  return (
    <div className="lens">
      <div className="lens__chips" role="tablist" aria-label="选择商品">
        {items.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={entry.id === item.id}
            className={`lens__chip${entry.id === item.id ? ' is-on' : ''}`}
            onClick={() => setFocusId(entry.id)}
          >
            {entry.emoji || '🛍️'} {entry.name}
          </button>
        ))}
      </div>

      <div className="lens__hero">
        <div
          className="lens__ring"
          style={{
            background: `conic-gradient(var(--coral) ${ringPercent * 3.6}deg, rgba(16, 16, 16, 0.12) 0deg)`,
          }}
          role="img"
          aria-label={`占可动用预算 ${sharePercent === null ? '无法计算' : `${sharePercent}%`}`}
        >
          <span>{sharePercent === null ? '—' : `${sharePercent}%`}</span>
        </div>
        <div className="lens__summary">
          <p className="lens__name">
            {item.emoji || '🛍️'} {item.name}
          </p>
          <p className="lens__price">{formatYuan(item.priceCents)}</p>
          <p className="lens__share">
            占可动用预算 <b>{formatShare(lens.budgetShare)}</b>
          </p>
        </div>
      </div>

      <div className="stat-grid">
        <Stat
          label="占可动用预算"
          value={formatShare(lens.budgetShare)}
          hint={
            availableCents === 0 ? '可动用预算为 0，占比无法计算' : `可动用 ${formatYuan(availableCents)}`
          }
          alert={(lens.budgetShare ?? 0) > 1}
        />
        <Stat
          label={lens.balanceAfterCents < 0 ? '购买后超支' : '购买后余额'}
          value={formatYuan(Math.abs(lens.balanceAfterCents))}
          hint={lens.balanceAfterCents < 0 ? '真实缺口' : '含预留不动'}
          alert={lens.balanceAfterCents < 0}
        />
        <Stat
          label="每次使用成本"
          value={formatYuan(lens.costPerUseCents)}
          hint={`按 ${item.expectedUses} 次计算`}
        />
        <Stat
          label="机会成本参考"
          value={analysis?.opportunity ? analysis.opportunity.name : '—'}
          hint={
            analysis?.opportunity
              ? `同样这笔钱也可选择 ${formatYuan(analysis.opportunity.priceCents)} 的${analysis.opportunity.name}`
              : '清单里暂无其他商品可比较'
          }
        />
      </div>

      <div className="uses">
        <div className="uses__head">
          <span>预计使用次数</span>
          <em>修改会实时写回主页面</em>
        </div>
        <div className="uses__control">
          <button
            type="button"
            className="uses__step"
            onClick={() => commitUses(item.expectedUses - 10)}
            aria-label="减少 10 次"
          >
            −10
          </button>
          <input
            inputMode="numeric"
            value={usesDraft}
            onChange={(event) => setUsesDraft(event.target.value)}
            onBlur={handleDraftCommit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
            }}
            aria-label="预计使用次数"
          />
          <button
            type="button"
            className="uses__step"
            onClick={() => commitUses(item.expectedUses + 10)}
            aria-label="增加 10 次"
          >
            +10
          </button>
        </div>
        <div className="uses__presets">
          {USE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={`uses__preset${item.expectedUses === preset ? ' is-on' : ''}`}
              onClick={() => commitUses(preset)}
            >
              {preset} 次
            </button>
          ))}
        </div>

        <div
          style={{
            marginTop: 10,
            padding: 10,
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.6)',
          }}
        >
          <p style={{ margin: 0, fontSize: 12, fontWeight: 700 }}>按年限估算使用次数</p>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
            <input
              aria-label="预计使用年限"
              inputMode="decimal"
              value={yearsDraft}
              onChange={(event) => setYearsDraft(event.target.value)}
              style={estimateInputStyle}
            />
            <span style={{ fontSize: 12, opacity: 0.7 }}>年 · 每周</span>
            <input
              aria-label="每周使用频率"
              inputMode="numeric"
              value={weeklyDraft}
              onChange={(event) => setWeeklyDraft(event.target.value)}
              style={estimateInputStyle}
            />
            <span style={{ fontSize: 12, opacity: 0.7 }}>次</span>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={!estimate.totalUses}
              onClick={() => estimate.totalUses && commitUses(estimate.totalUses)}
            >
              {estimate.totalUses ? `使用 ${estimate.totalUses} 次` : '填写后估算'}
            </button>
          </div>
          <p style={{ margin: '6px 0 0', fontSize: 11, opacity: 0.65 }}>
            {estimate.assumption ??
              '按每年 52 周、每周使用频率与年限估算；未填写则不推算，也不猜测使用频率。'}
          </p>
        </div>
      </div>

      {lens.balanceAfterCents < 0 && (
        <p className="tool-warn">
          买下它后会超出可动用预算 {formatYuan(Math.abs(lens.balanceAfterCents))}。
        </p>
      )}

      <div className="tool-foot">
        <button className="btn btn--primary" type="button" onClick={onClose}>
          完成
        </button>
        <button className="btn btn--ghost btn--sm" type="button" onClick={onClose}>
          返回主页面
        </button>
      </div>
    </div>
  );
}
