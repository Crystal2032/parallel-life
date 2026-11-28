/**
 * 价格透镜 3.0 · AI 商品本质价值分析
 *
 * - 金额、占比、单次成本、反算次数全部由 core/value.ts 确定性计算。
 * - 六维参考分信息不足时不评分；AI 只补充分析文字，失败时明确标注基础模式。
 * - 商品用途/型号/已有替代品/维护成本存 B 自己的 localStorage，不改共享契约。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { analyzePurchase, estimateTotalUses } from '../../core';
import { priceLens } from '../../core/compute';
import { analyzeValue, type ItemValueInput, type ValueDimensionResult } from '../../core/value';
import { formatShare, formatYuan } from '../../shared/money';
import { personaLabel } from '../../shared/persona';
import type { PriceLensProps } from '../../shared/types';
import {
  requestLensAnalysis,
  type LensAnalysisInput,
  type LensAnalysisResult,
} from '../../services/valueEngine';
import { LatestRequestGuard } from '../../services/explanation';
import {
  getItemInsight,
  loadInsights,
  saveInsights,
  setAcceptablePerUseCents,
  updateItemInsight,
} from '../../services/insights';
import { useApp } from '../../state/store';
import { Stat } from '../Stat';
import './lens.css';

const USE_PRESETS = [10, 30, 100, 156, 300];

const estimateInputStyle = {
  width: 64,
  padding: '6px 8px',
  borderRadius: 8,
  border: '1px solid rgba(16, 16, 16, 0.14)',
  fontSize: 12,
  background: '#fff',
} as const;

function RadarChart({ dimensions }: { dimensions: ValueDimensionResult[] }) {
  const size = 236;
  const center = size / 2;
  const radius = 82;
  const angleOf = (index: number) => -Math.PI / 2 + (index * Math.PI * 2) / dimensions.length;
  const pointOf = (index: number, value: number) => {
    const angle = angleOf(index);
    return [center + Math.cos(angle) * radius * value, center + Math.sin(angle) * radius * value];
  };
  const polygonOf = (values: number[]) =>
    values.map((value, index) => pointOf(index, value).join(',')).join(' ');
  const scored = dimensions.map((dimension) => (dimension.score ?? 0));
  const missing = dimensions.filter((dimension) => dimension.score === null);

  return (
    <div className="lens3-radar">
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="六维价值雷达图">
        {[1, 2, 3, 4, 5].map((ring) => (
          <polygon
            key={ring}
            points={polygonOf(dimensions.map(() => (ring / 5) * radius))}
            fill="none"
            stroke="rgba(16, 16, 16, 0.12)"
            strokeWidth={ring === 5 ? 1.5 : 1}
          />
        ))}
        {dimensions.map((dimension, index) => {
          const [x, y] = pointOf(index, radius);
          return (
            <line
              key={dimension.id}
              x1={center}
              y1={center}
              x2={x}
              y2={y}
              stroke="rgba(16, 16, 16, 0.16)"
              strokeWidth={1}
            />
          );
        })}
        <polygon
          points={polygonOf(scored)}
          fill="rgba(255, 92, 77, 0.28)"
          stroke="var(--coral, #ff5c4d)"
          strokeWidth={2.5}
        />
        {dimensions.map((dimension, index) => {
          const [x, y] = pointOf(index, radius + 20);
          const [px, py] = pointOf(index, scored[index]);
          const anchor = Math.abs(x - center) < 4 ? 'middle' : x > center ? 'start' : 'end';
          return (
            <g key={dimension.id}>
              <circle cx={px} cy={py} r={4} fill="var(--coral, #ff5c4d)" stroke="#fff" strokeWidth={1.5} />
              <text x={x} y={y} textAnchor={anchor} dominantBaseline="middle" fontSize={10} fontWeight={700}>
                {dimension.label}
                {dimension.score === null ? '*' : ''}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="lens3-radar__note">
        {missing.length === 0
          ? '六维均有规则参考分（1–5），分数只依据你填写的信息。'
          : `有 ${missing.length} 个维度信息不足未评分（图中按 0 处理并标 *）：${missing
              .map((dimension) => dimension.label)
              .join('、')}。`}
      </p>
    </div>
  );
}

function DimensionCard({ dimension }: { dimension: ValueDimensionResult }) {
  return (
    <article className={`lens3-dim${dimension.score === null ? ' is-empty' : ''}`}>
      <header className="lens3-dim__head">
        <b>{dimension.label}</b>
        <span className={`lens3-score${dimension.score === null ? ' is-empty' : ''}`}>
          {dimension.score === null ? '未评分' : `${dimension.score}/5`}
        </span>
      </header>
      <p className="lens3-dim__basis">{dimension.basis[0]}</p>
      <dl className="lens3-meta">
        <dt>已知事实</dt>
        <dd>{dimension.knownFacts.length > 0 ? dimension.knownFacts.join('；') : '暂无'}</dd>
        <dt>不确定因素</dt>
        <dd>{dimension.uncertainties.length > 0 ? dimension.uncertainties.join('；') : '暂无'}</dd>
      </dl>
      <p className="lens3-dim__advice">建议：{dimension.advice}</p>
    </article>
  );
}

export function PriceLens({
  items,
  availableCents,
  focusItemId,
  onUsesChange,
  onClose,
}: PriceLensProps) {
  const { state } = useApp();
  const [focusId, setFocusId] = useState<string | null>(() => {
    if (focusItemId && items.some((item) => item.id === focusItemId)) return focusItemId;
    return items[0]?.id ?? null;
  });

  const item = items.find((entry) => entry.id === focusId) ?? items[0] ?? null;
  const lens = item ? priceLens(item, availableCents) : null;

  const [usesDraft, setUsesDraft] = useState(() => String(item?.expectedUses ?? 100));
  const [yearsDraft, setYearsDraft] = useState('2');
  const [weeklyDraft, setWeeklyDraft] = useState('3');

  const [insights, setInsights] = useState(() => loadInsights());
  const [acceptableDraft, setAcceptableDraft] = useState(() =>
    insights.acceptablePerUseCents === null ? '' : String(insights.acceptablePerUseCents / 100),
  );
  const [upkeepDraft, setUpkeepDraft] = useState('');

  const [aiResult, setAiResult] = useState<LensAnalysisResult | null>(null);
  const [aiPending, setAiPending] = useState(false);
  const guardRef = useRef(new LatestRequestGuard());
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setUsesDraft(String(item?.expectedUses ?? 100));
  }, [item?.id, item?.expectedUses]);

  const insight = item ? getItemInsight(insights, item.id) : null;

  useEffect(() => {
    setUpkeepDraft(insight?.annualUpkeepCents ? String(insight.annualUpkeepCents / 100) : '');
  }, [item?.id, insight?.annualUpkeepCents]);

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

  const valueInput = useMemo<ItemValueInput | null>(
    () =>
      item && insight
        ? {
            name: item.name,
            priceCents: item.priceCents,
            expectedUses: item.expectedUses,
            importance: item.importance,
            availableCents,
            goalLabel: state.goalLabel,
            persona: state.persona,
            purpose: insight.purpose,
            model: insight.model,
            existingAlternatives: insight.existingAlternatives,
            annualUpkeepCents: insight.annualUpkeepCents,
            acceptablePerUseCents: insights.acceptablePerUseCents,
            otherItemNames: alternatives.map((entry) => entry.name),
          }
        : null,
    [item, insight, availableCents, state.goalLabel, state.persona, insights.acceptablePerUseCents, alternatives],
  );

  const reference = useMemo(() => (valueInput ? analyzeValue(valueInput) : null), [valueInput]);
  const dimensions = aiResult?.dimensions ?? reference?.dimensions ?? [];

  const lensRequestInput = useMemo<LensAnalysisInput | null>(
    () =>
      item && insight
        ? {
            item: {
              id: item.id,
              name: item.name,
              priceCents: item.priceCents,
              expectedUses: item.expectedUses,
              importance: item.importance,
            },
            availableCents,
            goalLabel: state.goalLabel,
            persona: state.persona,
            acceptablePerUseCents: insights.acceptablePerUseCents,
            insight,
            otherItemNames: alternatives.map((entry) => entry.name),
          }
        : null,
    [item, insight, availableCents, state.goalLabel, state.persona, insights.acceptablePerUseCents, alternatives],
  );

  // 任一影响分析的事实变化，都让在途请求失效并清掉旧结果，避免展示过期结论。
  useEffect(() => {
    guardRef.current.invalidate();
    abortRef.current?.abort();
    abortRef.current = null;
    setAiResult(null);
    setAiPending(false);
  }, [
    item?.id,
    item?.priceCents,
    item?.expectedUses,
    item?.importance,
    insights.acceptablePerUseCents,
    insight?.purpose,
    insight?.model,
    insight?.existingAlternatives,
    insight?.annualUpkeepCents,
    state.goalLabel,
    state.persona,
    availableCents,
  ]);

  if (!item || !lens || !insight || !reference) {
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

  const patchInsight = (patch: Parameters<typeof updateItemInsight>[2]) => {
    setInsights((prev) => {
      const next = updateItemInsight(prev, item.id, patch);
      saveInsights(next);
      return next;
    });
  };

  const commitAcceptable = () => {
    const parsed = Number(acceptableDraft);
    const cents =
      acceptableDraft.trim() === '' || !Number.isFinite(parsed) || parsed <= 0
        ? null
        : Math.round(parsed * 100);
    setInsights((prev) => {
      const next = setAcceptablePerUseCents(prev, cents);
      saveInsights(next);
      return next;
    });
    setAcceptableDraft(cents === null ? '' : String(cents / 100));
  };

  const commitUpkeep = () => {
    const parsed = Number(upkeepDraft);
    const cents =
      upkeepDraft.trim() === '' || !Number.isFinite(parsed) || parsed < 0
        ? null
        : Math.round(parsed * 100);
    patchInsight({ annualUpkeepCents: cents });
    setUpkeepDraft(cents === null ? '' : String(cents / 100));
  };

  const runAiAnalysis = async () => {
    if (!lensRequestInput) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const token = guardRef.current.begin();
    setAiPending(true);
    try {
      const result = await requestLensAnalysis(lensRequestInput, { signal: controller.signal });
      if (!guardRef.current.isLatest(token)) return;
      setAiResult(result);
    } catch {
      /* 主动取消：不更新任何状态 */
    } finally {
      if (guardRef.current.isLatest(token)) setAiPending(false);
    }
  };

  const target = reference.target;
  const notice = aiResult?.notice ?? null;
  const modeLabel = aiResult
    ? aiResult.mode === 'ai'
      ? 'AI 分析'
      : '规则参考 · 未进行 AI 分析'
    : '尚未进行 AI 分析';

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

        <div className="lens3-target">
          <p className="lens3-section-title">反向计算 · 达到你的单次成本目标需要多少次</p>
          <div className="lens3-target__row">
            <label htmlFor="acceptable-per-use">可接受单次使用成本（元）</label>
            <input
              id="acceptable-per-use"
              inputMode="decimal"
              value={acceptableDraft}
              placeholder="例如 5"
              onChange={(event) => setAcceptableDraft(event.target.value)}
              onBlur={commitAcceptable}
              onKeyDown={(event) => {
                if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
              }}
            />
          </div>
          <p className="lens3-target__result">
            {target.targetUses === null
              ? '填写后才会反算，不猜测你的价格锚点。'
              : `当前单次 ${formatYuan(reference.perUseCents ?? 0)}，要达到 ${formatYuan(
                  reference.acceptablePerUseCents ?? 0,
                )}/次，至少使用 ${target.targetUses} 次；${
                  (target.extraUsesNeeded ?? 0) > 0
                    ? `按当前估计还差 ${target.extraUsesNeeded} 次。`
                    : '按当前估计已经达标。'
                }`}
          </p>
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

      <section className="lens3-block">
        <div className="lens3-block__head">
          <div>
            <h3 className="lens3-section-title">商品补充信息</h3>
            <p className="lens3-hint">
              这些信息只用于价值分析，保存在本机。留空则对应维度不评分，不会编造结论。
            </p>
          </div>
        </div>
        <div className="lens3-grid">
          <label className="lens3-field">
            <span>商品用途</span>
            <textarea
              rows={2}
              maxLength={120}
              placeholder="例如：替代通勤路上坏掉的旧耳机"
              value={insight.purpose}
              onChange={(event) => patchInsight({ purpose: event.target.value })}
            />
          </label>
          <label className="lens3-field">
            <span>具体型号（可选）</span>
            <input
              maxLength={60}
              placeholder="例如：WH-1000XM5"
              value={insight.model}
              onChange={(event) => patchInsight({ model: event.target.value })}
            />
          </label>
          <label className="lens3-field">
            <span>已拥有的替代品</span>
            <input
              maxLength={120}
              placeholder="例如：旧有线耳机；没有就填「无」"
              value={insight.existingAlternatives}
              onChange={(event) => patchInsight({ existingAlternatives: event.target.value })}
            />
          </label>
          <label className="lens3-field">
            <span>预计每年维护/耗材（元，可选）</span>
            <input
              inputMode="decimal"
              placeholder="例如：100"
              value={upkeepDraft}
              onChange={(event) => setUpkeepDraft(event.target.value)}
              onBlur={commitUpkeep}
              onKeyDown={(event) => {
                if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
              }}
            />
          </label>
        </div>
      </section>

      <section className="lens3-block">
        <div className="lens3-block__head">
          <div>
            <h3 className="lens3-section-title">六维价值雷达</h3>
            <p className="lens3-hint">
              消费 DNA：{personaLabel(state.persona)}
              {state.goalLabel ? ` · 个人目标「${state.goalLabel}」` : ' · 尚未填写个人目标'}
            </p>
          </div>
          <span className={`lens3-badge${aiResult?.mode === 'ai' ? ' is-ai' : ''}`}>{modeLabel}</span>
        </div>

        <div className="lens3-radar-wrap">
          <RadarChart dimensions={dimensions} />
          <div className="lens3-dims">
            {dimensions.map((dimension) => (
              <DimensionCard key={dimension.id} dimension={dimension} />
            ))}
          </div>
        </div>

        {reference.personaHint && <p className="lens3-persona">{reference.personaHint}</p>}

        <div className="lens3-ai">
          <button
            className="btn btn--primary"
            type="button"
            onClick={runAiAnalysis}
            disabled={aiPending}
          >
            {aiPending ? 'AI 分析中…' : 'AI 价值分析'}
          </button>
          <p className="lens3-hint">
            规则参考分是确定性计算；AI 只补充取舍解释，不改变金额，也不会编造市场价与参数。
          </p>
        </div>

        {notice && <p className="tool-warn">{notice}</p>}

        {aiResult ? (
          <div className="lens3-narrative">
            <article className="lens3-narr-card">
              <b>它真正能解决的问题</b>
              <p>{aiResult.realProblem}</p>
            </article>
            <article className="lens3-narr-card">
              <b>可能被高估的价值</b>
              <p>{aiResult.overestimatedValue}</p>
            </article>
            <article className="lens3-narr-card">
              <b>重复消费风险</b>
              <p>{aiResult.repeatPurchaseRisk}</p>
            </article>
            <article className="lens3-narr-card">
              <b>更合理的购买条件</b>
              <ul>
                {aiResult.betterConditions.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </article>
            <article className="lens3-narr-card">
              <b>值得考虑的替代方案</b>
              <ul>
                {aiResult.alternatives.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </article>
            <article className="lens3-narr-card is-question">
              <b>最后问自己</b>
              <p>{aiResult.reflectionQuestion}</p>
            </article>
          </div>
        ) : (
          <p className="lens3-hint">
            尚未进行 AI 分析；以上六维为规则参考分。点击「AI 价值分析」获取个性化取舍解释。
          </p>
        )}
      </section>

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
