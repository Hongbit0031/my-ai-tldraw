# MakingLovart 项目记忆

## 项目基本情况

- **项目名**：MakingLovart
- **技术栈**：React 19 + TypeScript + Vite 6 + TipTap + localforage
- **定位**：AI 创作白板工具（生图/生视频/提示词增强）
- **阶段**：可持续迭代原型阶段，主骨架已成型

## 核心架构

- `App.tsx`：巨型组件（问题），包含画布/生成/UI/provider 所有状态（已减少 ~200 行）
- `src/store/provider-store.tsx`：useReducer 管理 provider 配置，有加密 vault
- `src/store/preferences-store.tsx`：用户偏好设置（已接管面板最小化状态）
- `services/aiGateway.ts`：多 provider 路由（Google/OpenAI/Anthropic/Stability/Qwen），支持显式 provider 参数
- `services/geminiService.ts`：Google Gemini/Imagen/Veo 调用封装
- `utils/rasterize.ts`：SVG→Canvas 光栅化工具（2026-04-01 新增）
- `utils/localforageStore.ts`：统一存储层（已迁移离 localStorage）
- `utils/assetStorage.ts` / `utils/generationHistory.ts` / `utils/boardStorage.ts`：各领域存储工具

## 已知技术债（按优先级）

1. `App.tsx` 过于巨型，需拆为 4 个自定义 Hook
2. `AssetItem.dataUrl` Base64 在 React state 中，应移到 Blob store
3. `@ 引用` 是脆弱的文本约定，应升级为 Tiptap 结构化 mention

## 已完成改进（2026-04-01）

- ✅ 提取 `utils/rasterize.ts`，消除 SVG→Canvas 重复代码（App.tsx 减少 ~200 行）
- ✅ `generateId` 改为 `crypto.randomUUID()`（App.tsx + graph.ts）
- ✅ `aiGateway.ts` 支持显式 `provider` 参数，路由更可靠
- ✅ 修复关键 useCallback 依赖数组，启用 React.memo 优化
- ✅ 面板最小化状态迁移到 `preferences-store`，统一持久化

## 优秀决策（保留）

- useReducer + stripApiKey + vault 加密存储 API Key
- 版本化 Storage Key (.v1)
- migrateIfNeeded 历史数据兼容
- TypeScript discriminated union Element 类型
- cancelled 标志防异步竞态

## 输出文档

- `REVIEW.md`：产品层面的反思与优先级（团队自写）
- `代码注释总结.md`：核心模块注释规范
- `TECH_GUIDE.md`：资深工程师技术指导手册（2026-04-01 生成）
- `tech-guide.html`：可交互 HTML 版报告

## 下一步优先级

Phase 1（大部分完成）：✅ 统一 rasterize、✅ 改 generateId、✅ provider 路由改进、✅ useCallback 修复、✅ 面板状态迁移、**待做**：拆 App.tsx → 4 Hook、加 ESLint  
Phase 2：@ 结构化，首尾帧工作流  
Phase 3：Blob store，Immer patch，Vite 分包
