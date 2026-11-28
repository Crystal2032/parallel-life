import { useState } from 'react';
import { createId } from '../shared/ids';
import { centsToInput, parseYuanToCents } from '../shared/money';
import type { Importance, Item } from '../shared/types';
import { MAX_ITEMS } from '../shared/types';
import { useApp } from '../state/store';

const EMOJIS = ['🛍️', '🎧', '⌨️', '📱', '💻', '⌚', '👟', '☕', '🎮', '📷', '🎒', '📺'];
const IMPORTANCE_LABELS = ['随手', '一般', '想要', '很重要', '非它不可'];

interface ItemEditorProps {
  item: Item | null;
  onClose: () => void;
}

export function ItemEditor({ item, onClose }: ItemEditorProps) {
  const { state, dispatch } = useApp();
  const [name, setName] = useState(item?.name ?? '');
  const [price, setPrice] = useState(item ? centsToInput(item.priceCents) : '');
  const [importance, setImportance] = useState<Importance>(item?.importance ?? 3);
  const [uses, setUses] = useState(String(item?.expectedUses ?? 100));
  const [emoji, setEmoji] = useState(item?.emoji ?? '🛍️');
  const [error, setError] = useState('');

  const adding = item === null;
  const isFull = adding && state.items.length >= MAX_ITEMS;
  const priceCents = parseYuanToCents(price);
  const usesNumber = Math.floor(Number(uses));
  const valid =
    name.trim().length > 0 &&
    priceCents !== null &&
    priceCents > 0 &&
    Number.isFinite(usesNumber) &&
    usesNumber >= 1 &&
    !isFull;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid || priceCents === null) {
      setError('请填写商品名称、大于 0 的价格和至少 1 次的使用次数。');
      return;
    }
    if (adding) {
      dispatch({
        type: 'addItem',
        item: {
          id: createId(),
          name: name.trim(),
          priceCents,
          importance,
          expectedUses: usesNumber,
          emoji,
        },
      });
    } else {
      dispatch({
        type: 'updateItem',
        id: item.id,
        patch: { name: name.trim(), priceCents, importance, expectedUses: usesNumber, emoji },
      });
    }
    onClose();
  };

  const handleDelete = () => {
    if (!item) return;
    if (!window.confirm(`从清单里删除「${item.name}」？`)) return;
    dispatch({ type: 'removeItem', id: item.id });
    onClose();
  };

  return (
    <form className="editor" onSubmit={handleSubmit}>
      <p className="tool-lede">
        {adding ? '把正在犹豫的东西放进来，最多 6 件。' : '调整后会实时更新所有情景。'}
      </p>

      {isFull && <p className="tool-warn">清单已满 6 件，先删除一件再添加。</p>}

      <div className="emoji-row" role="group" aria-label="选择图标">
        {EMOJIS.map((value) => (
          <button
            key={value}
            type="button"
            className={`emoji-option${emoji === value ? ' is-on' : ''}`}
            onClick={() => setEmoji(value)}
            aria-pressed={emoji === value}
          >
            {value}
          </button>
        ))}
      </div>

      <label className="field">
        <span>商品名称</span>
        <input
          value={name}
          maxLength={40}
          placeholder="比如：降噪耳机"
          onChange={(event) => setName(event.target.value)}
          autoFocus
        />
      </label>

      <div className="field-row">
        <label className="field">
          <span>价格（元）</span>
          <input
            inputMode="decimal"
            value={price}
            placeholder="0"
            onChange={(event) => setPrice(event.target.value)}
          />
        </label>
        <label className="field">
          <span>预计使用次数</span>
          <input
            inputMode="numeric"
            value={uses}
            placeholder="100"
            onChange={(event) => setUses(event.target.value)}
          />
        </label>
      </div>

      <div className="field">
        <span>重要度</span>
        <div className="importance" role="group" aria-label="重要度">
          {IMPORTANCE_LABELS.map((label, index) => {
            const value = (index + 1) as Importance;
            return (
              <button
                key={value}
                type="button"
                className={`importance__item${importance === value ? ' is-on' : ''}`}
                onClick={() => setImportance(value)}
                aria-pressed={importance === value}
              >
                <b>{value}</b>
                <em>{label}</em>
              </button>
            );
          })}
        </div>
      </div>

      {error && <p className="tool-warn">{error}</p>}

      <div className="tool-foot">
        <button className="btn btn--primary" type="submit" disabled={!valid}>
          {adding ? '加入清单' : '保存修改'}
        </button>
        {item && (
          <button className="btn btn--danger btn--sm" type="button" onClick={handleDelete}>
            删除
          </button>
        )}
        <button className="btn btn--ghost btn--sm" type="button" onClick={onClose}>
          取消
        </button>
      </div>
    </form>
  );
}
