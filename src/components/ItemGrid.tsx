import { getAvailableCents, priceLens } from '../core/compute';
import { formatYuan } from '../shared/money';
import { MAX_ITEMS } from '../shared/types';
import { useApp } from '../state/store';

interface ItemGridProps {
  onAdd: () => void;
  onEdit: (id: string) => void;
  onLens: (id: string) => void;
  onDemo: () => void;
}

export function ItemGrid({ onAdd, onEdit, onLens, onDemo }: ItemGridProps) {
  const { state, dispatch } = useApp();
  const available = getAvailableCents(state.budgetCents, state.reserveCents);
  const full = state.items.length >= MAX_ITEMS;

  return (
    <section className="items" id="items" aria-label="购物清单">
      <div className="section-head">
        <div>
          <h2 className="section-title">购物清单</h2>
          <p className="section-sub">
            {state.items.length} / {MAX_ITEMS} 件 · 选一件作为主购买对象
          </p>
        </div>
        <button className="btn btn--primary btn--sm" type="button" onClick={onAdd} disabled={full}>
          {full ? '已达 6 件上限' : '添加商品'}
        </button>
      </div>

      {state.items.length === 0 ? (
        <div className="empty empty--items">
          <p className="empty__title">清单还是空的</p>
          <p className="empty__body">先放几件正在犹豫的东西，最多 6 件。</p>
          <div className="empty__actions">
            <button className="btn btn--primary" type="button" onClick={onAdd}>
              添加第一件
            </button>
            <button className="btn btn--ghost" type="button" onClick={onDemo}>
              载入演示数据
            </button>
          </div>
        </div>
      ) : (
        <div className="item-grid">
          {state.items.map((item) => {
            const isPrimary = item.id === state.primaryItemId;
            const lens = priceLens(item, available);
            return (
              <article key={item.id} className={`item-card${isPrimary ? ' is-primary' : ''}`}>
                <div className="item-card__top">
                  <span className="item-card__emoji" aria-hidden="true">
                    {item.emoji || '🛍️'}
                  </span>
                  {isPrimary && <span className="tag tag--primary">主购买</span>}
                </div>

                <h3 className="item-card__name">{item.name}</h3>
                <p className="item-card__price">{formatYuan(item.priceCents)}</p>

                <div className="item-card__meta">
                  <span className="dots" aria-label={`重要度 ${item.importance} / 5`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <i key={n} className={n <= item.importance ? 'is-on' : ''} />
                    ))}
                  </span>
                  <span>预计 {item.expectedUses} 次</span>
                  <span>每次 {formatYuan(lens.costPerUseCents)}</span>
                </div>

                <div className="item-card__actions">
                  {!isPrimary && (
                    <button
                      className="btn btn--yellow btn--sm"
                      type="button"
                      onClick={() => dispatch({ type: 'setPrimary', id: item.id })}
                    >
                      设为主购买
                    </button>
                  )}
                  <button className="btn btn--ghost btn--sm" type="button" onClick={() => onLens(item.id)}>
                    价格透镜
                  </button>
                  <button className="btn btn--ghost btn--sm" type="button" onClick={() => onEdit(item.id)}>
                    编辑
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
