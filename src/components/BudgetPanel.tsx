import { useEffect, useState } from 'react';
import { getAvailableCents } from '../core/compute';
import { centsToInput, formatYuan, parseYuanToCents } from '../shared/money';
import { useApp } from '../state/store';

interface MoneyFieldProps {
  label: string;
  hint?: string;
  cents: number;
  onChange: (cents: number) => void;
}

function MoneyField({ label, hint, cents, onChange }: MoneyFieldProps) {
  const [draft, setDraft] = useState(() => centsToInput(cents));

  useEffect(() => {
    setDraft(centsToInput(cents));
  }, [cents]);

  const commit = () => {
    const parsed = parseYuanToCents(draft);
    if (parsed === null) {
      setDraft(centsToInput(cents));
      return;
    }
    onChange(parsed);
  };

  return (
    <label className="money-field">
      <span className="money-field__label">
        {label}
        {hint && <em>{hint}</em>}
      </span>
      <span className="money-field__control">
        <b aria-hidden="true">¥</b>
        <input
          inputMode="decimal"
          value={draft}
          placeholder="0"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
          }}
        />
      </span>
    </label>
  );
}

export function BudgetPanel() {
  const { state, dispatch } = useApp();
  const available = getAvailableCents(state.budgetCents, state.reserveCents);

  return (
    <section className="budget" aria-label="预算设置">
      <div className="budget__main">
        <p className="budget__label">可动用预算</p>
        <p className="budget__value">{formatYuan(available)}</p>
        <p className="budget__hint">
          总预算 {formatYuan(state.budgetCents)} − 预留 {formatYuan(state.reserveCents)}
        </p>
      </div>

      <div className="budget__fields">
        <MoneyField
          label="总预算"
          hint="全部可分配的钱"
          cents={state.budgetCents}
          onChange={(cents) => dispatch({ type: 'setBudget', cents })}
        />
        <MoneyField
          label="预留金额"
          hint="不参与本次决策"
          cents={state.reserveCents}
          onChange={(cents) => dispatch({ type: 'setReserve', cents })}
        />

        <label className="money-field money-field--goal">
          <span className="money-field__label">
            目标
            <em>可选，给这笔钱一个名字</em>
          </span>
          <input
            className="goal-input"
            value={state.goalLabel}
            maxLength={24}
            placeholder="比如：换一台电脑"
            onChange={(event) => dispatch({ type: 'setGoal', value: event.target.value })}
          />
        </label>
      </div>

      {available === 0 && (
        <p className="budget__warn">预留已占满总预算，先把预留调低一点，才能开始比较。</p>
      )}
    </section>
  );
}
