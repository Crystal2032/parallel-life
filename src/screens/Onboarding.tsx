import { useState } from 'react';
import {
  PERSONA_QUESTIONS,
  getPersonaProfile,
  scorePersona,
} from '../shared/persona';
import type { PersonaTag } from '../shared/types';
import { useApp } from '../state/store';

export function Onboarding() {
  const { state, dispatch } = useApp();
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Array<string | null>>(() =>
    PERSONA_QUESTIONS.map(() => null),
  );
  const [result, setResult] = useState<PersonaTag | null>(null);

  const question = PERSONA_QUESTIONS[step];
  const profile = getPersonaProfile(result);

  const choose = (optionId: string) => {
    const next = answers.slice();
    next[step] = optionId;
    setAnswers(next);
    if (step === PERSONA_QUESTIONS.length - 1) {
      setResult(scorePersona(next));
    } else {
      setStep(step + 1);
    }
  };

  const retake = () => {
    setStep(0);
    setAnswers(PERSONA_QUESTIONS.map(() => null));
    setResult(null);
  };

  if (result && profile) {
    return (
      <main className="ob">
        <div className="ob__top">
          <div className="brand brand--sm">
            <span className="brand__mark" aria-hidden="true">
              <i />
              <i />
            </span>
            <span className="brand__text">
              <strong>平行人生</strong>
              <small>PARALLEL LIFE</small>
            </span>
          </div>
          <span className="tag tag--ink">测试完成</span>
        </div>

        <section className="ob__result">
          <p className="ob__caption">你的消费偏好</p>
          <div className="ob__emoji" aria-hidden="true">
            {profile.emoji}
          </div>
          <h1 className="ob__result-title">{profile.label}</h1>
          <p className="ob__headline">{profile.headline}</p>
          <p className="ob__lens">{profile.moneyLens}</p>
          <p className="ob__note">测试只影响表达方式，不会改变任何金额计算。</p>

          <div className="ob__actions">
            <button
              className="btn btn--primary btn--lg"
              type="button"
              onClick={() => dispatch({ type: 'setPersona', persona: result })}
            >
              进入平行人生
            </button>
            <button className="btn btn--ghost btn--sm" type="button" onClick={retake}>
              重新作答
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="ob">
      <div className="ob__top">
        <div className="brand brand--sm">
          <span className="brand__mark" aria-hidden="true">
            <i />
            <i />
          </span>
          <span className="brand__text">
            <strong>平行人生</strong>
            <small>PARALLEL LIFE</small>
          </span>
        </div>
        <button className="ob__skip" type="button" onClick={() => dispatch({ type: 'skipOnboarding' })}>
          跳过测试
        </button>
      </div>

      <div className="ob__progress" aria-hidden="true">
        {PERSONA_QUESTIONS.map((entry, index) => (
          <span
            key={entry.id}
            className={index < step ? 'is-done' : index === step ? 'is-current' : ''}
          />
        ))}
      </div>

      <section className="ob__body" key={step}>
        <p className="ob__caption">
          0{step + 1} / 0{PERSONA_QUESTIONS.length} · {question.caption}
        </p>
        <h1 className="ob__question">{question.prompt}</h1>

        <div className="ob__options">
          {question.options.map((option, index) => {
            const active = answers[step] === option.id;
            return (
              <button
                key={option.id}
                type="button"
                className={`ob__option${active ? ' is-active' : ''}`}
                onClick={() => choose(option.id)}
              >
                <span className="ob__letter">{index === 0 ? 'A' : 'B'}</span>
                <span className="ob__option-text">
                  <b>{option.label}</b>
                  <em>{option.hint}</em>
                </span>
                <span className="ob__arrow" aria-hidden="true">
                  →
                </span>
              </button>
            );
          })}
        </div>

        <div className="ob__footer">
          <button
            className="btn btn--ghost btn--sm"
            type="button"
            onClick={() => setStep(Math.max(0, step - 1))}
            disabled={step === 0}
          >
            上一题
          </button>
          <span className="ob__footer-hint">
            {state.persona ? '重测只影响表达，不影响已有清单' : '没有标准答案，凭直觉选'}
          </span>
        </div>
      </section>
    </main>
  );
}
