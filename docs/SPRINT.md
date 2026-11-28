# 平行人生 · SPRINT 作战板

> 两人黑客松，总时长 210 分钟。本文件与 `src/shared/types.ts` 共同构成冻结契约。
> 维护人：A（骨架 / 主界面 / 偏好测试 / 全局状态 / 视觉 / 整合 / 部署）。

## 0. 时间轴

| 节点 | 目标 |
| --- | --- |
| T+20 | 骨架可运行，共享契约冻结，`npm run build` 通过 |
| T+65 | 首次整合（工具组件、计算、AI 接口接入） |
| T+85 | 首次联调完成（测试→输入→情景→工具→更新情景） |
| T+140 | 功能冻结，只修核心路径 |
| T+140~210 | 动效打磨、部署、演示脚本与兜底 |

## 1. 角色与文件边界

**A（本人）**
- 工程骨架：`package.json`、`vite.config.ts`、`tsconfig.json`、`index.html`、`scripts/`
- 主界面：`src/screens/`、`src/components/`（不含 battle、lens 内部）
- 共享契约：`src/shared/**`、`docs/SPRINT.md`
- 全局状态：`src/state/**`、`src/hooks/**`
- 视觉：`src/styles.css`
- 部署：`server/` 仅做静态托管与代理，接口逻辑由 B 替换

**B（队友）**
- 计算：`src/core/**`
- 工具组件：`src/components/battle/**`、`src/components/lens/**`
- AI 接口：`src/services/**`、`server/**` 的 `/api/explain`

**规则**
- 只有 A 修改依赖、锁文件、全局配置、共享类型。
- 共享类型确认后保持稳定；需要变更时先在本文档「接口需求」一节列明，再改。
- 当前 `src/core/compute.ts`、`src/components/battle/BattleTool.tsx`、`src/components/lens/PriceLens.tsx`、`src/services/ai.ts`、`server/index.mjs` 为**可运行的占位实现**，B 可整体替换，只需保持下方接口签名。

## 2. 数据契约（`src/shared/types.ts`）

`AppState` 为唯一真源，主页面统一管理，两个工具**不得**另存预算副本。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `budgetCents` | `number` | 总预算，整数分 |
| `reserveCents` | `number` | 预留金额，整数分；可动用预算 = `budgetCents - reserveCents`（下限 0） |
| `items` | `Item[]` | 最多 6 件商品 |
| `primaryItemId` | `string \| null` | 主要购买对象 |
| `alternativeIds` | `string[]` | 替代组合（引用 items 的 id） |
| `persona` | `PersonaTag \| null` | 消费偏好标签，只影响表达 |
| `goalLabel` | `string` | 可选目标，如「换电脑」 |
| `demoMode` | `boolean` | 是否为演示数据（界面需明确标注） |

`Item`：`{ id, name, priceCents, importance: 1..5, expectedUses: number, emoji? }`

所有金额内部一律使用**整数分**，展示层再格式化为元；禁止在计算链路中出现浮点金额。

## 3. 组件接口

### 3.1 预算大逃杀

```ts
interface BattleToolProps {
  items: Item[];                 // 全部商品（≤6）
  availableCents: number;        // 可动用预算，只读
  currentAlternativeIds: string[];
  primaryItemId: string | null;  // 主购买对象：组合允许包含它，这里用于极速推荐优先级
  onCommit: (alternativeIds: string[]) => void; // 回传主页面
  onClose: () => void;
}
```

### 3.2 价格透镜

```ts
interface PriceLensProps {
  items: Item[];
  availableCents: number;
  focusItemId: string | null;
  onUsesChange: (itemId: string, expectedUses: number) => void; // 使用次数回写主页面
  onClose: () => void;
}
```

### 3.3 AI 解读（服务端）

```ts
// 前端 src/services/explanation.ts
POST /api/explain  body: ExplanationRequestPayload  →  Explanation
// Explanation: mode('ai'|'basic') / headline / benefit / opportunityCost / considerations / summary / notice
```

`ExplainRequest` 含：`persona`、`goalLabel`、`budgetCents`、`reserveCents`、`availableCents`、`items`、`primaryItemId`、`alternativeIds`、`lens`。
基础计算必须先渲染，AI 文本异步补充；接口失败不得阻塞主路径。
服务端可选读取 `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL`（OpenAI 兼容），缺省时返回本地规则生成的 `fallback` 文案并标注 `source: 'fallback'`。

### 3.4 计算 API（`src/core/compute.ts` 占位）

```ts
getAvailableCents(budgetCents, reserveCents): number
priceLens(item, availableCents): ItemCostBreakdown   // 预算占比 / 购买后余额 / 每次使用成本
scenarioTotals(items, availableCents): ScenarioTotals
```

## 4. 状态、持久化与演示数据

- localStorage key：`parallel-life:v1`，`version: 1`；结构不匹配时丢弃并回退演示数据。
- 每次状态变更即时写入；刷新保留。
- 首次进入：载入演示数据（`demoMode: true`，界面显示「演示数据」徽标）。
- 重置：清空为空白状态（预算 ¥3,000、预留 ¥800、无商品、重新进入测试）。
- 演示数据：预算 ¥5,000、预留 ¥1,500、6 件商品、主购买「降噪耳机」、替代组合「机械键盘 + 越野跑鞋」、目标「换一台轻一点的电脑」。

## 5. 运行与部署

本机 Node 未加入 PATH，当前使用 `D:\DevEco Studio\tools\node\node.exe`（v18.20.1）。

```bash
# 安装
& "D:\DevEco Studio\tools\node\npm.cmd" install

# 开发（同时起 Vite 5173 与 API 8787）
& "D:\DevEco Studio\tools\node\npm.cmd" run dev

# 构建 + 生产
& "D:\DevEco Studio\tools\node\npm.cmd" run build
& "D:\DevEco Studio\tools\node\npm.cmd" start   # http://127.0.0.1:8787
```

Vite 将 `/api` 代理到 `127.0.0.1:8787`；生产模式由 `server/index.mjs` 托管 `dist` 并提供接口。

## 6. 接口需求 / 待办（B 角色）

- [ ] 替换 `src/core/compute.ts` 占位计算，保持三个导出函数签名。
- [ ] 替换 `src/components/battle/BattleTool.tsx`（保留 Props 与 `onCommit`）。
- [ ] 替换 `src/components/lens/PriceLens.tsx`（保留 Props 与 `onUsesChange`）。
- [ ] 在 `server/index.mjs` 的 `/api/explain` 接入真实模型；无 key 时保留 fallback。
- [ ] 如需新增字段：先在本文件第 7 节登记，再由 A 修改 `src/shared/types.ts`。

## 7. 契约变更登记

| 时间 | 变更 | 提出人 | 状态 |
| --- | --- | --- | --- |
| — | 初始版本 v1 | A | 已冻结 |
| 2026-11-28 | `budgetShare` 允许 `null`（可动用预算为 0） | 整合 | 已生效 |
| 2026-11-28 | `alternativeIds` 允许包含主商品，组合为整组方案 | 整合 | 已生效 |
| 2026-11-28 | `/api/explain` 统一为 B 的 `Explanation` 响应结构 | 整合 | 已生效 |
