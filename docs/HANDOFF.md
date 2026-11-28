# 平行人生 · 交接文档（HANDOFF）

> 更新时间：2026-11-28
> 当前阶段：骨架与主路径已跑通，等待 B 角色接入真实计算 / 工具 / AI。
> 共享契约见 `docs/SPRINT.md` 与 `src/shared/types.ts`（v1 已冻结）。

## 1. 当前状态

- 工程可运行：`npm run build` 通过，开发与生产模式均可启动。
- 核心链路已验证：测试 → 输入 → 情景 → 工具 → 更新情景。
- 数据仅存本机 localStorage，无账户、无数据库。
- Git 已初始化，当前分支 `master`；`backup/pre-integration` 为集成前备份分支。
- 仓库无远程地址，未上传任何公开平台。

## 2. 已完成功能

| 模块 | 状态 | 说明 |
| --- | --- | --- |
| 项目骨架 | 完成 | Vite + React 18 + TypeScript，CSS 变量，无 UI 框架 |
| 消费偏好测试 | 完成 | 4 题、可跳过、顶栏可重测；结果只影响文案 |
| 预算面板 | 完成 | 总预算 / 预留 / 目标，金额全部整数分；可动用预算实时计算 |
| 主界面三情景 | 完成 | 现在购买（荧光黄）、暂缓购买（电光蓝）、换个组合（珊瑚粉） |
| 预算大逃杀 | 占位可运行 | 保留/淘汰、超预算拦截、组合回传主页面 |
| 价格透镜 | 占位可运行 | 预算占比、购买后余额、每次使用成本；次数改动实时回写 |
| 购物清单 | 完成 | 最多 6 件、主购买对象、增删改、重要度、预计使用次数 |
| 全局状态 | 完成 | `useReducer` + Context + localStorage（key `parallel-life:v1`） |
| 演示数据 | 完成 | 首次进入自动载入，顶栏「演示数据」徽标；可重置为空白 |
| AI 解读 | 占位可运行 | 基础数字先渲染，`/api/explain` 异步补充；无 key 时本地生成 |
| 视觉 / 响应式 | 完成 | 奶白底、近黑文字、硬阴影、高饱和；抽屉在移动端变底部弹层 |

## 3. 目录结构

```text
.
├─ docs/
│  ├─ SPRINT.md              # 契约、时间轴、角色边界（A 维护）
│  └─ HANDOFF.md             # 本文件
├─ scripts/
│  └─ dev.mjs                # 同时启动 Vite(5173) 与 API(8787)
├─ server/
│  └─ index.mjs              # 静态托管 + /api/health + /api/explain（B 可替换）
├─ src/
│  ├─ App.tsx                # 根据 onboarding 状态切换测试/主界面
│  ├─ main.tsx
│  ├─ styles.css             # 全部视觉与动效
│  ├─ components/
│  │  ├─ BudgetPanel.tsx
│  │  ├─ Drawer.tsx
│  │  ├─ Header.tsx
│  │  ├─ ItemEditor.tsx
│  │  ├─ ItemGrid.tsx
│  │  ├─ ScenarioCard.tsx
│  │  ├─ Stat.tsx
│  │  ├─ battle/BattleTool.tsx   # B 角色可整体替换
│  │  └─ lens/PriceLens.tsx      # B 角色可整体替换
│  ├─ core/
│  │  └─ compute.ts          # 计算占位（B 角色替换，保持签名）
│  ├─ hooks/
│  │  └─ useExplanation.ts   # AI 请求防抖、取消、错误降级
│  ├─ screens/
│  │  ├─ Home.tsx            # 主界面，统一管理工具抽屉
│  │  └─ Onboarding.tsx      # 4 题偏好测试 + 结果页
│  ├─ services/
│  │  └─ ai.ts               # 前端 AI 请求封装（B 角色可替换）
│  ├─ shared/
│  │  ├─ ids.ts
│  │  ├─ money.ts            # 分/元格式化与解析
│  │  ├─ persona.ts          # 题库、画像、文案微调
│  │  └─ types.ts            # 共享类型契约（A 维护，冻结）
│  └─ state/
│     ├─ seed.ts             # 空白状态 / 演示数据
│     └─ store.tsx           # reducer、持久化、校验、迁移回退
├─ .env.example              # 环境变量模板（无真实密钥）
├─ .gitignore
├─ index.html
├─ package.json
├─ package-lock.json
├─ tsconfig.json
└─ vite.config.ts
```

## 4. 组件与数据接口

### 4.1 全局状态（唯一真源）

```ts
interface AppState {
  version: number;
  onboarding: 'pending' | 'done' | 'skipped';
  persona: PersonaTag | null;      // 只影响表达
  budgetCents: number;             // 总预算（整数分）
  reserveCents: number;            // 预留金额（整数分）
  items: Item[];                   // 最多 6 件
  primaryItemId: string | null;
  alternativeIds: string[];
  goalLabel: string;
  demoMode: boolean;
}

interface Item {
  id: string;
  name: string;
  priceCents: number;
  importance: 1 | 2 | 3 | 4 | 5;
  expectedUses: number;
  emoji?: string;
}
```

可动用预算 = `max(0, budgetCents - reserveCents)`。
两个工具只接收 `availableCents`，不得维护第二份预算。

### 4.2 工具 Props

```ts
interface BattleToolProps {
  items: Item[];
  availableCents: number;
  currentAlternativeIds: string[];
  primaryItemId: string | null;
  onCommit: (alternativeIds: string[]) => void;
  onClose: () => void;
}

interface PriceLensProps {
  items: Item[];
  availableCents: number;
  focusItemId: string | null;
  onUsesChange: (itemId: string, expectedUses: number) => void;
  onClose: () => void;
}
```

### 4.3 计算 API（`src/core/compute.ts`）

```ts
getAvailableCents(budgetCents, reserveCents): number
priceLens(item, availableCents): ItemCostBreakdown
scenarioTotals(items, availableCents): ScenarioTotals
```

`ItemCostBreakdown`：`{ itemId, budgetShare, balanceAfterCents, costPerUseCents }`。

### 4.4 AI 接口

前端：`requestExplanation(input, signal)` → `POST /api/explain`。
响应：`{ text: string; source: 'ai' | 'fallback' }`。
服务端可选环境变量：`AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL`（OpenAI 兼容）；缺省时返回本地规则文案。
基础计算不依赖 AI，接口失败只显示降级提示。

## 5. 依赖

- 运行时：`react@18.3.1`、`react-dom@18.3.1`
- 开发：`vite@5`、`@vitejs/plugin-react@4`、`typescript@5.6`、`@types/react`、`@types/react-dom`
- 服务端：Node 18+ 内置模块与全局 `fetch`，零第三方依赖
- 未使用 UI 组件库、状态库、路由库、数据库

## 6. 启动方式

本机 Node 未加入 PATH，使用：

```powershell
$env:Path = "D:\DevEco Studio\tools\node;" + $env:Path

# 安装
& "D:\DevEco Studio\tools\node\npm.cmd" install

# 开发：Vite 5173 + API 8787（/api 已代理）
& "D:\DevEco Studio\tools\node\npm.cmd" run dev

# 生产构建与启动
& "D:\DevEco Studio\tools\node\npm.cmd" run build
& "D:\DevEco Studio\tools\node\npm.cmd" start   # http://127.0.0.1:8787
```

只启动前端可用 `npm run dev:web`，只启动 API 可用 `npm run dev:api`。
环境变量不会自动从 `.env` 读取，需注入进程环境（参考 `.env.example`）。

## 7. 验证记录

- `npm run build`（tsc --noEmit + vite build）通过。
- `/api/health` 返回 200；`/api/explain` 无 key 时返回 `source: 'fallback'` 文案。
- 生产静态托管、CSS 资源、SPA 回退均返回 200。
- 浏览器实测通过：
  - 4 题测试 → 结果页 → 主界面三卡渲染；
  - 清空组合 → 空态「添加组合」→ 大逃杀选择 → 组合回传；
  - 价格透镜改 300 次 → 主卡片每次使用成本同步为 ¥4.33；
  - 刷新后 persona、使用次数、组合保持；演示数据徽标与 AI 解读正常。

## 8. 已知问题与限制

1. `src/core/compute.ts`、`battle/BattleTool.tsx`、`lens/PriceLens.tsx`、`services/ai.ts`、`server/index.mjs` 的 `/api/explain` 均为可运行占位，需 B 角色替换为正式实现。
2. 未接入真实模型；无 `AI_API_KEY` 时使用本地规则文案，界面标注「本地生成」。
3. 服务端不自动加载 `.env`，需部署平台或启动前注入环境变量。
4. 演示数据为虚构商品与价格，仅用于展示；重置会清空为空白状态并重新进入测试。
5. 数据仅保存在当前浏览器 localStorage，换浏览器/清缓存会丢失；无账户与同步。
6. 未编写自动化测试，当前依赖构建检查与浏览器手测。
7. 移动端抽屉固定 88vh，超长清单在抽屉内部滚动。
8. 预留金额超过总预算时会被 reducer 自动夹取，界面不弹提示。
9. 偏好测试结果只改文案，不影响任何金额或排序逻辑（设计如此）。

## 9. 交接清单（B 角色）

- [ ] 替换 `src/core/compute.ts`，保持 3 个导出函数签名。
- [ ] 替换 `src/components/battle/BattleTool.tsx`，保留 Props 与 `onCommit`。
- [ ] 替换 `src/components/lens/PriceLens.tsx`，保留 Props 与 `onUsesChange`。
- [ ] 接入真实 `/api/explain`，保留 fallback 与 `source` 字段。
- [ ] 如需新增共享字段，先在 `docs/SPRINT.md` 第 7 节登记，再由 A 修改 `src/shared/types.ts`。
- [ ] 不修改 `src/state/**`、`src/screens/**`、`src/styles.css` 的既有结构（可提需求）。

---

## 10. 第二阶段 intelligence-v2（feat/intelligence-v2）

### 10.1 新增计算模块（B）

- src/core/usage.ts：estimateTotalUses(years, weeklyUses)，每年按 52 周；缺失 / 零值 / 非法输入返回 null，不推算。
- src/core/analysis.ts：
  - buildParallelPaths({ items, budgetCents, reserveCents?, priorityIds?, context? })：固定三条路径 keep-all / recommended / defer，含价值、放弃项、预算影响、目标关系、待考虑问题、可核对依据。
  - analyzePurchase({ priceCents, budgetCents, reserveCents?, uses, alternatives?, usageAssumption? })：预算 / 使用 / 余额 / 机会成本四维；机会成本只与用户填写的其他商品比较。
- src/core/battle.ts：新增 recommendBattlePlan(items, { budgetCents, reserveCents?, priorityIds? })，确定性枚举 ≤6 件，返回推荐 + 淘汰项 + 3 条依据，无随机因素。
- src/core/index.ts 追加 usage / analysis 导出。

### 10.2 组件升级（保留原 Props 与回调）

- BattleTool：使用 Item.importance 作为优先级排序；新增「智能组合」推荐卡（推荐 / 淘汰 / 总支出 / 剩余 / 依据，可采纳或忽略）；淘汰过渡动画（内联样式，未改全局 CSS）。
- PriceLens：保留 onUsesChange；新增机会成本 Stat（与清单内其他商品比较）、使用年限 × 每周频率估算与假设说明；原有预算占比 / 每次成本 / 余额维度不变。

### 10.3 AI 接口

- 响应新增可选 paths（3 条），结构字段与金额由服务端 core 规则计算，模型只填文字；旧客户端忽略该字段，不影响兼容。
- 基础模式同样返回 paths，并保留 notice 明确标注「非 AI 成功生成」。
- 服务端校验：缺少任一路径或字段 → INVALID_RESPONSE → 基础模式；不编造价格、收入、经历、使用频率或回报。
- 密钥仍仅服务端环境变量；未改动 src/shared/types.ts。

### 10.4 验证

- npx tsx --test src/core/__tests__/core.test.ts src/core/__tests__/analysis.test.ts src/services/__tests__/explanation.test.ts：51 条全部通过。
- npx tsc --noEmit：0 错误。
- npm run build：生产构建通过（dist 生成）。
- 未改 App / Home / store / 全局样式 / 共享类型 / package.json / 锁文件。

### 10.5 交给 A 的事项

1. 将 src/core/__tests__/analysis.test.ts 加入 package.json 的 test 脚本（当前已可手动运行）。
2. 若要在主页面展示三条 paths，需要在 ExplanationView 增加只读渲染；本分支未改 Home。
3. 优先级目前复用 Item.importance，未新增共享字段；若需独立优先级字段，请先在 SPRINT 第 7 节登记。
