/**
 * 静态托管 + AI 解读接口（占位实现，B 角色可替换 /api/explain）
 * Node 18+，零运行时依赖。
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT || 8787);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const MAX_BODY_BYTES = 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const PERSONA_LABELS = {
  value_hunter: '比价猎手',
  experience_seeker: '体验派',
  impulse_spark: '心动即买',
  steady_planner: '稳健规划',
  essence_purist: '本质主义',
};

function yuan(cents) {
  const safe = Number.isFinite(Number(cents)) ? Math.round(Number(cents)) : 0;
  const sign = safe < 0 ? '-' : '';
  return `${sign}¥${(Math.abs(safe) / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function pct(ratio) {
  if (!Number.isFinite(ratio)) return '—';
  return `${Math.round(ratio * 100)}%`;
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/** 无模型配置时的本地解读，保证演示可用 */
function fallbackExplain(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const available = Number(payload?.availableCents) || 0;
  const primary = items.find((item) => item?.id === payload?.primaryItemId) || null;
  const alternatives = (Array.isArray(payload?.alternativeIds) ? payload.alternativeIds : [])
    .map((id) => items.find((item) => item?.id === id))
    .filter(Boolean);
  const persona = PERSONA_LABELS[payload?.persona] || '';
  const parts = [];

  if (persona) parts.push(`按「${persona}」的视角看，`);

  if (primary) {
    const share = available > 0 ? primary.priceCents / available : 1;
    const lens = payload?.lens || {};
    const uses = Math.max(1, Math.round(Number(primary.expectedUses) || 1));
    const perUse = Number.isFinite(Number(lens.costPerUseCents))
      ? Number(lens.costPerUseCents)
      : Math.round(primary.priceCents / uses);
    const balance = Number.isFinite(Number(lens.balanceAfterCents))
      ? Number(lens.balanceAfterCents)
      : available - primary.priceCents;

    parts.push(
      `把「${primary.name}」放进购物车，你面对的不是 ${yuan(primary.priceCents)}，而是可动用预算的 ${pct(
        share,
      )}（${yuan(available)}）。`,
    );
    parts.push(
      balance < 0
        ? `买下它会超出可动用预算 ${yuan(Math.abs(balance))}。`
        : `买完还剩 ${yuan(balance)}，预留不受影响。`,
    );
    parts.push(`按 ${uses} 次使用计算，每次约 ${yuan(perUse)}。`);
    parts.push(
      `机会成本：这笔钱约等于 ${Math.max(1, Math.round(primary.priceCents / 2500))} 杯咖啡。`,
    );
  } else if (alternatives.length > 0) {
    const total = alternatives.reduce((sum, item) => sum + item.priceCents, 0);
    const share = available > 0 ? total / available : 1;
    parts.push(
      `这组替代组合共 ${alternatives.length} 件、合计 ${yuan(total)}，占可动用预算的 ${pct(share)}。`,
    );
    parts.push(`买完还剩 ${yuan(available - total)}，相当于把一次大额心动拆成了几次确定的使用。`);
  } else {
    parts.push('还没有主购买对象。先把正在犹豫的东西放进清单，再用三个数字看清它。');
  }

  if (payload?.goalLabel) {
    parts.push(`如果暂缓，这笔钱可以直接成为「${payload.goalLabel}」的一部分。`);
  } else {
    parts.push('如果暂缓 30 天，这笔钱仍在账上，但你会多一次比较的机会。');
  }

  return parts.join('').slice(0, 260);
}

function buildPrompt(payload) {
  const compact = {
    persona: PERSONA_LABELS[payload?.persona] || '未测试',
    goalLabel: payload?.goalLabel || null,
    budgetCents: payload?.budgetCents,
    reserveCents: payload?.reserveCents,
    availableCents: payload?.availableCents,
    items: (payload?.items || []).map((item) => ({
      name: item.name,
      priceCents: item.priceCents,
      importance: item.importance,
      expectedUses: item.expectedUses,
    })),
    primaryItemId: payload?.primaryItemId,
    alternativeIds: payload?.alternativeIds,
    lens: payload?.lens,
  };
  return `以下是用户的消费决策数据（金额单位为分，请换算成元）：\n${JSON.stringify(
    compact,
  )}\n请给出 80-120 字的解读，点明预算占比、购买后余额、每次使用成本与机会成本。`;
}

async function callModel(payload) {
  const base = process.env.AI_BASE_URL;
  const key = process.env.AI_API_KEY;
  if (!base || !key) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${base.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: process.env.AI_MODEL || 'gpt-4o-mini',
        temperature: 0.7,
        max_tokens: 260,
        messages: [
          {
            role: 'system',
            content:
              '你是「平行人生」的消费决策旁白。用中文口语化地解读一笔消费，80-120 字。只引用给定数字，不编造。语气克制、不说教，点出机会成本。不要使用 Markdown。',
          },
          { role: 'user', content: buildPrompt(payload) },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) return null;
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content;
    return typeof text === 'string' && text.trim() ? text.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function serveStatic(res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  let filePath = resolve(DIST, `.${decodeURIComponent(safePath)}`);

  if (filePath !== DIST && !filePath.startsWith(DIST + sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, 'index.html');
  } catch {
    filePath = join(DIST, 'index.html');
  }

  try {
    const data = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('平行人生 API 运行中。前端请先 npm run build，或使用 npm run dev（Vite 5173）。');
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (url.pathname === '/api/health') {
    sendJson(res, 200, { ok: true, service: 'parallel-life', time: Date.now() });
    return;
  }

  if (url.pathname === '/api/explain') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' });
      return;
    }
    try {
      const raw = await readBody(req);
      const payload = JSON.parse(raw || '{}');
      const aiText = await callModel(payload);
      sendJson(res, 200, {
        text: aiText || fallbackExplain(payload),
        source: aiText ? 'ai' : 'fallback',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown_error';
      sendJson(res, 400, { error: message });
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'method_not_allowed' });
    return;
  }

  await serveStatic(res, url.pathname);
});

server.listen(PORT, () => {
  console.log(`[parallel-life] http://127.0.0.1:${PORT}`);
  console.log(`[parallel-life] static: ${DIST}`);
});
