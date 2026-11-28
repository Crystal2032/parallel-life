# 平行人生 · Parallel Life

把一笔预算放进三种人生可能里：现在购买、暂缓购买、换个组合。用整数分的确定性计算，看清每次使用的真实成本。

> 本仓库为 A、B 两位成员成果整合后的完整产品（分支 `integration/full-product`）。
> 商品与价格均为演示数据，不构成真实报价或投资建议。

## 功能

- **消费人格测试**：4 道题，结果只影响文案，不参与金额计算。
- **主页面三情景**：现在购买 / 暂缓购买 / 换个组合，共用同一份预算与清单状态。
- **预算大逃杀**：逐件保留或淘汰，实时总价、预算占比、进度条、超支缺口、极速推荐。
- **价格透镜**：预算占比、购买后余额（含超支缺口）、每次使用成本；使用次数实时回写主页面。
- **AI 平行解读**：服务端重算金额，模型只生成文字；无密钥 / 超时 / 上游异常时明确降级为基础模式。
- **本地持久化**：localStorage（`parallel-life:v1`），刷新保留，无账户无数据库。

## 技术栈

Vite 5 + React 18 + TypeScript（严格模式），零 UI 框架、零运行时依赖的生产服务（Node 18+）。

## 启动

本机 Node 未加入 PATH 时，使用便携版 Node：

```powershell
$env:Path = "D:\DevEco Studio\tools\node;$env:Path"

npm install          # 首次
npm run dev          # Vite 5173 + API 8787
npm run build        # 类型检查 + 生产构建
npm start            # 生产模式 http://127.0.0.1:8787
npm test             # 41 条计算与 AI 降级测试
```

AI 配置（仅服务端读取，参考 `.env.example`）：`AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL`、`AI_TIMEOUT_MS`。留空时 `/api/explain` 返回 `mode: "basic"` 的本地规则解释。

## 数据与计算约定

- 所有金额为**整数分**，展示层才换算为元；计算链路不出现浮点金额。
- 可动用预算 = `budgetCents - reserveCents`，下限 0。
- `AppState` 是唯一真源，主页面、预算大逃杀、价格透镜共用同一份预算与商品状态。
- 替代组合允许包含主购买对象（用于「三件全选」等整组方案），提交时不会静默丢件。
- 预算占比在可动用预算为 0 时返回 `null`，界面显示「—」。

## 目录

```text
server/
├─ index.mjs              # 静态托管 + /api/health + /api/explain
└─ explain.mjs            # AI 接口运行时实现（与 TS handler 规则一致）
src/
├─ core/                  # B：金额、情景、偏好、大逃杀计算 + 测试
│  └─ compute.ts          # A：主页面计算适配层
├─ services/              # B：解释类型、客户端请求、服务端 handler + 测试
├─ hooks/useExplanation.ts# 请求防抖、取消、序号守卫
├─ components/battle| lens# 工具抽屉（整合后 UI，复用 A 视觉体系）
├─ screens/               # Onboarding / Home
├─ state/                 # reducer + Context + localStorage
└─ shared/                # 契约类型、金额格式化、人格文案
docs/
├─ SPRINT.md              # 契约与角色边界
├─ HANDOFF.md             # 单人版交接记录
└─ INTEGRATION.md         # 本次整合记录与验证结果
```

## 验证结果

- `npm run typecheck` / `npm run build` 通过。
- `npm test`：41 条全部通过（含 AI 无密钥、超时、500、断网、非 JSON、缺字段、主动取消）。
- 固定数据（预算 ¥3,000，平板 ¥1,500、耳机 ¥999、课程 ¥600）：买平板剩 ¥1,500；暂缓剩 ¥3,000；三件全选超支 ¥99；淘汰耳机剩 ¥900；平板 156 次 ≈ ¥9.62/次。
- 浏览器实测：人格测试 → 主页面 → 预算大逃杀（超支提示、组合回传）→ 价格透镜（156 次实时回写）→ 刷新持久化 → 窄屏单列布局 → AI 降级提示。

## 已知问题

- 未配置真实模型密钥时仅验证了基础模式；模型输出质量取决于上游服务。
- 商品价格为演示值；价格透镜中修改价格仍需回到「编辑商品」。
- B 的消费偏好评分模块（`src/core/preferences.ts`）作为独立计算能力保留，界面仍使用 A 的 4 题人格测试。
