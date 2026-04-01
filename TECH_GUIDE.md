# MakingLovart · 资深工程师技术指导手册

> 本文档基于对项目代码的完整审查，提供从"能跑"到"可持续"的系统性升级路径。  
> 不是评分，是帮你们找到下一步真正值得投入的地方。

---

## 一、先说结论：你们做对了什么

在给建议之前，先说值得肯定的决策——这些判断是正确的，要守住：

| ✅ 做得好 | 为什么对 |
|---|---|
| `useReducer` 管理 ProviderStore | 比 `useState` 嵌套 callback 更可预测，action 可追踪 |
| `localforage` 替代 `localStorage` | 异步 + IndexedDB 支持，大图不会爆容量，方向完全正确 |
| `stripApiKey` 分离内存和持久化 | API Key 不落盘，安全意识值得推广到整个项目 |
| 版本化 Storage Key（`.v1`）| 做了这个就不会在数据格式升级时爆炸 |
| 迁移逻辑（`migrateIfNeeded`）| 新旧格式兼容，用户数据不会丢，这是很多项目忽视的细节 |
| `React.memo` 包裹 RightPanel | 有意识地优化渲染，说明你们在想性能 |
| TypeScript discriminated union（`Element` 类型） | 让每个 element type 有独立的类型分支，IDE 能推断 |

---

## 二、当前代码的主要问题

### 问题 1：`App.tsx` 是一个巨型组件

**现状**：画布状态、生成状态、UI 状态、provider 路由全都堆在 `AppInner`。

**后果**：
- 改一个按钮的显示逻辑，可能触发整个 canvas 重渲染
- 任何一个 `useState` 更新都重跑整个组件的 render 函数
- 新加功能无处安放，只能继续往上堆

**建议拆分方向**：

```
App.tsx
├── hooks/
│   ├── useCanvasState.ts      ← 元素、历史、选中状态
│   ├── useGenerationState.ts  ← 生成中/完成/失败状态
│   ├── useBoardState.ts       ← Board 切换、持久化
│   └── usePanelState.ts       ← 面板开关、宽度、收起
```

每个 hook 只管自己那一块。`App.tsx` 变成一个纯粹的"组装层"。

**示例改造**：

```typescript
// 改造前：全部塞在 AppInner
const [elements, setElements] = useState<Element[]>([]);
const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
const [generationLoading, setGenerationLoading] = useState(false);
const [rightPanelOpen, setRightPanelOpen] = useState(true);
// ... 再加 50 个 state

// 改造后：各司其职
function AppInner() {
    const canvas = useCanvasState();
    const generation = useGenerationState();
    const panels = usePanelState();
    const boards = useBoardState();
    
    return <Layout canvas={canvas} generation={generation} panels={panels} />;
}
```

---

### 问题 2：两处 `rasterizeElement` 代码几乎一样

`App.tsx` 里有 `rasterizeElement`（单个）和 `rasterizeElements`（多个），SVG 渲染逻辑重复了两遍。每次改一处逻辑，要改两遍，迟早会出现不一致。

**建议**：用"合并再切割"的方式统一：

```typescript
// utils/rasterize.ts
// 提取为独立工具文件

export function renderElementsToSvg(elements: RasterizableElement[], options: { padding?: number } = {}): string {
    const padding = options.padding ?? 10;
    const bounds = computeBoundingBox(elements);
    const parts = elements.map(el => renderElementSvgFragment(el, bounds, padding));
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width + padding * 2}" height="${bounds.height + padding * 2}">${parts.join('')}</svg>`;
}

// 单个元素就是 elements 数组里只有一项
export const rasterizeElement = (el) => rasterizeElements([el]);
export const rasterizeElements = (els) => svgToCanvas(renderElementsToSvg(els));
```

---

### 问题 3：`generateId` 是个自制品，有潜在碰撞风险

```typescript
// 现在的写法
const generateId = () => `id_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
```

问题：`Date.now()` 精度在快速批量创建时可能相同，`Math.random()` 不是加密安全的。

**建议**：直接用 `crypto.randomUUID()`，浏览器原生支持，无需依赖：

```typescript
const generateId = () => crypto.randomUUID();
```

如果需要更短的 ID，可以用：

```typescript
const generateId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);
```

---

### 问题 4：`useCallback` 依赖数组有遗漏风险

在 `provider-store.tsx` 里，`addProfile` 的 `useCallback` 依赖数组是空的 `[]`，但它内部的 `dispatch` 其实来自 `useReducer`（虽然 dispatch 是稳定的，但这个习惯会导致以后加了真正的依赖也容易遗漏）：

```typescript
// 现状
const addProfile = useCallback(
    (draft: ...) => { dispatch(...) },
    [], // ← 空依赖
);
```

**建议**：统一加 ESLint `react-hooks/exhaustive-deps` 规则，让工具帮你检查，不要靠记忆。

---

### 问题 5：`@` 引用的文本 token 本质上是一个脆弱的约定

**现状**：引用是纯文本占位符（比如 `@角色A`），用户可以手动编辑破坏映射关系。

**正确做法**（中期）：升级为**结构化数据**，参考 Notion/Linear 的做法：

```typescript
// 引用不应该是字符串，而是结构化节点
interface AtMention {
    type: 'mention';
    elementId: string;       // 对应白板元素 ID
    displayLabel: string;    // 展示文字（只读）
    snapshotDataUrl?: string; // 可选：快照，防止元素被删后引用断裂
}

// Tiptap 已经有 mention extension，你们用了对的依赖
// 接下来只需要在 renderHTML/toJSON 时序列化结构，而不是纯文本
```

---

### 问题 6：`aiGateway.ts` 的 provider 路由有隐患

`inferProviderFromModel` 用正则匹配模型名来推断 provider：

```typescript
export function inferProviderFromModel(model: string): AIProvider {
    if (/^(gemini|imagen|veo)/i.test(model)) return 'google';
    if (/^(dall-e|gpt-image|gpt-4o)/i.test(model)) return 'openai';
    // ...
}
```

**问题**：
1. 用户如果给模型取个奇怪的名字就会路由错误
2. 加新 provider 时需要改这个函数，不符合开闭原则

**建议**：路由依据应该是 **profile 上已明确的 `provider` 字段**，而不是猜模型名：

```typescript
// 调用时传入 profile，而不是只传 model string
export async function generateImageWithProvider(
    prompt: string,
    model: string,
    profile: ProviderProfile,  // ← 已经有 provider 信息
): Promise<GenerationResult> {
    switch (profile.provider) {
        case 'google': return generateWithGoogle(prompt, model, profile);
        case 'openai': return generateWithOpenAI(prompt, model, profile);
        // ...
    }
}
```

---

### 问题 7：Base64 图片全部塞进 React state

**现状**：`AssetItem.dataUrl` 是 base64 字符串，直接放在 React state 里，会导致：
- 每次 re-render 都携带大量数据
- useMemo/useCallback 的依赖比较会变慢（对象比较是浅比较但字符串比较是长字符串）
- 数十张图片后内存压力明显

**建议**：把大数据移出 state，用 ID 引用：

```typescript
// 用 localforage 单独存图片 blob
// state 里只存 ID

interface AssetItem {
    id: string;
    name?: string;
    category: AssetCategory;
    // ❌ dataUrl: string;       ← 移除
    mimeType: string;
    width: number;
    height: number;
    createdAt: number;
}

// 图片单独存储，用时按 ID 读取
const getAssetUrl = (id: string) => assetBlobStore.getItem<Blob>(id).then(URL.createObjectURL);
```

---

## 三、React 开发最佳实践清单

这是针对你们项目现状总结的核心规范，建议贴在团队 Wiki：

### 3.1 状态粒度原则

```typescript
// ❌ 坏：一个 useState 装多个相关状态
const [panelState, setPanelState] = useState({
    isOpen: true,
    width: 280,
    activeTab: 'generate',
    isResizing: false,
});
// 更新一个字段要 spread 整个对象，性能浪费

// ✅ 好：各自独立，更新不互相干扰
const [isPanelOpen, setIsPanelOpen] = useState(true);
const [panelWidth, setPanelWidth] = useState(280);
const [activeTab, setActiveTab] = useState<Tab>('generate');
// 或者用 useReducer 管理有关联的一组状态
```

### 3.2 useEffect 的正确使用边界

```typescript
// ❌ 坏：在 useEffect 里做数据派生
useEffect(() => {
    const sorted = items.sort(...);
    setSortedItems(sorted);
}, [items]);

// ✅ 好：数据派生用 useMemo，不需要 effect
const sortedItems = useMemo(() => [...items].sort(...), [items]);
```

```typescript
// ❌ 坏：遗漏清理函数导致内存泄漏
useEffect(() => {
    window.addEventListener('resize', handleResize);
    // 忘了 return
}, []);

// ✅ 好：永远提供清理
useEffect(() => {
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
}, [handleResize]); // 注意 handleResize 也要是稳定引用
```

### 3.3 异步操作的竞态处理

你们已经在 `useEffect` 里做了 `cancelled` 标志，这是对的！但建议统一封装：

```typescript
// 你们现有的模式（正确）：
useEffect(() => {
    let cancelled = false;
    (async () => {
        const data = await fetchData();
        if (cancelled) return;  // ✅ 防止组件卸载后 setState
        setData(data);
    })();
    return () => { cancelled = true; };
}, []);

// 也可以用 AbortController（更现代）：
useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
        .then(r => r.json())
        .then(data => setData(data))
        .catch(err => { if (err.name !== 'AbortError') setError(err); });
    return () => controller.abort();
}, [url]);
```

### 3.4 TypeScript 类型守卫

你们的 `Element` discriminated union 是对的，但要配合正确的类型守卫使用：

```typescript
// 定义类型守卫
const isImageElement = (el: Element): el is ImageElement => el.type === 'image';
const isVideoElement = (el: Element): el is VideoElement => el.type === 'video';

// switch 里 TypeScript 能完整推断
function processElement(el: Element) {
    switch (el.type) {
        case 'image':
            // el 在这里是 ImageElement，有 href 属性
            console.log(el.href); // ✅ 类型安全
            break;
        case 'path':
            // el 在这里是 PathElement
            console.log(el.points); // ✅ 类型安全
            break;
        // ...
        default:
            // 如果加了新 type 但没处理，这里会有 TS 错误提醒你
            const _exhaustive: never = el;
    }
}
```

---

## 四、性能优化的实际清单

按优先级排序，先做收益大的：

### P0：减少不必要的 re-render

**问题**：`App.tsx` 里很多回调函数没有用 `useCallback`，每次 render 都是新函数引用，导致子组件 `React.memo` 失效。

```typescript
// ❌ 每次 render 都是新函数
const handleElementUpdate = (id: string, patch: Partial<Element>) => {
    setElements(prev => prev.map(el => el.id === id ? { ...el, ...patch } : el));
};

// ✅ 用 useCallback 包裹，memo 子组件才有效
const handleElementUpdate = useCallback((id: string, patch: Partial<Element>) => {
    setElements(prev => prev.map(el => el.id === id ? { ...el, ...patch } : el));
}, []); // setElements 的 updater 版本不需要依赖 elements
```

### P1：SVG Canvas 渲染优化

画布元素多时，每帧重渲染所有元素很费。可以考虑：

```typescript
// 只重渲染有变化的元素
// 把每个元素做成独立的 React.memo 子组件
const CanvasElement = React.memo(({ element, isSelected }: Props) => {
    // 只有这个元素的数据变化时才重渲染
}, (prev, next) => {
    return prev.element === next.element && prev.isSelected === next.isSelected;
});
```

### P2：大包优化（Vite）

你们已经知道打包体积大，这是现有的快速解法：

```typescript
// vite.config.ts
export default defineConfig({
    build: {
        rollupOptions: {
            output: {
                manualChunks: {
                    'vendor-react': ['react', 'react-dom'],
                    'vendor-tiptap': ['@tiptap/react', '@tiptap/core', '@tiptap/starter-kit'],
                    'vendor-google': ['@google/genai'],
                }
            }
        }
    }
});
```

---

## 五、架构演进路线图

按照 REVIEW.md 里的优先级，结合代码实际情况，建议这个顺序：

```
Phase 1（2-3周）：打稳地基
├── 拆分 App.tsx → 4个自定义 Hook
├── 统一 rasterize 工具函数
├── 加 ESLint react-hooks 规则
└── generateId 改用 crypto.randomUUID()

Phase 2（3-4周）：核心功能升级
├── @ 引用升级为结构化 Tiptap 节点
├── provider 路由改为基于 profile.provider
├── 首尾帧工作流补齐
└── 统一错误处理层

Phase 3（持续）：数据架构升级
├── AssetItem 图片数据移出 state → Blob store
├── 画布 undo/redo 用 Immer patch（减少深拷贝）
└── 项目级存档和导出
```

---

## 六、团队协作建议

### 代码审查重点清单

每次 PR 检查这几项：

- [ ] 新加的 `useEffect` 有没有清理函数？
- [ ] 新加的 `useCallback` 依赖数组是否完整？
- [ ] 新加的 state 是否应该放在更靠近使用处的组件？
- [ ] 有没有直接修改原对象？（应该总是返回新对象）
- [ ] TypeScript 有没有用 `any` 绕过类型检查？

### ESLint 配置建议

```json
{
  "rules": {
    "react-hooks/rules-of-hooks": "error",
    "react-hooks/exhaustive-deps": "warn",
    "@typescript-eslint/no-explicit-any": "warn",
    "no-console": ["warn", { "allow": ["warn", "error"] }]
  }
}
```

### 提交信息规范

```
feat: 添加首尾帧工作流
fix: 修复 @ 引用在中文输入法下的光标跳动
refactor: 拆分 App.tsx 为独立 hooks
perf: 减少 Canvas 组件不必要的重渲染
```

---

## 七、一句话总结

> 你们的项目在**正确的轨道**上——方向对、依赖选得好、有安全意识。  
> 现在需要的不是推倒重来，而是补上**状态边界**和**工具函数复用**这两块短板。  
> 按 Phase 1 的清单做完，迭代速度会明显提升。

---

*文档版本：2026-04-01*  
*基于 MakingLovart 当前 main 分支代码审查*
