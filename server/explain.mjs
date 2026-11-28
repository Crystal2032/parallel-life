/**
 * AI 解读接口运行时适配层（Node / 无 TS 构建）
 * 逻辑与 src/services/explainHandler.ts 保持一致：
 * - 金额一律在服务端按整数分重算，模型只生成文字
 * - 无密钥 / 超时 / 上游错误 / 非 JSON / 缺字段 → 基础模式 + notice
 */

const MAX_ITEMS = 20;
const MAX_NAME_LENGTH = 40;
const MAX_NOTE_LENGTH = 200;
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_TIMEOUT_MS = 7000;

const NOTICE_TEXT = {
  AI_NOT_CONFIGURED: '服务端未配置 AI 密钥，当前为基础模式解释（金额由本地规则计算）。',
  TIMEOUT: 'AI 解释请求超时，已返回基础模式解释，金额未受影响。',
  UPSTREAM_ERROR: 'AI 服务暂时不可用，已返回基础模式解释。',
  INVALID_RESPONSE: 'AI 返回内容无法解析，已返回基础模式解释。',
  INVALID_REQUEST: '请求参数不合法，已返回基础模式解释。',
};

const SYSTEM_PROMPT = [
  '你是「平行人生」的消费决策解释助手。',
  '系统已经算好了所有金额，你只能引用它们，禁止重新计算、四舍五入、换算单位或改写任何数字。',
  '只输出简体中文，语气简短、具体，不评判用户，不做财务健康评分，不给投资建议。',
  '严格输出 JSON：{"headline": string(不超过18字), "benefit": string(不超过60字), "opportunityCost": string(不超过60字), "considerations": string[](2到3条，每条不超过50字), "paths": [{"id": "keep-all"|"recommended"|"defer", "value": string, "tradeoff": string, "budgetImpact": string, "goalLink": string, "question": string}] (必须恰好三条，id 与输入一致)}。',
  'benefit 说明这套情景能得到什么；opportunityCost 说明因此放弃或占用了什么；considerations 给可执行的核对事项。',
  'paths 分别为「全部保留 / 预算内推荐 / 暂不购买」三条平行人生路径：value 说明当前选择的价值，tradeoff 说明放弃的已知选择，budgetImpact 说明预算影响，goalLink 说明与用户目标的关系（未填写时明确说明未填写），question 提一个值得进一步考虑的问题。',
  '禁止编造商品价格、收入、用户经历、使用频率或未来回报；没有依据的财务健康评分一律不要输出；不要根据偏好人格推断收入。',
].join('\n');

function safeCents(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(number);
}

function formatCents(cents) {
  const value = safeCents(cents) / 100;
  const sign = value < 0 ? '-' : '';
  return `${sign}¥${Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatRatio(ratio) {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(1)}%`;
}

function safeRatio(part, whole) {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return part / whole;
}

function computeDisposableCents(budgetCents, reserveCents = 0) {
  return Math.max(0, safeCents(budgetCents) - Math.max(0, safeCents(reserveCents)));
}

function summarizeScenario({ items, budgetCents, reserveCents = 0 }) {
  const disposableCents = computeDisposableCents(budgetCents, reserveCents);
  const spendCents = items.reduce((sum, item) => sum + Math.max(0, safeCents(item.priceCents)), 0);
  const balanceCents = disposableCents - spendCents;
  const overspendCents = Math.max(0, -balanceCents);
  return {
    disposableCents,
    spendCents,
    balanceCents,
    overspendCents,
    budgetShare: safeRatio(spendCents, disposableCents),
    itemCount: items.length,
    isEmpty: items.length === 0,
    isOverBudget: overspendCents > 0,
  };
}

function isRecord(value) {
  return typeof value === 'object' && value !== null;
}

/** 在可动用预算内枚举组合：支出最大者优先；>10 件时退化为确定性贪心。 */
function recommendSubset(items, disposable) {
  if (disposable <= 0 || items.length === 0) return [];

  if (items.length <= 10) {
    let best = null;
    let bestSpend = -1;
    const total = 1 << items.length;
    for (let mask = 1; mask < total; mask += 1) {
      const subset = items.filter((_, index) => (mask & (1 << index)) !== 0);
      const spend = subset.reduce((sum, item) => sum + Math.max(0, safeCents(item.priceCents)), 0);
      if (spend > 0 && spend <= disposable && spend > bestSpend) {
        best = subset;
        bestSpend = spend;
      }
    }
    return best ?? [];
  }

  const sorted = [...items].sort((a, b) => b.priceCents - a.priceCents);
  const kept = [];
  let spend = 0;
  for (const item of sorted) {
    if (spend + item.priceCents <= disposable) {
      kept.push(item);
      spend += item.priceCents;
    }
  }
  return kept;
}

function extractGoal(note) {
  if (typeof note !== 'string') return '';
  const match = note.match(/目标：([^；]+)/);
  return match ? match[1].trim() : '';
}

/** 三条平行人生路径：结构、金额与取舍全部由服务端规则计算。 */
function buildCorePaths(payload, summary) {
  const reserveCents = payload.reserveCents ?? 0;
  const disposable = computeDisposableCents(payload.budgetCents, reserveCents);
  const all = payload.keptItems;
  const recommended = recommendSubset(all, disposable);
  const recSummary = summarizeScenario({ items: recommended, budgetCents: payload.budgetCents, reserveCents });
  const dropped = all.filter((item) => !recommended.some((entry) => entry.id === item.id));
  const names = (list) => list.map((item) => item.name).join('、');
  const goal = extractGoal(payload.note);
  const goalLink = (target) =>
    goal
      ? `你填写的目标是「${goal}」；该路径占用可动用预算的 ${formatRatio(
          safeRatio(target.spendCents, target.disposableCents),
        )}，请确认是否仍为目标留出余量。`
      : '尚未填写个人目标；补充目标后可评估这笔支出与目标的关系。';

  return [
    {
      id: 'keep-all',
      label: '全部保留',
      keptIds: all.map((item) => item.id),
      keptItemNames: all.map((item) => item.name),
      value: all.length > 0 ? `一次拿到 ${all.length} 件商品：${names(all)}。` : '当前没有候选商品。',
      tradeoff: '放弃其他未选情景，并把当前可动用预算全部投入这套组合。',
      budgetImpact: summary.isOverBudget
        ? `超支 ${formatCents(summary.overspendCents)}，需要从保留金或其他支出中补足。`
        : `购买后剩余 ${formatCents(summary.balanceCents)}。`,
      goalLink: goalLink(summary),
      question: '这些商品里，哪一件最容易被现有物品替代？',
      spendCents: summary.spendCents,
      balanceCents: summary.balanceCents,
    },
    {
      id: 'recommended',
      label: recommended.length > 0 ? '预算内推荐' : '核心优先',
      keptIds: recommended.map((item) => item.id),
      keptItemNames: recommended.map((item) => item.name),
      value:
        recommended.length > 0
          ? `在可动用预算内保住 ${recommended.length} 件：${names(recommended)}。`
          : '可动用预算为 0，暂时无法组合商品。',
      tradeoff: dropped.length > 0 ? `放弃：${names(dropped)}。` : '没有需要淘汰的商品，取舍空间主要在使用频率上。',
      budgetImpact: recSummary.isOverBudget
        ? `仍超支 ${formatCents(recSummary.overspendCents)}。`
        : `购买后剩余 ${formatCents(recSummary.balanceCents)}，可留作缓冲。`,
      goalLink: goalLink(recSummary),
      question: '被淘汰的商品，能否用已有物品或更低成本的替代品满足？',
      spendCents: recSummary.spendCents,
      balanceCents: recSummary.balanceCents,
    },
    {
      id: 'defer',
      label: '暂不购买',
      keptIds: [],
      keptItemNames: [],
      value: `保留 ${formatCents(disposable)} 可动用预算，延后决策。`,
      tradeoff: all.length > 0 ? `放弃：${names(all)}（当前合计 ${formatCents(summary.spendCents)}）。` : '暂无商品可放弃。',
      budgetImpact: '支出 ¥0.00，可动用预算全额保留。',
      goalLink: goalLink({ spendCents: 0, disposableCents: disposable }),
      question: '如果一周后再决定，你还会选同样的商品吗？',
      spendCents: 0,
      balanceCents: disposable,
    },
  ];
}

function readPathText(value, maxLength) {
  return readText(value, maxLength);
}

/** 模型只提供文字；结构、金额与商品来自 buildCorePaths。 */
function mergePathTexts(corePaths, modelPaths) {
  if (!Array.isArray(modelPaths)) return null;
  const byId = new Map();
  for (const raw of modelPaths) {
    if (!isRecord(raw) || typeof raw.id !== 'string') return null;
    byId.set(raw.id, raw);
  }
  const merged = [];
  for (const core of corePaths) {
    const raw = byId.get(core.id);
    if (!raw) return null;
    const value = readPathText(raw.value, 300);
    const tradeoff = readPathText(raw.tradeoff, 300);
    const budgetImpact = readPathText(raw.budgetImpact, 300);
    const goalLink = readPathText(raw.goalLink, 300);
    const question = readPathText(raw.question, 200);
    if (!value || !tradeoff || !budgetImpact || !goalLink || !question) return null;
    merged.push({ ...core, value, tradeoff, budgetImpact, goalLink, question });
  }
  return merged;
}

function createRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 严格校验：金额必须是整数分、非负；条数有上限 */
export function normalizePayload(value) {
  if (!isRecord(value)) return null;

  const budgetCents = value.budgetCents;
  const reserveCents = value.reserveCents ?? 0;
  const keptItems = value.keptItems;

  if (typeof budgetCents !== 'number' || !Number.isSafeInteger(budgetCents) || budgetCents < 0) {
    return null;
  }
  if (typeof reserveCents !== 'number' || !Number.isSafeInteger(reserveCents) || reserveCents < 0) {
    return null;
  }
  if (!Array.isArray(keptItems) || keptItems.length > MAX_ITEMS) return null;

  const items = [];
  for (const raw of keptItems) {
    if (!isRecord(raw)) return null;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const priceCents = raw.priceCents;
    if (!id || !name || name.length > MAX_NAME_LENGTH) return null;
    if (typeof priceCents !== 'number' || !Number.isSafeInteger(priceCents) || priceCents < 0) {
      return null;
    }
    items.push({ id, name, priceCents });
  }

  const note = typeof value.note === 'string' ? value.note.trim().slice(0, MAX_NOTE_LENGTH) : undefined;
  const requestId =
    typeof value.requestId === 'string' && value.requestId.trim()
      ? value.requestId.trim()
      : createRequestId();

  return { requestId, budgetCents, reserveCents, keptItems: items, note };
}

export function buildBasicExplanation(payload, reason = 'UPSTREAM_ERROR', summaryOverride) {
  const summary =
    summaryOverride ??
    summarizeScenario({
      items: payload.keptItems,
      budgetCents: payload.budgetCents,
      reserveCents: payload.reserveCents ?? 0,
    });

  const names = payload.keptItems.map((item) => item.name).filter(Boolean);
  const share = formatRatio(safeRatio(summary.spendCents, summary.disposableCents));

  const headline = summary.isEmpty
    ? '基础模式：还没有选中商品'
    : summary.isOverBudget
      ? `基础模式：超出预算 ${formatCents(summary.overspendCents)}`
      : `基础模式：预计剩余 ${formatCents(summary.balanceCents)}`;

  const benefit = summary.isEmpty
    ? '先选择想要保留的商品，这里会解释你能得到什么。'
    : `这套情景包含 ${names.length} 件商品：${names.join('、')}。`;

  const opportunityCost = summary.isOverBudget
    ? `支出占到可动用预算的 ${share}，超出部分需要从保留金或其他支出中补足。`
    : summary.isEmpty
      ? `可动用预算为 ${formatCents(summary.disposableCents)}，尚未产生支出。`
      : `支出占到可动用预算的 ${share}，购买后余额为 ${formatCents(summary.balanceCents)}，这笔钱将不能再用于其他情景。`;

  const considerations = [
    '金额均由本地整数分规则计算，AI 只负责文字解释，不参与改价。',
    summary.isOverBudget
      ? '超支时优先淘汰使用频率最低的商品，再考虑动用保留金。'
      : '下单前再确认一次使用频率，避免为低频商品支付高价。',
    `保留金 ${formatCents(Math.max(0, safeCents(payload.reserveCents ?? 0)))} 不计入可动用预算。`,
  ];

  return {
    mode: 'basic',
    requestId: payload.requestId,
    headline,
    benefit,
    opportunityCost,
    considerations,
    summary,
    paths: buildCorePaths(payload, summary),
    notice: NOTICE_TEXT[reason],
  };
}

function buildFacts(payload, summary) {
  return {
    items: payload.keptItems.map((item) => ({ 名称: item.name, 价格: formatCents(item.priceCents) })),
    可动用预算: formatCents(summary.disposableCents),
    情景支出: formatCents(summary.spendCents),
    情景余额: formatCents(summary.balanceCents),
    超支缺口: formatCents(summary.overspendCents),
    预算占比: formatRatio(safeRatio(summary.spendCents, summary.disposableCents)),
    用户优先级: payload.note ?? '未填写',
    平行路径: buildCorePaths(payload, summary).map((path) => ({
      id: path.id,
      标签: path.label,
      商品: path.keptItemNames,
      支出: formatCents(path.spendCents),
      余额: formatCents(path.balanceCents),
    })),
  };
}

function readText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}

function parseModelContent(content, payload, summary) {
  const cleaned = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return 'INVALID_RESPONSE';
  }
  if (!isRecord(parsed)) return 'INVALID_RESPONSE';

  const headline = readText(parsed.headline, 80);
  const benefit = readText(parsed.benefit, 300);
  const opportunityCost = readText(parsed.opportunityCost, 300);
  if (!headline || !benefit || !opportunityCost) return 'INVALID_RESPONSE';

  if (!Array.isArray(parsed.considerations)) return 'INVALID_RESPONSE';
  const considerations = parsed.considerations
    .map((entry) => readText(entry, 200))
    .filter(Boolean)
    .slice(0, 4);
  if (considerations.length === 0) return 'INVALID_RESPONSE';

  const paths = mergePathTexts(buildCorePaths(payload, summary), parsed.paths);
  if (!paths) return 'INVALID_RESPONSE';

  return {
    mode: 'ai',
    requestId: payload.requestId,
    headline,
    benefit,
    opportunityCost,
    considerations,
    summary,
    paths,
    notice: null,
  };
}

async function requestModelExplanation(payload, summary, env) {
  const controller = new AbortController();
  const timeoutMs = Math.min(15000, Math.max(500, Number(env.AI_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS));
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const baseUrl = (env.AI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.AI_MODEL?.trim() || DEFAULT_MODEL,
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(buildFacts(payload, summary)) },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) return 'UPSTREAM_ERROR';

    const data = await response.json();
    if (!isRecord(data) || !Array.isArray(data.choices) || data.choices.length === 0) {
      return 'INVALID_RESPONSE';
    }
    const first = data.choices[0];
    if (!isRecord(first) || !isRecord(first.message) || typeof first.message.content !== 'string') {
      return 'INVALID_RESPONSE';
    }
    return parseModelContent(first.message.content, payload, summary);
  } catch (error) {
    const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
    return name === 'AbortError' ? 'TIMEOUT' : 'UPSTREAM_ERROR';
  } finally {
    clearTimeout(timer);
  }
}

/* ======================================================================== */
/* 3.0：价格透镜六维分析（kind = 'lens'）                                    */
/* 金额、预算、规则参考分全部由服务端确定性计算；模型只生成分析文字。        */
/* ======================================================================== */

const LENS_DIMENSIONS = [
  { id: 'practicality', label: '实用性' },
  { id: 'costPerformance', label: '性价比' },
  { id: 'useValue', label: '使用价值' },
  { id: 'irreplaceability', label: '不可替代性' },
  { id: 'goalFit', label: '目标匹配度' },
  { id: 'holdingCost', label: '长期持有成本' },
];
const LENS_DIMENSION_IDS = new Set(LENS_DIMENSIONS.map((dimension) => dimension.id));
const PERSONA_TAGS = new Set([
  'value_hunter',
  'experience_seeker',
  'impulse_spark',
  'steady_planner',
  'essence_purist',
]);

/** 3.0 分析接口的降级文案：必须明确写出「未进行 AI 分析」。 */
const ANALYSIS_NOTICE_TEXT = {
  AI_NOT_CONFIGURED: '服务端未配置 AI 密钥，当前为规则参考结果（未进行 AI 分析）。',
  TIMEOUT: 'AI 分析请求超时，已保留规则参考结果（未进行 AI 分析）。',
  UPSTREAM_ERROR: 'AI 服务暂时不可用，已保留规则参考结果（未进行 AI 分析）。',
  INVALID_RESPONSE: 'AI 返回内容不符合约定结构，已保留规则参考结果（未进行 AI 分析）。',
};

const LENS_SYSTEM_PROMPT = [
  '你是「平行人生」的商品本质价值分析助手，只做消费决策分析，不提供投资建议。',
  '服务端已经用确定性规则算好金额与参考分，你只能引用，禁止重新计算、换算单位或改写数字。',
  '禁止编造竞品价格、市场均价、商品参数、评测结论与产品质量；信息不足时必须承认不确定。',
  '只输出简体中文，语气具体、简短，不评判用户。',
  '严格输出 JSON：{"dimensions":[{"id":"practicality|costPerformance|useValue|irreplaceability|goalFit|holdingCost","score":1到5的整数或null,"basis":[string],"knownFacts":[string],"uncertainties":[string],"advice":string}](恰好6条，id不重复), "realProblem":string, "overestimatedValue":string, "repeatPurchaseRisk":string, "betterConditions":[string](1到4条), "alternatives":[string](0到4条), "reflectionQuestion":string}。',
  '每个维度的 basis 说明评分依据（1到3条）；knownFacts 只列输入中出现的事实；uncertainties 说明信息缺口；advice 给出可执行的改善决策建议。',
  'score 必须能被输入事实支持；没有依据时输出 null 并在 uncertainties 写明缺什么，绝不随机给分。',
  'realProblem 说明商品真正能解决的问题；overestimatedValue 说明可能被高估的价值；repeatPurchaseRisk 说明重复消费风险；betterConditions 说明更合理的购买条件；alternatives 只允许引用输入中出现的替代品，不得编造型号或价格；reflectionQuestion 提一个最终反思问题。',
].join('\n');

function readLimitedText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function readOptionalCents(value) {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return { ok: false };
  return { ok: true, value };
}

function extractGoalTokens(goal) {
  const text = readLimitedText(goal, 40);
  if (!text) return [];
  const segments = text.split(/[\s,，、;；/|·.。!！?？:：()（）]+/).filter(Boolean);
  const tokens = new Set();
  for (const segment of segments) {
    if (segment.length >= 2 && segment.length <= 3) tokens.add(segment);
    if (segment.length >= 4) {
      for (let index = 0; index + 2 <= segment.length && tokens.size < 16; index += 1) {
        tokens.add(segment.slice(index, index + 2));
      }
      if (segment.length <= 8) tokens.add(segment);
    }
  }
  return [...tokens].slice(0, 16);
}

function clampScore(value) {
  return Math.min(5, Math.max(1, Math.round(value)));
}

export function normalizeLensPayload(value) {
  if (!isRecord(value)) return null;
  const availableCents = value.availableCents;
  if (typeof availableCents !== 'number' || !Number.isSafeInteger(availableCents) || availableCents < 0) {
    return null;
  }

  const rawItem = value.item;
  if (!isRecord(rawItem)) return null;
  const id = readLimitedText(rawItem.id, 64);
  const name = readLimitedText(rawItem.name, 40);
  const priceCents = rawItem.priceCents;
  const expectedUses = rawItem.expectedUses;
  const importance = rawItem.importance;
  if (!id || !name) return null;
  if (typeof priceCents !== 'number' || !Number.isSafeInteger(priceCents) || priceCents < 0) return null;
  if (
    typeof expectedUses !== 'number' ||
    !Number.isSafeInteger(expectedUses) ||
    expectedUses < 1 ||
    expectedUses > 1_000_000
  ) {
    return null;
  }
  if (!Number.isInteger(importance) || importance < 1 || importance > 5) return null;

  const rawInsight = isRecord(value.insight) ? value.insight : {};
  const acceptable = readOptionalCents(rawInsight.acceptablePerUseCents);
  const upkeep = readOptionalCents(rawInsight.annualUpkeepCents);
  if (!acceptable.ok || !upkeep.ok) return null;

  const persona =
    typeof value.persona === 'string' && PERSONA_TAGS.has(value.persona) ? value.persona : null;

  return {
    requestId: readLimitedText(value.requestId, 80) || createRequestId(),
    availableCents,
    item: { id, name, priceCents, expectedUses, importance },
    insight: {
      purpose: readLimitedText(rawInsight.purpose, 120),
      model: readLimitedText(rawInsight.model, 60),
      existingAlternatives: readLimitedText(rawInsight.existingAlternatives, 120),
      acceptablePerUseCents: acceptable.value,
      annualUpkeepCents: upkeep.value,
    },
    goalLabel: readLimitedText(value.goalLabel, 40),
    persona,
  };
}

function buildLensReference(payload) {
  const { item, insight, availableCents, goalLabel } = payload;
  const perUseCents = Math.round(item.priceCents / item.expectedUses);
  const targetUses =
    insight.acceptablePerUseCents !== null && insight.acceptablePerUseCents > 0
      ? Math.ceil(item.priceCents / insight.acceptablePerUseCents)
      : null;
  const dimensions = [];

  // 实用性
  if (!insight.purpose) {
    dimensions.push({
      id: 'practicality',
      score: null,
      basis: ['未填写商品用途，无法判断它解决的具体问题'],
      knownFacts: [`价格 ${formatCents(item.priceCents)}`, `重要性 ${item.importance}/5`],
      uncertainties: ['缺少用途描述：不知道它替代什么、在什么场景使用'],
      advice: '补充一句用途（例如「替代通勤路上坏掉的旧耳机」），再查看参考分。',
    });
  } else {
    let score = 2;
    if (item.importance >= 4) score += 2;
    else if (item.importance === 3) score += 1;
    else if (item.importance <= 1) score -= 1;
    if (insight.purpose.length >= 6) score += 1;
    dimensions.push({
      id: 'practicality',
      score: clampScore(score),
      basis: [`你标记的重要性 ${item.importance}/5`, `用途描述 ${insight.purpose.length} 字`],
      knownFacts: [
        `价格 ${formatCents(item.priceCents)}`,
        `重要性 ${item.importance}/5`,
        `用途：${insight.purpose}`,
        ...(insight.model ? [`型号：${insight.model}`] : []),
      ],
      uncertainties: [
        '用途由你自己填写，无法验证是否真的每周发生',
        ...(insight.model ? [] : ['未填写具体型号，无法判断同型号替代性']),
      ],
      advice:
        item.importance >= 4
          ? '把用途写成一次可验证的具体场景，买后一周核对它是否真的发生了。'
          : '先观察一周：这个用途是否每周都会出现？不出现就先不买。',
    });
  }

  // 性价比
  if (insight.acceptablePerUseCents === null) {
    dimensions.push({
      id: 'costPerformance',
      score: null,
      basis: ['缺少你个人的价格锚点（可接受的单次使用成本）'],
      knownFacts: [
        `价格 ${formatCents(item.priceCents)}`,
        `预计 ${item.expectedUses} 次`,
        `每次约 ${formatCents(perUseCents)}`,
      ],
      uncertainties: ['没有价格锚点时，无法判断这个单次成本对你是否划算'],
      advice: '填写你能接受的单次使用成本（例如 ¥5），系统会反算需要多少次才达标。',
    });
  } else {
    const ratio = perUseCents / insight.acceptablePerUseCents;
    const score = ratio <= 0.5 ? 5 : ratio <= 0.85 ? 4 : ratio <= 1 ? 3 : ratio <= 1.5 ? 2 : 1;
    dimensions.push({
      id: 'costPerformance',
      score,
      basis: [
        `单次成本 ${formatCents(perUseCents)}`,
        `你的可接受单次成本 ${formatCents(insight.acceptablePerUseCents)}`,
        `单次成本是目标锚点的 ${Math.round(ratio * 100)}%`,
      ],
      knownFacts: [
        `价格 ${formatCents(item.priceCents)}`,
        `预计 ${item.expectedUses} 次`,
        `每次约 ${formatCents(perUseCents)}`,
      ],
      uncertainties: [
        '按你自己填写的使用次数计算，次数被高估时性价比会同步变差',
        '未接入市场比价数据，无法判断是否高于同款市场价',
      ],
      advice:
        ratio <= 1
          ? '当前单次成本已在你的锚点内；仍建议记录实际使用次数。'
          : targetUses !== null
            ? `至少用满 ${targetUses} 次，单次成本才会降到 ${formatCents(
                insight.acceptablePerUseCents,
              )}；先确认能否做到。`
            : '当前单次成本高于你的锚点，建议等降价或提高使用频率。',
    });
  }

  // 使用价值
  const useScore =
    item.expectedUses >= 300 ? 5 : item.expectedUses >= 150 ? 4 : item.expectedUses >= 60 ? 3 : item.expectedUses >= 20 ? 2 : 1;
  dimensions.push({
    id: 'useValue',
    score: useScore,
    basis: [
      `预计使用 ${item.expectedUses} 次`,
      useScore >= 4 ? '属于高频使用区间（≥150 次）' : useScore === 3 ? '属于中频使用区间（60–149 次）' : '属于低频使用区间（<60 次）',
    ],
    knownFacts: [`预计使用 ${item.expectedUses} 次`, `重要性 ${item.importance}/5`],
    uncertainties: ['使用次数是你的估计值，实际可能更低；未考虑闲置与损坏'],
    advice:
      item.expectedUses < 30
        ? '低频商品优先考虑借、租或先用现有物品替代；确认一个月内会用到再买。'
        : '买后第 4 周记录实际使用次数，低于预期就重新评估。',
  });

  // 不可替代性
  if (!insight.existingAlternatives) {
    dimensions.push({
      id: 'irreplaceability',
      score: null,
      basis: ['未填写已有替代品，无法判断是否重复消费'],
      knownFacts: [`商品：${item.name}`],
      uncertainties: ['不知道你家里是否已有能完成同样用途的物品'],
      advice: '列出家里已有的同类物品；如果有，先试着用满 7 天再决定。',
    });
  } else {
    const negative = /^(无|没有|暂无|none|n\/a|na)$/i.test(insight.existingAlternatives);
    dimensions.push({
      id: 'irreplaceability',
      score: negative ? 5 : 2,
      basis: negative
        ? ['你确认目前没有能替代它的物品']
        : [`你已填写替代品：${insight.existingAlternatives}`, '存在功能重叠，不可替代性偏低'],
      knownFacts: [`已有替代品：${insight.existingAlternatives}`],
      uncertainties: ['替代品能否完全覆盖用途，需要你实际对比一次'],
      advice: negative
        ? '确认替代品确实缺失后，再检查是否可以用租借或二手过渡。'
        : '先用已有替代品完成一次同样的任务；如果体验差距不大，就不必重复购买。',
    });
  }

  // 目标匹配度
  if (!goalLabel) {
    dimensions.push({
      id: 'goalFit',
      score: null,
      basis: ['未填写个人目标，无法评估目标匹配度'],
      knownFacts: [],
      uncertainties: ['不知道这笔支出服务于什么目标'],
      advice: '在主页面填写一个具体目标（例如「今年存下 1 万元」），再查看匹配度。',
    });
  } else {
    const tokens = extractGoalTokens(goalLabel);
    const text = `${item.name} ${insight.purpose}`;
    const matched = tokens.filter((token) => token.length >= 2 && text.includes(token));
    let score = 2;
    if (matched.length > 0) score = 3;
    if (matched.length > 0 && item.importance >= 4) score = 4;
    if (matched.length > 0 && item.importance === 5 && item.expectedUses >= 60) score = 5;
    dimensions.push({
      id: 'goalFit',
      score,
      basis: [
        `你的目标：${goalLabel}`,
        matched.length > 0
          ? `名称/用途包含目标关键词：${matched.slice(0, 4).join('、')}`
          : '名称/用途未直接包含目标关键词，按弱相关处理',
      ],
      knownFacts: [`目标：${goalLabel}`],
      uncertainties: ['关键词匹配只是文本参考，是否真正推进目标需要你判断'],
      advice:
        matched.length > 0
          ? '确认它是直接推进目标，还是只是让你感觉更接近目标；只保留直接相关的支出。'
          : '如果它只是间接相关，优先把钱留给能直接推进目标的项目。',
    });
  }

  // 长期持有成本
  if (insight.annualUpkeepCents === null) {
    dimensions.push({
      id: 'holdingCost',
      score: null,
      basis: ['未填写每年的维护/耗材/配件预算'],
      knownFacts: [`价格 ${formatCents(item.priceCents)}`],
      uncertainties: ['长期持有成本（保养、耗材、配件、维修）未知'],
      advice: '填写预计每年维护/耗材支出后，可评估它会不会变成持续负担。',
    });
  } else {
    const ratio = item.priceCents > 0 ? insight.annualUpkeepCents / item.priceCents : null;
    const score = ratio === null ? 5 : ratio <= 0.05 ? 5 : ratio <= 0.15 ? 4 : ratio <= 0.3 ? 3 : ratio <= 0.6 ? 2 : 1;
    dimensions.push({
      id: 'holdingCost',
      score,
      basis: [
        `预计每年维护/耗材 ${formatCents(insight.annualUpkeepCents)}`,
        ratio === null ? '售价为 0，按最低负担处理' : `约占售价的 ${Math.round(ratio * 100)}%`,
      ],
      knownFacts: [
        `价格 ${formatCents(item.priceCents)}`,
        `年维护 ${formatCents(insight.annualUpkeepCents)}`,
      ],
      uncertainties: ['维护成本是你的估计，未包含意外维修与时间成本'],
      advice:
        score >= 4
          ? '长期负担较低；仍建议把耗材写进年度预算。'
          : '把维护成本摊进单次成本再比较；如果负担高，优先考虑低维护方案。',
    });
  }

  const withLabels = dimensions.map((dimension) => ({
    ...dimension,
    label: LENS_DIMENSIONS.find((entry) => entry.id === dimension.id)?.label ?? dimension.id,
  }));

  return {
    dimensions: withLabels,
    scoredCount: withLabels.filter((dimension) => dimension.score !== null).length,
    perUseCents,
    acceptablePerUseCents: insight.acceptablePerUseCents,
    targetUses,
    extraUsesNeeded: targetUses === null ? null : Math.max(0, targetUses - item.expectedUses),
    budgetShare: availableCents > 0 ? item.priceCents / availableCents : null,
    balanceAfterCents: availableCents - item.priceCents,
    overBudget: item.priceCents > availableCents,
  };
}

function buildLensNarrative(payload, reference) {
  const { item, insight, goalLabel } = payload;
  const scored = reference.dimensions.filter((dimension) => dimension.score !== null);
  const best = scored.length > 0 ? scored.reduce((a, b) => (b.score > a.score ? b : a)) : null;

  const realProblem = insight.purpose
    ? `按你填写的信息，它要解决的是「${insight.purpose}」。`
    : '尚未填写用途，暂时无法确认它真正解决的问题；目前只能看到价格与使用次数。';

  const overestimatedValue = best
    ? `规则参考分最高的是「${best.label}」（${best.score}/5）；如果使用次数或用途被高估，这项价值会同步缩水。`
    : '六个维度都缺少足够信息，暂时无法判断哪一项价值可能被高估。';

  const repeatPurchaseRisk = insight.existingAlternatives
    ? /^(无|没有|暂无|none|n\/a|na)$/i.test(insight.existingAlternatives)
      ? '你填写了「没有已有替代品」，但建议再检查一次家里是否已有同类物品。'
      : `你已填写已有替代品「${insight.existingAlternatives}」，存在重复消费风险。`
    : '未填写已有替代品，无法判断是否存在重复消费。';

  const betterConditions = [];
  if (reference.overBudget) {
    betterConditions.push(
      `把价格降到可动用预算 ${formatCents(payload.availableCents)} 以内，或先淘汰清单里的其他商品。`,
    );
  }
  if (
    reference.acceptablePerUseCents !== null &&
    reference.perUseCents > reference.acceptablePerUseCents &&
    reference.targetUses !== null
  ) {
    betterConditions.push(
      `把使用次数提高到至少 ${reference.targetUses} 次，单次成本才会降到 ${formatCents(
        reference.acceptablePerUseCents,
      )}（当前还差 ${reference.extraUsesNeeded ?? 0} 次）。`,
    );
  }
  if (item.expectedUses < 30) {
    betterConditions.push('先用现有物品、租借或二手完成一次真实使用，再决定是否购买。');
  }
  if (goalLabel) {
    betterConditions.push(`确认它是否直接推进「${goalLabel}」；如果只是间接相关，优先保住预算。`);
  }
  if (betterConditions.length === 0) {
    betterConditions.push('给自己 7 天冷静期，再回来看是否仍然需要它。');
  }

  const alternatives = [];
  if (insight.existingAlternatives) alternatives.push(`你填写的已有替代品：${insight.existingAlternatives}`);
  if (alternatives.length === 0) alternatives.push('尚未填写替代方案；补充已有物品后再比较。');

  const reflectionQuestion =
    best?.id === 'costPerformance'
      ? `如果只用到 ${item.expectedUses} 次，你愿意为每次使用付 ${formatCents(reference.perUseCents)} 吗？`
      : best?.id === 'irreplaceability'
        ? '家里已有的替代品，为什么不能继续用？'
        : goalLabel
          ? `这件商品是在推进「${goalLabel}」，还是只是让你感觉接近目标？`
          : '如果一周后再决定，你还会买它吗？';

  return {
    realProblem,
    overestimatedValue,
    repeatPurchaseRisk,
    betterConditions: betterConditions.slice(0, 4),
    alternatives: alternatives.slice(0, 4),
    reflectionQuestion,
  };
}

function lensAmounts(reference) {
  return {
    perUseCents: reference.perUseCents,
    acceptablePerUseCents: reference.acceptablePerUseCents,
    targetUses: reference.targetUses,
    extraUsesNeeded: reference.extraUsesNeeded,
    budgetShare: reference.budgetShare,
    balanceAfterCents: reference.balanceAfterCents,
    overBudget: reference.overBudget,
  };
}

export function buildLensBasic(payload, reason = 'UPSTREAM_ERROR') {
  const reference = buildLensReference(payload);
  return {
    mode: 'basic',
    requestId: payload.requestId,
    dimensions: reference.dimensions,
    ...buildLensNarrative(payload, reference),
    amounts: lensAmounts(reference),
    notice: ANALYSIS_NOTICE_TEXT[reason],
  };
}

function readTextList(value, min, max, maxLength) {
  if (!Array.isArray(value)) return null;
  const list = [];
  for (const entry of value) {
    const text = readText(entry, maxLength);
    if (!text) return null;
    list.push(text);
  }
  if (list.length < min || list.length > max) return null;
  return list;
}

function parseLensContent(content, payload) {
  const cleaned = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return 'INVALID_RESPONSE';
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.dimensions) || parsed.dimensions.length !== 6) {
    return 'INVALID_RESPONSE';
  }

  const seen = new Set();
  const dimensions = [];
  for (const raw of parsed.dimensions) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !LENS_DIMENSION_IDS.has(raw.id)) {
      return 'INVALID_RESPONSE';
    }
    if (seen.has(raw.id)) return 'INVALID_RESPONSE';
    seen.add(raw.id);

    const score = raw.score;
    if (score !== null && (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5)) {
      return 'INVALID_RESPONSE';
    }
    const basis = readTextList(raw.basis, 1, 4, 120);
    const knownFacts = readTextList(raw.knownFacts, 0, 4, 120);
    const uncertainties = readTextList(raw.uncertainties, 0, 4, 120);
    const advice = readText(raw.advice, 160);
    if (!basis || !knownFacts || !uncertainties || !advice) return 'INVALID_RESPONSE';

    dimensions.push({
      id: raw.id,
      label: LENS_DIMENSIONS.find((entry) => entry.id === raw.id)?.label ?? raw.id,
      score,
      basis,
      knownFacts,
      uncertainties,
      advice,
    });
  }
  if (seen.size !== LENS_DIMENSIONS.length) return 'INVALID_RESPONSE';

  const realProblem = readText(parsed.realProblem, 200);
  const overestimatedValue = readText(parsed.overestimatedValue, 200);
  const repeatPurchaseRisk = readText(parsed.repeatPurchaseRisk, 200);
  const reflectionQuestion = readText(parsed.reflectionQuestion, 160);
  const betterConditions = readTextList(parsed.betterConditions, 1, 4, 140);
  const alternatives = readTextList(parsed.alternatives, 0, 4, 140);
  if (!realProblem || !overestimatedValue || !repeatPurchaseRisk || !reflectionQuestion) {
    return 'INVALID_RESPONSE';
  }
  if (!betterConditions || !alternatives) return 'INVALID_RESPONSE';

  // 金额永远来自服务端确定性规则，模型返回的任何金额字段都被丢弃。
  const reference = buildLensReference(payload);
  return {
    mode: 'ai',
    requestId: payload.requestId,
    dimensions,
    realProblem,
    overestimatedValue,
    repeatPurchaseRisk,
    betterConditions,
    alternatives,
    reflectionQuestion,
    amounts: lensAmounts(reference),
    notice: null,
  };
}

function buildLensFacts(payload, reference) {
  const { item, insight } = payload;
  return {
    商品: {
      名称: item.name,
      型号: insight.model || '未填写',
      价格: formatCents(item.priceCents),
      预计使用次数: item.expectedUses,
      重要性: `${item.importance}/5`,
      用途: insight.purpose || '未填写',
      已有替代品: insight.existingAlternatives || '未填写',
      每年维护成本:
        insight.annualUpkeepCents === null ? '未填写' : formatCents(insight.annualUpkeepCents),
    },
    预算: {
      可动用预算: formatCents(payload.availableCents),
      商品占预算: formatRatio(reference.budgetShare),
      购买后余额: formatCents(reference.balanceAfterCents),
      是否超预算: reference.overBudget,
    },
    单次成本: {
      每次约: formatCents(reference.perUseCents),
      可接受单次成本:
        insight.acceptablePerUseCents === null ? '未填写' : formatCents(insight.acceptablePerUseCents),
      反算所需次数: reference.targetUses ?? '未填写锚点，无法反算',
    },
    用户上下文: {
      个人目标: payload.goalLabel || '未填写',
      消费DNA: payload.persona || '未测试',
    },
    规则参考分: reference.dimensions.map((dimension) => ({
      id: dimension.id,
      分数: dimension.score ?? '信息不足，不评分',
      依据: dimension.basis,
    })),
  };
}

/* ======================================================================== */
/* 3.0：预算大逃杀（kind = 'arena'）                                         */
/* 组合由客户端确定性枚举；服务端复核预算约束，模型只写裁判解释。            */
/* ======================================================================== */

const ARENA_GOALS = ['practical', 'growth', 'experience', 'reserve', 'balanced'];
const ARENA_GOAL_SET = new Set(ARENA_GOALS);
const ARENA_ROUND_IDS = ['round1', 'round2', 'round3', 'round4'];
const ARENA_ROUND_TITLES = ['真实需求', '使用价值', '替代性', '机会成本'];

const ARENA_SYSTEM_PROMPT = [
  '你是「平行人生」预算大逃杀的裁判。',
  '服务端已经枚举好 5 种预算内组合，金额与商品固定，你只能引用，禁止改价、增删商品或重新计算。',
  '禁止编造市场价、评测、商品参数或用户经历；只解释输入中出现的商品、金额、用途与目标。',
  '只输出简体中文，语气像 Game Master：简短、有对抗感，但不羞辱用户。',
  '严格输出 JSON：{"headline":string(不超过24字), "rounds":[{"id":"round1|round2|round3|round4","verdict":string(不超过60字),"commentary":string(不超过140字)}](恰好4条，顺序与输入一致), "plans":[{"goal":"practical|growth|experience|reserve|balanced","verdict":string(不超过30字),"rationale":string(不超过140字),"opportunityCost":string(不超过100字)}](恰好5条，每个 goal 一次), "finalReflection":string(不超过120字)}。',
  'rounds 分别对应真实需求、使用价值、替代性、机会成本，结合商品重要性、预计使用次数、已有替代品与预算解释竞争关系。',
  'plans 解释每个组合为什么保留/淘汰这些商品，以及放弃了什么；finalReflection 提一个最终反思问题。',
].join('\n');

function normalizeArenaItem(raw) {
  if (!isRecord(raw)) return null;
  const id = readLimitedText(raw.id, 64);
  const name = readLimitedText(raw.name, 40);
  if (!id || !name) return null;
  const priceCents = raw.priceCents;
  const importance = raw.importance;
  const expectedUses = raw.expectedUses;
  if (typeof priceCents !== 'number' || !Number.isSafeInteger(priceCents) || priceCents < 0) return null;
  if (!Number.isInteger(importance) || importance < 1 || importance > 5) return null;
  if (
    typeof expectedUses !== 'number' ||
    !Number.isSafeInteger(expectedUses) ||
    expectedUses < 1 ||
    expectedUses > 1_000_000
  ) {
    return null;
  }
  return {
    id,
    name,
    priceCents,
    importance,
    expectedUses,
    purpose: readLimitedText(raw.purpose, 120),
    existingAlternatives: readLimitedText(raw.existingAlternatives, 120),
  };
}

export function normalizeArenaPayload(value) {
  if (!isRecord(value)) return null;
  const availableCents = value.availableCents;
  if (typeof availableCents !== 'number' || !Number.isSafeInteger(availableCents) || availableCents < 0) {
    return null;
  }
  if (!Array.isArray(value.items) || value.items.length > MAX_ITEMS) return null;

  const items = [];
  const ids = new Set();
  for (const raw of value.items) {
    const item = normalizeArenaItem(raw);
    if (!item || ids.has(item.id)) return null;
    ids.add(item.id);
    items.push(item);
  }

  if (!Array.isArray(value.plans) || value.plans.length !== ARENA_GOALS.length) return null;
  const seenGoals = new Set();
  const plans = [];
  for (const raw of value.plans) {
    if (!isRecord(raw) || typeof raw.goal !== 'string' || !ARENA_GOAL_SET.has(raw.goal)) return null;
    if (seenGoals.has(raw.goal)) return null;
    seenGoals.add(raw.goal);
    if (!Array.isArray(raw.keptIds) || !raw.keptIds.every((id) => typeof id === 'string')) return null;
    if (new Set(raw.keptIds).size !== raw.keptIds.length) return null;

    const keptItems = [];
    for (const id of raw.keptIds) {
      const item = items.find((entry) => entry.id === id);
      if (!item) return null;
      keptItems.push(item);
    }
    const spendCents = keptItems.reduce((sum, item) => sum + item.priceCents, 0);
    if (spendCents > availableCents) return null;
    const keptSet = new Set(keptItems.map((item) => item.id));
    plans.push({
      goal: raw.goal,
      keptIds: keptItems.map((item) => item.id),
      keptItems,
      droppedItems: items.filter((item) => !keptSet.has(item.id)),
      spendCents,
      remainingCents: availableCents - spendCents,
    });
  }
  if (seenGoals.size !== ARENA_GOALS.length) return null;

  const persona =
    typeof value.persona === 'string' && PERSONA_TAGS.has(value.persona) ? value.persona : null;

  return {
    requestId: readLimitedText(value.requestId, 80) || createRequestId(),
    availableCents,
    items,
    plans,
    goalLabel: readLimitedText(value.goalLabel, 40),
    persona,
  };
}

function namesOf(items) {
  return items.length > 0 ? items.map((item) => item.name).join('、') : '无';
}

export function buildArenaBasic(payload, reason = 'UPSTREAM_ERROR') {
  const essential = payload.items.filter((item) => item.importance >= 4);
  const highUse = payload.items.filter((item) => item.expectedUses >= 60);
  const withAlternatives = payload.items.filter(
    (item) => item.existingAlternatives && !/^(无|没有|暂无|none|n\/a|na)$/i.test(item.existingAlternatives),
  );
  const cheapest = [...payload.plans].sort((a, b) => a.spendCents - b.spendCents)[0];

  const rounds = ARENA_ROUND_IDS.map((id, index) => {
    if (id === 'round1') {
      return {
        id,
        title: ARENA_ROUND_TITLES[index],
        verdict: `${essential.length} 件被标记为重要（≥4/5）`,
        commentary:
          essential.length > 0
            ? `重要商品：${namesOf(essential)}。其余商品需要说明没有它时哪个具体场景会受影响。`
            : '还没有商品被标记为重要，先补充真实使用场景。',
      };
    }
    if (id === 'round2') {
      return {
        id,
        title: ARENA_ROUND_TITLES[index],
        verdict: `${highUse.length} 件预计使用 ≥60 次`,
        commentary:
          highUse.length > 0
            ? `高频商品：${namesOf(highUse)}；低频商品优先考虑替代或延后。`
            : '预计使用次数普遍偏低，建议先降低购买件数。',
      };
    }
    if (id === 'round3') {
      return {
        id,
        title: ARENA_ROUND_TITLES[index],
        verdict:
          withAlternatives.length > 0
            ? `${withAlternatives.length} 件已有替代品`
            : '未填写已有替代品，暂不判重复消费',
        commentary:
          withAlternatives.length > 0
            ? `存在重复消费风险：${namesOf(withAlternatives)}。`
            : '补充已有替代品后，这一回合才能给出明确淘汰结论。',
      };
    }
    return {
      id,
      title: ARENA_ROUND_TITLES[index],
      verdict: '按重要性顺序分配预算',
      commentary: cheapest
        ? `最省方案支出 ${formatCents(cheapest.spendCents)}，剩余 ${formatCents(cheapest.remainingCents)}。`
        : '没有可用组合。',
    };
  });

  const plans = payload.plans.map((plan) => ({
    goal: plan.goal,
    verdict:
      plan.keptItems.length === 0
        ? '暂不购买'
        : `保留 ${plan.keptItems.length} 件 · 剩余 ${formatCents(plan.remainingCents)}`,
    rationale: `${plan.keptItems.length === 0 ? '暂不保留商品' : `保留：${namesOf(plan.keptItems)}`}；总支出 ${formatCents(
      plan.spendCents,
    )}；剩余 ${formatCents(plan.remainingCents)}。`,
    opportunityCost:
      plan.droppedItems.length > 0
        ? `淘汰：${namesOf(plan.droppedItems)}。`
        : '没有淘汰商品，预算全部投入该组合。',
  }));

  return {
    mode: 'basic',
    requestId: payload.requestId,
    headline: '基础模式：5 种目标组合（未进行 AI 分析）',
    rounds,
    plans,
    finalReflection: '如果一周后再决定，你还会保留同样的商品吗？',
    notice: ANALYSIS_NOTICE_TEXT[reason],
  };
}

function buildArenaFacts(payload) {
  return {
    可动用预算: formatCents(payload.availableCents),
    用户上下文: {
      个人目标: payload.goalLabel || '未填写',
      消费DNA: payload.persona || '未测试',
    },
    商品: payload.items.map((item) => ({
      名称: item.name,
      价格: formatCents(item.priceCents),
      预算占比: formatRatio(
        safeRatio(item.priceCents, payload.availableCents),
      ),
      重要性: `${item.importance}/5`,
      预计使用次数: item.expectedUses,
      每次成本: formatCents(Math.round(item.priceCents / item.expectedUses)),
      用途: item.purpose || '未填写',
      已有替代品: item.existingAlternatives || '未填写',
    })),
    组合: payload.plans.map((plan) => ({
      goal: plan.goal,
      保留: namesOf(plan.keptItems),
      淘汰: namesOf(plan.droppedItems),
      支出: formatCents(plan.spendCents),
      剩余: formatCents(plan.remainingCents),
    })),
  };
}

function parseArenaContent(content, payload) {
  const cleaned = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return 'INVALID_RESPONSE';
  }
  if (!isRecord(parsed)) return 'INVALID_RESPONSE';

  const headline = readText(parsed.headline, 80);
  const finalReflection = readText(parsed.finalReflection, 160);
  if (!headline || !finalReflection) return 'INVALID_RESPONSE';

  if (!Array.isArray(parsed.rounds) || parsed.rounds.length !== ARENA_ROUND_IDS.length) {
    return 'INVALID_RESPONSE';
  }
  const rounds = [];
  for (let index = 0; index < parsed.rounds.length; index += 1) {
    const raw = parsed.rounds[index];
    if (!isRecord(raw) || raw.id !== ARENA_ROUND_IDS[index]) return 'INVALID_RESPONSE';
    const verdict = readText(raw.verdict, 120);
    const commentary = readText(raw.commentary, 300);
    if (!verdict || !commentary) return 'INVALID_RESPONSE';
    rounds.push({ id: raw.id, title: ARENA_ROUND_TITLES[index], verdict, commentary });
  }

  if (!Array.isArray(parsed.plans) || parsed.plans.length !== ARENA_GOALS.length) {
    return 'INVALID_RESPONSE';
  }
  const byGoal = new Map();
  for (const raw of parsed.plans) {
    if (!isRecord(raw) || typeof raw.goal !== 'string' || !ARENA_GOAL_SET.has(raw.goal)) {
      return 'INVALID_RESPONSE';
    }
    if (byGoal.has(raw.goal)) return 'INVALID_RESPONSE';
    const verdict = readText(raw.verdict, 80);
    const rationale = readText(raw.rationale, 300);
    const opportunityCost = readText(raw.opportunityCost, 240);
    if (!verdict || !rationale || !opportunityCost) return 'INVALID_RESPONSE';
    byGoal.set(raw.goal, { goal: raw.goal, verdict, rationale, opportunityCost });
  }
  if (byGoal.size !== ARENA_GOALS.length) return 'INVALID_RESPONSE';

  // 组合金额由服务端重算结果覆盖，模型只保留文字。
  const plans = payload.plans.map((plan) => ({ ...byGoal.get(plan.goal), ...plan }));

  return {
    mode: 'ai',
    requestId: payload.requestId,
    headline,
    rounds,
    plans,
    finalReflection,
    notice: null,
  };
}

/* ======================================================================== */
/* 通用模型调用（结构化 JSON + 超时）                                        */
/* ======================================================================== */

async function callModel(env, systemPrompt, facts, parse) {
  const controller = new AbortController();
  const timeoutMs = Math.min(15000, Math.max(500, Number(env.AI_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS));
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const baseUrl = (env.AI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '');
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model: env.AI_MODEL?.trim() || DEFAULT_MODEL,
        temperature: 0.3,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(facts) },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) return 'UPSTREAM_ERROR';

    const data = await response.json();
    if (!isRecord(data) || !Array.isArray(data.choices) || data.choices.length === 0) {
      return 'INVALID_RESPONSE';
    }
    const first = data.choices[0];
    if (!isRecord(first) || !isRecord(first.message) || typeof first.message.content !== 'string') {
      return 'INVALID_RESPONSE';
    }
    return parse(first.message.content);
  } catch (error) {
    const name = error && typeof error === 'object' && 'name' in error ? error.name : '';
    return name === 'AbortError' ? 'TIMEOUT' : 'UPSTREAM_ERROR';
  } finally {
    clearTimeout(timer);
  }
}

async function handleLens(raw, env) {
  const payload = normalizeLensPayload(raw);
  if (!payload) {
    return { status: 400, body: { error: 'INVALID_PAYLOAD', message: '商品、预算、用途或金额字段不合法' } };
  }
  if (!env.AI_API_KEY?.trim()) {
    return { status: 200, body: buildLensBasic(payload, 'AI_NOT_CONFIGURED') };
  }
  const reference = buildLensReference(payload);
  const result = await callModel(env, LENS_SYSTEM_PROMPT, buildLensFacts(payload, reference), (content) =>
    parseLensContent(content, payload),
  );
  if (typeof result === 'string') {
    return { status: 200, body: buildLensBasic(payload, result) };
  }
  return { status: 200, body: result };
}

async function handleArena(raw, env) {
  const payload = normalizeArenaPayload(raw);
  if (!payload) {
    return {
      status: 400,
      body: { error: 'INVALID_PAYLOAD', message: '商品、组合或预算字段不合法（组合必须全部在预算内）' },
    };
  }
  if (!env.AI_API_KEY?.trim()) {
    return { status: 200, body: buildArenaBasic(payload, 'AI_NOT_CONFIGURED') };
  }
  const result = await callModel(env, ARENA_SYSTEM_PROMPT, buildArenaFacts(payload), (content) =>
    parseArenaContent(content, payload),
  );
  if (typeof result === 'string') {
    return { status: 200, body: buildArenaBasic(payload, result) };
  }
  return { status: 200, body: result };
}

/** 返回 { status, body }，便于 node:http 直接写回。 */
export async function handleExplain(raw, env = process.env) {
  const kind = isRecord(raw) && typeof raw.kind === 'string' ? raw.kind : 'paths';
  if (kind === 'lens') return handleLens(raw, env);
  if (kind === 'arena') return handleArena(raw, env);

  const payload = normalizePayload(raw);
  if (!payload) {
    return { status: 400, body: { error: 'INVALID_PAYLOAD', message: '预算/商品/金额字段不合法' } };
  }

  const summary = summarizeScenario({
    items: payload.keptItems,
    budgetCents: payload.budgetCents,
    reserveCents: payload.reserveCents ?? 0,
  });

  if (!env.AI_API_KEY?.trim()) {
    return { status: 200, body: buildBasicExplanation(payload, 'AI_NOT_CONFIGURED', summary) };
  }

  const result = await requestModelExplanation(payload, summary, env);
  if (typeof result === 'string') {
    return { status: 200, body: buildBasicExplanation(payload, result, summary) };
  }
  return { status: 200, body: result };
}
