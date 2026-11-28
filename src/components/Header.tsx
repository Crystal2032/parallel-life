import { useApp } from '../state/store';
import { getPersonaProfile } from '../shared/persona';

interface HeaderProps {
  onReset: () => void;
  onRetest: () => void;
}

export function Header({ onReset, onRetest }: HeaderProps) {
  const { state } = useApp();
  const profile = getPersonaProfile(state.persona);

  return (
    <header className="header">
      <div className="brand">
        <span className="brand__mark" aria-hidden="true">
          <i />
          <i />
        </span>
        <span className="brand__text">
          <strong>平行人生</strong>
          <small>PARALLEL LIFE</small>
        </span>
      </div>

      <div className="header__actions">
        {state.demoMode && <span className="tag tag--demo">演示数据</span>}

        <button className="chip" type="button" onClick={onRetest} title="重新测试消费偏好">
          <span className="chip__label">
            {profile ? `${profile.emoji} ${profile.label}` : '还没做消费测试'}
          </span>
          <span className="chip__cta">{profile ? '重测' : '去测试'}</span>
        </button>

        <button className="btn btn--ghost btn--sm" type="button" onClick={onReset}>
          重置
        </button>
      </div>
    </header>
  );
}
