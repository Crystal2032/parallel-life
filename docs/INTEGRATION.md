# 整合记录 · integration/full-product

> 时间：2026-11-28 · 基线：A 主工程（`main` @ bc1565a）· 来源：`../parallel-life-B`（只读）

## 1. 合并策略

以 A 为主工程，保留主页面、4 题消费人格测试、三张情景卡、全局状态与视觉体系；
把 B 的计算能力、预算大逃杀、价格透镜、AI 解释服务整合进 A 的契约与界面，
全部功能共用 `AppState` 一份预算与商品状态。未覆盖目录、未建立第二个工程。

## 2. 冲突与处理

| 冲突 | 处理 |
| --- | --- |
| 金额工具重复（A `shared/money.ts` vs B `core/money.ts`） | 展示格式化保留 A；计算与解析统一走 B `core/money.ts`，主页面通过 `core/compute.ts` 适配 |
| 计算实现重复（A 占位 vs B `scenario.ts`） | `compute.ts` 改为 B 的 `computeDisposableCents` / `safeRatio` / `computeCostPerUse` / `summarizeScenario` 适配层 |
| 大逃杀 props 不同（B 自带 budget/reserve） | 沿用 A 的 `BattleToolProps`，预算由主页面传入；选品、汇总、推荐使用 B 的 `buildSelection` / `suggestBattlePlans` / `toggleKeep` |
| 组合与主商品冲突 | 统一模型：`alternativeIds` 允许包含主商品，`setAlternatives` / 持久化不再静默剔除；保证三件全选超支可复现且提交不丢件 |
| 价格透镜 props 不同（B 传 product） | 沿用 A 的 `PriceLensProps`，商品来自全局清单；次数回写走 `setUses`，预设补充 156 次 |
| AI 接口两套契约（A `{text, source}` vs B `Explanation`） | 统一采用 B 的 `Explanation`（`mode/headline/benefit/opportunityCost/considerations/summary/notice`）；前端 hook 做状态到 payload 的映射并加序号守卫 |
| 服务端实现（A Node http vs B Web Request handler） | `server/explain.mjs` 按 B 的 `explainHandler.ts` 规则实现运行时适配，`server/index.mjs` 挂载；TS handler 保留并单测 |
| 依赖差异 | B 未新增依赖；本次仅新增 devDependency `tsx` 用于跑 B 的 `node:test` |
| 全局 CSS 冲突 | B 组件为内联样式；整合后复用 A 的 CSS 变量与类名，新增 `.battle__rail/.battle__plans/.ai__*` 少量样式 |
| 人格测试重复 | 界面保留 A 的 4 题测试；B 的 `core/preferences.ts` 保留为独立计算模块与测试，不接管 UI |

## 3. 契约变更（同步至 `docs/SPRINT.md` 第 7 节）

- `ItemCostBreakdown.budgetShare`、`ScenarioTotals.budgetShare` 允许 `null`（可动用预算为 0）。
- `alternativeIds` 允许包含 `primaryItemId`：组合是整组方案，不再强制排除主商品。
- `/api/explain` 响应统一为 B 的 `Explanation` 结构，前端以 `mode` 区分模型/基础模式。

## 4. 验证证据

- `npx tsc --noEmit`：通过。
- `npm run build`：通过（Vite 构建 56 modules）。
- `npx tsx --test ...`：41/41 通过（core 23 + services 18）。
- 接口实测：POST `/api/explain` 三件商品返回 `spendCents=309900`、`overspendCents=9900`、`mode=basic`，并带「未配置 AI 密钥」提示。
- 浏览器实测：
  - 人格测试 → 主页面，演示预算 ¥5,000 / 预留 ¥1,500 / 可动用 ¥3,500，买耳机后剩 ¥2,201。
  - 大逃杀保留四件 ¥4,496，显示超出 ¥996；提交三件 ¥3,197 后主页面组合与剩余 ¥303 同步。
  - 价格透镜 156 次 → ¥8.33 实时回写；刷新后 156 次与组合均保留。
  - AI 区显示「本地规则降级」与「服务端未配置 AI 密钥」提示。
  - ≤980px 情景卡单列，窄屏无横向溢出。

## 5. 未解决

- B 的 `useScenarioExplanation` 作为可选能力保留，页面使用与 A 状态绑定的 `useExplanation`。
- 真实模型未接入验证；仅覆盖基础模式与模拟上游成功/失败。
- 价格透镜内直接改价未纳入 A 契约，改价仍在商品编辑抽屉完成。
