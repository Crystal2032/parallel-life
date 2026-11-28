import { useCallback, useMemo, useState } from 'react';
import { BattleTool } from '../components/battle/BattleTool';
import { BudgetPanel } from '../components/BudgetPanel';
import { Drawer } from '../components/Drawer';
import { Header } from '../components/Header';
import { ItemEditor } from '../components/ItemEditor';
import { ItemGrid } from '../components/ItemGrid';
import { PriceLens } from '../components/lens/PriceLens';
import { ScenarioCard } from '../components/ScenarioCard';
import { Stat } from '../components/Stat';
import { getAvailableCents, priceLens, scenarioTotals } from '../core/compute';
import { useExplanation } from '../hooks/useExplanation';
import { coffeeCups, formatShare, formatYuan } from '../shared/money';
import { getPersonaProfile, personaNudge } from '../shared/persona';
import type { ExplainRequest, Item } from '../shared/types';
import { useApp } from '../state/store';

type ToolState =
  | null
  | { kind: 'battle' }
  | { kind: 'lens'; focusId: string | null }
  | { kind: 'item'; itemId?: string };

function scrollToItems() {
  document.getElementById('items')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export function Home() {
  const { state, dispatch } = useApp();
  const [tool, setTool] = useState<ToolState>(null);

  const closeTool = useCallback(() => setTool(null), []);

  const available = getAvailableCents(state.budgetCents, state.reserveCents);
  const primary = state.items.find((item) => item.id === state.primaryItemId) ?? null;
  const primaryLens = primary ? priceLens(primary, available) : null;

  const alternatives = useMemo(
    () =>
      state.alternativeIds
        .map((id) => state.items.find((item) => item.id === id))
        .filter((item): item is Item => Boolean(item)),
    [state.alternativeIds, state.items],
  );

  const altTotals = scenarioTotals(alternatives, available);
  const altUses = alternatives.reduce((sum, item) => sum + item.expectedUses, 0);
  const profile = getPersonaProfile(state.persona);

  const explainInput = useMemo<ExplainRequest | null>(() => {
    if (!primary && alternatives.length === 0) return null;
    return {
      persona: state.persona,
      goalLabel: state.goalLabel || undefined,
      budgetCents: state.budgetCents,
      reserveCents: state.reserveCents,
      availableCents: available,
      items: state.items,
      primaryItemId: state.primaryItemId,
      alternativeIds: state.alternativeIds,
      lens: primary ? priceLens(primary, available) : null,
    };
  }, [
    state.persona,
    state.goalLabel,
    state.budgetCents,
    state.reserveCents,
    state.items,
    state.primaryItemId,
    state.alternativeIds,
    primary,
    alternatives.length,
    available,
  ]);

  const explanation = useExplanation(explainInput);

  const editingItem =
    tool?.kind === 'item' && tool.itemId
      ? state.items.find((item) => item.id === tool.itemId) ?? null
      : null;

  const handleReset = () => {
    if (!window.confirm('重置会清空当前清单与偏好，回到空白状态。继续？')) return;
    dispatch({ type: 'reset' });
  };

  const handleRetest = () => {
    dispatch({ type: 'restartOnboarding' });
  };

  return (
    <div className="app">
      <Header onReset={handleReset} onRetest={handleRetest} />

      <main className="app__main">
        <section className="hero">
          <p className="hero__eyebrow">PARALLEL LIFE · 三种可能</p>
          <h1 className="hero__title">
            平行人生<span className="hero__dot">。</span>
          </h1>
          <p className="hero__sub">
            {profile ? profile.headline : '把一笔钱，放进三种可能里。'}
          </p>
          {profile && (
            <p className="hero__persona">
              {profile.emoji} {profile.label} · {profile.moneyLens}
            </p>
          )}
        </section>

        <BudgetPanel />

        <section className="scenarios" aria-label="三种消费情景">
          <ScenarioCard
            tone="yellow"
            index="01"
            title="现在购买"
            subtitle={personaNudge(state.persona, 'buy')}
            chip={primary ? <span className="tag tag--ink">主购买对象</span> : undefined}
            footer={
              primary && primaryLens ? (
                <>
                  <button
                    className="btn btn--ink"
                    type="button"
                    onClick={() => setTool({ kind: 'lens', focusId: primary.id })}
                  >
                    打开价格透镜
                  </button>
                  <button className="btn btn--ghost" type="button" onClick={scrollToItems}>
                    调整清单
                  </button>
                </>
              ) : undefined
            }
          >
            {primary && primaryLens ? (
              <>
                <div className="scenario__item">
                  <span className="scenario__emoji" aria-hidden="true">
                    {primary.emoji || '🛍️'}
                  </span>
                  <div>
                    <p className="scenario__item-name">{primary.name}</p>
                    <p className="scenario__item-price">
                      {formatYuan(primary.priceCents)}
                      <span> · 预计 {primary.expectedUses} 次</span>
                    </p>
                  </div>
                </div>

                <div className="stat-grid">
                  <Stat
                    label="占可动用预算"
                    value={formatShare(primaryLens.budgetShare)}
                    hint={formatYuan(available)}
                    alert={(primaryLens.budgetShare ?? 0) > 1}
                  />
                  <Stat
                    label="买完还剩"
                    value={formatYuan(primaryLens.balanceAfterCents)}
                    hint={`预留 ${formatYuan(state.reserveCents)} 不动`}
                    alert={primaryLens.balanceAfterCents < 0}
                  />
                  <Stat
                    label="每次使用"
                    value={formatYuan(primaryLens.costPerUseCents)}
                    hint="按预计次数"
                  />
                </div>

                <p className="opp">
                  <b>机会成本</b>
                  这笔钱约等于 {coffeeCups(primary.priceCents)} 杯咖啡（¥25/杯）。
                </p>
              </>
            ) : (
              <div className="empty">
                <p className="empty__title">还没有主购买对象</p>
                <p className="empty__body">从清单里选一件，看看它值不值。</p>
                <div className="empty__actions">
                  <button className="btn btn--ink" type="button" onClick={scrollToItems}>
                    去选一件
                  </button>
                  <button className="btn btn--ghost" type="button" onClick={() => setTool({ kind: 'item' })}>
                    添加商品
                  </button>
                </div>
              </div>
            )}
          </ScenarioCard>

          <ScenarioCard
            tone="blue"
            index="02"
            title="暂缓购买"
            subtitle={personaNudge(state.persona, 'defer')}
            chip={<span className="tag tag--cream">冷静期 30 天</span>}
          >
            <div className="stat-grid">
              <Stat label="仍在账上" value={formatYuan(available)} hint="不买就不减少" />
              <Stat label="预留保护" value={formatYuan(state.reserveCents)} hint="不参与决策" />
              <Stat label="30 天成本" value={formatYuan(0)} hint="没有支出" />
            </div>

            <p className="opp">
              <b>机会成本</b>
              晚 30 天拥有，换来一次重新比较的机会
              {primary ? `，以及最多 ${formatYuan(primary.priceCents)} 的缓冲` : ''}。
            </p>

            <div className="goal-box">
              <label htmlFor="goal-inline">给这笔钱一个目标</label>
              <input
                id="goal-inline"
                value={state.goalLabel}
                maxLength={24}
                placeholder="比如：换一台电脑"
                onChange={(event) => dispatch({ type: 'setGoal', value: event.target.value })}
              />
              <p>
                {state.goalLabel
                  ? `若暂缓，${primary ? formatYuan(primary.priceCents) : formatYuan(available)} 可留给「${state.goalLabel}」。`
                  : '有了名字，暂缓会更有意义。'}
              </p>
            </div>
          </ScenarioCard>

          <ScenarioCard
            tone="coral"
            index="03"
            title="换个组合"
            subtitle={personaNudge(state.persona, 'combo')}
            chip={
              alternatives.length > 0 ? (
                <span className="tag tag--ink">{alternatives.length} 件</span>
              ) : (
                <span className="tag tag--cream">待创建</span>
              )
            }
            footer={
              alternatives.length > 0 ? (
                <>
                  <button className="btn btn--ink" type="button" onClick={() => setTool({ kind: 'battle' })}>
                    调整组合
                  </button>
                  <button
                    className="btn btn--ghost"
                    type="button"
                    onClick={() => dispatch({ type: 'setAlternatives', ids: [] })}
                  >
                    清空
                  </button>
                </>
              ) : undefined
            }
          >
            {alternatives.length > 0 ? (
              <>
                <ul className="combo">
                  {alternatives.map((item) => (
                    <li key={item.id}>
                      <span>
                        {item.emoji || '🛍️'} {item.name}
                      </span>
                      <b>{formatYuan(item.priceCents)}</b>
                    </li>
                  ))}
                </ul>

                <div className="stat-grid">
                  <Stat
                    label="组合总价"
                    value={formatYuan(altTotals.totalCents)}
                    hint={`${alternatives.length} 件商品`}
                  />
                  <Stat
                    label="买完还剩"
                    value={formatYuan(altTotals.balanceAfterCents)}
                    hint={`预留 ${formatYuan(state.reserveCents)} 不动`}
                    alert={altTotals.balanceAfterCents < 0}
                  />
                  <Stat
                    label="平均每次使用"
                    value={formatYuan(altTotals.averageCostPerUseCents)}
                    hint={`共 ${altUses} 次`}
                  />
                </div>

                <p className="opp">
                  <b>机会成本</b>
                  {primary
                    ? `比单买「${primary.name}」${
                        altTotals.totalCents <= primary.priceCents ? '省' : '多花'
                      } ${formatYuan(Math.abs(altTotals.totalCents - primary.priceCents))}。`
                    : `组合合计 ${formatYuan(altTotals.totalCents)}，用同样的预算覆盖更多场景。`}
                </p>
              </>
            ) : (
              <div className="empty empty--combo">
                <p className="empty__title">还没有替代组合</p>
                <p className="empty__body">从最多 6 件商品里，保留更合适的一组。</p>
                <button className="btn btn--ink" type="button" onClick={() => setTool({ kind: 'battle' })}>
                  添加组合
                </button>
              </div>
            )}
          </ScenarioCard>
        </section>

        <section className="ai" aria-live="polite">
          <div className="ai__head">
            <span className="tag tag--yellow">AI 平行解读</span>
            <span className="ai__meta">
              {explanation.status === 'loading' && '正在生成…'}
              {explanation.status === 'ready' &&
                (explanation.explanation?.mode === 'ai' ? '模型生成' : '本地规则降级')}
              {explanation.status === 'error' && '暂不可用'}
              {explanation.status === 'idle' && '基础计算优先展示'}
            </span>
          </div>

          {explanation.status === 'loading' && (
            <div className="skeleton" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
          )}
          {explanation.status === 'ready' && explanation.explanation && (
            <div className="ai__body">
              <p className="ai__headline">{explanation.explanation.headline}</p>
              <p className="ai__text">{explanation.explanation.benefit}</p>
              <p className="ai__text ai__text--muted">
                {explanation.explanation.opportunityCost}
              </p>
              <ul className="ai__list">
                {explanation.explanation.considerations.map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ul>
              {explanation.explanation.notice && (
                <p className="ai__notice">{explanation.explanation.notice}</p>
              )}
            </div>
          )}
          {explanation.status === 'error' && (
            <p className="ai__text ai__text--muted">
              AI 解读暂时不可用，上面的数字计算不受影响。
            </p>
          )}
          {explanation.status === 'idle' && (
            <p className="ai__text ai__text--muted">
              选好主购买对象或替代组合后，这里会补充一段解读。
            </p>
          )}
        </section>

        <ItemGrid
          onAdd={() => setTool({ kind: 'item' })}
          onEdit={(id) => setTool({ kind: 'item', itemId: id })}
          onLens={(id) => setTool({ kind: 'lens', focusId: id })}
          onDemo={() => dispatch({ type: 'loadDemo' })}
        />

        <footer className="foot">
          <span>数据只存在本机 · 刷新保留 · 无账户无数据库</span>
          <span>PARALLEL LIFE · 210 MIN BUILD</span>
        </footer>
      </main>

      <Drawer open={tool?.kind === 'battle'} title="预算大逃杀" eyebrow="TOOL 01" onClose={closeTool}>
        <BattleTool
          items={state.items}
          availableCents={available}
          currentAlternativeIds={state.alternativeIds}
          primaryItemId={state.primaryItemId}
          onCommit={(ids) => dispatch({ type: 'setAlternatives', ids })}
          onClose={closeTool}
        />
      </Drawer>

      <Drawer open={tool?.kind === 'lens'} title="价格透镜" eyebrow="TOOL 02" onClose={closeTool}>
        <PriceLens
          items={state.items}
          availableCents={available}
          focusItemId={tool?.kind === 'lens' ? tool.focusId : null}
          onUsesChange={(id, uses) => dispatch({ type: 'setUses', id, uses })}
          onClose={closeTool}
        />
      </Drawer>

      <Drawer
        open={tool?.kind === 'item'}
        title={editingItem ? '编辑商品' : '添加商品'}
        eyebrow={editingItem ? 'ITEM' : 'NEW ITEM'}
        onClose={closeTool}
      >
        <ItemEditor item={editingItem} onClose={closeTool} />
      </Drawer>
    </div>
  );
}
