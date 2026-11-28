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

/** 返回 { status, body }，便于 node:http 直接写回。 */
export async function handleExplain(raw, env = process.env) {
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
