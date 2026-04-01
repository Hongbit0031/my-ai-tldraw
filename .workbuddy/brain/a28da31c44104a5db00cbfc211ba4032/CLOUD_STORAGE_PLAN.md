# MakingLovart 云存储迁移计划

## 方案选型：微信云开发 CloudBase Web SDK

**核心理由**：一次写好，H5 / 小程序两端通用，免鉴权前端直传。

---

## 一、整体架构

```
                    ┌─────────────────────────────────────┐
                    │          MakingLovart (H5)          │
                    │                                     │
                    │  生成图片 ──┐                        │
                    │  上传素材 ──┼──▶ cloudStorage.ts     │
                    │  用户上传 ──┘    (统一存储服务)       │
                    │                       │              │
                    │                       ▼              │
                    │              @cloudbase/js-sdk        │
                    │              (Supabase 风格 API)      │
                    └───────────────┬─────────────────────┘
                                    │
                                    ▼
                    ┌─────────────────────────────────────┐
                    │     微信云开发 CloudBase              │
                    │     ┌───────────────────────────┐   │
                    │     │  云存储 (Cloud Storage)    │   │
                    │     │  ┌─────────────────────┐  │   │
                    │     │  │ assets/character/  │  │   │
                    │     │  │ assets/scene/      │  │   │
                    │     │  │ assets/prop/       │  │   │
                    │     │  │ generations/       │  │   │
                    │     │  │ boards/{id}/       │  │   │
                    │     │  │ uploads/           │  │   │
                    │     │  └─────────────────────┘  │   │
                    │     └───────────────────────────┘   │
                    └─────────────────────────────────────┘
```

## 二、存储路径规划

| 场景 | 云端路径 | 文件名规则 |
|------|---------|-----------|
| 素材库图片 | `assets/{category}/{id}.webp` | `{category}` = character/scene/prop |
| AI 生成图片 | `generations/{year}/{month}/{id}.webp` | 按月分目录 |
| 画布图片元素 | `boards/{boardId}/{elementId}.webp` | 按画布隔离 |
| 用户上传图片 | `uploads/{year}/{month}/{timestamp}_{random}.webp` | 时间戳 + 随机串 |

## 三、数据模型变更

### 3.1 AssetItem（素材项）

```typescript
// 之前
interface AssetItem {
  id: string;
  name?: string;
  category: AssetCategory;
  dataUrl: string;        // ← Base64，占空间大
  mimeType: string;
  width: number;
  height: number;
  createdAt: number;
}

// 之后
interface AssetItem {
  id: string;
  name?: string;
  category: AssetCategory;
  dataUrl?: string;       // 本地缓存（向后兼容）
  cloudPath: string;      // 云端路径
  fileID?: string;        // CloudBase fileID
  cloudUrl?: string;      // CDN 访问 URL（getTempFileURL 获取）
  mimeType: string;
  width: number;
  height: number;
  createdAt: number;
}
```

### 3.2 ImageElement（画布图片元素）

```typescript
// 之前
interface ImageElement {
  type: 'image';
  href: string;           // ← 可能是 Base64 data URL
  width: number;
  height: number;
  mimeType: string;
}

// 之后
interface ImageElement {
  type: 'image';
  href: string;           // 优先使用 cloudUrl，兼容本地 blob/data URL
  cloudPath?: string;     // 云端路径
  fileID?: string;        // CloudBase fileID
  width: number;
  height: number;
  mimeType: string;
}
```

### 3.3 GenerationHistoryItem（生成历史）

```typescript
// 之前
interface GenerationHistoryItem {
  id: string;
  dataUrl: string;        // ← Base64
  // ...
}

// 之后
interface GenerationHistoryItem {
  id: string;
  dataUrl?: string;       // 本地缓存
  cloudPath?: string;     // 云端路径
  fileID?: string;
  cloudUrl?: string;
  // ...
}
```

## 四、新增文件清单

### 4.1 `services/cloudStorage.ts` — 核心存储服务

```typescript
/**
 * CloudBase 云存储服务
 * 
 * 职责：
 * 1. 初始化 CloudBase SDK
 * 2. 封装上传（uploadFile）、下载（downloadFile）、删除（deleteFile）
 * 3. 封装 getTempFileURL 获取 CDN 链接
 * 4. 统一错误处理
 * 5. 上传进度回调
 * 
 * API 风格：使用 Supabase 风格 API（推荐）
 *   app.storage.from().upload(path, file)
 *   app.storage.from().download(fileID)
 *   app.storage.from().remove([fileID])
 *   app.storage.from().createSignedUrl(fileID, expiresIn)
 */

// 核心方法
export function initCloudBase(envId: string, accessKey?: string): CloudBaseApp
export async function uploadImage(file: File | Blob, cloudPath: string, onProgress?: (p: number) => void): Promise<UploadResult>
export async function downloadImage(fileID: string): Promise<Blob>
export async function deleteFile(fileID: string): Promise<void>
export async function getCloudUrl(fileID: string, expiresIn?: number): Promise<string>
export async function uploadDataUrl(dataUrl: string, cloudPath: string): Promise<UploadResult>

// 类型
interface UploadResult {
  fileID: string;
  cloudPath: string;
  fullPath: string;
}
```

### 4.2 `src/store/cloud-store.tsx` — CloudBase 状态管理

```typescript
/**
 * CloudBase 状态管理
 * 
 * 职责：
 * 1. 管理 CloudBase 初始化状态（init / ready / error）
 * 2. 管理 envId / accessKey 配置
 * 3. 提供 CloudBaseContext 给子组件
 * 4. 提供便捷 Hook: useCloudStorage()
 */

// 核心导出
export function CloudBaseProvider({ children, envId, accessKey })
export function useCloudBase(): { app, isReady, error, uploadImage, getCloudUrl }
```

### 4.3 `utils/cloudHelpers.ts` — 工具函数

```typescript
/**
 * 云存储辅助工具
 */

// Base64 dataUrl → Blob
export function dataUrlToBlob(dataUrl: string): Blob

// Base64 dataUrl → File
export function dataUrlToFile(dataUrl: string, filename: string): File

// 生成云端路径
export function makeAssetCloudPath(category: string, id: string, ext?: string): string
export function makeGenerationCloudPath(id: string): string
export function makeBoardImageCloudPath(boardId: string, elementId: string): string
export function makeUploadCloudPath(filename: string): string

// 图片格式转换（可选：生成 WebP 以减小体积）
export async function convertToWebp(blob: Blob, quality?: number): Promise<Blob>

// 迁移工具：批量上传本地 dataUrl 到云端
export async function migrateDataUrlToCloud(items: Array<{id: string, dataUrl: string}>, pathMaker: (id: string) => string): Promise<Map<string, UploadResult>>
```

## 五、现有文件改动

### 5.1 `types.ts`
- `AssetItem` 新增 `cloudPath`, `fileID`, `cloudUrl` 字段，`dataUrl` 改为可选
- `ImageElement` 新增 `cloudPath`, `fileID` 字段
- `GenerationHistoryItem` 新增 `cloudPath`, `fileID`, `cloudUrl` 字段，`dataUrl` 改为可选

### 5.2 `utils/assetStorage.ts`
- `addAsset()`: 新增素材时，自动上传到云端，存储 `cloudPath`/`fileID`
- `removeAsset()`: 删除素材时，同步删除云端文件
- 保存到 localforage 时只存 `cloudPath`（不再存 Base64）
- 加载时，通过 `getCloudUrl` 获取展示 URL

### 5.3 `utils/boardStorage.ts`
- 保存画布元素时，`ImageElement.href` 优先存 `cloudUrl`
- 加载画布时，如果 `href` 是 `cloud://` 开头，直接使用（已有 CDN 链接）

### 5.4 `utils/generationHistory.ts`
- `addHistory()`: 生成图片后自动上传到云端
- 保存历史时只存 `cloudPath`

### 5.5 `App.tsx`
- AI 生成图片回调：生成后调用 `uploadImage` 上传，获取 `fileID` 和 `cloudUrl`
- 拖放图片上传：用户拖入图片后上传到云端
- 素材添加：从素材库添加到画布时使用 `cloudUrl`
- 移除大量 `dataUrl` 相关逻辑，改用 `cloudUrl` / `cloudPath`

### 5.6 各组件适配

| 组件 | 改动 |
|------|------|
| `LayerPanel.tsx` | 缩略图 src 适配 cloudUrl |
| `RightPanel.tsx` | 素材卡片 src 适配 cloudUrl |
| `BoardPanel.tsx` | 画布图片列表适配 |
| `NodeWorkflowPanel.tsx` | 节点缩略图适配 |
| `PromptBar.tsx` | 图片预览适配 |
| `RichPromptEditor.tsx` | 图片附件适配 |
| `CanvasSettings.tsx` | 图片设置面板适配 |

## 六、向后兼容 & 迁移策略

### 6.1 旧数据兼容

应用启动时检测本地存储中是否有 `dataUrl` 但没有 `cloudPath` 的数据：
- 如果有，后台静默上传到云端（带进度提示）
- 上传完成后更新本地记录，移除 `dataUrl`
- 使用 `v2` 版本化存储键：`making.assetLibrary.v2`、`making.board.v2`

### 6.2 离线降级

- CloudBase 不可用时（网络错误 / 未配置 envId），自动降级到本地存储
- 本地使用 `dataUrl` 或 `blob:` URL 展示图片
- 恢复在线后，后台补传

### 6.3 小程序迁移

H5 → 小程序迁移时：
- `@cloudbase/js-sdk` → `wx.cloud`（原生 API）
- `app.storage.from().upload()` → `wx.cloud.uploadFile()`
- 其余业务逻辑不变，因为数据模型已经标准化

## 七、配置项

```typescript
// env.example 新增
VITE_CLOUDBASE_ENV_ID=your-env-id
VITE_CLOUDBASE_ACCESS_KEY=your-publishable-key  // 可选，匿名登录不需要
```

## 八、依赖安装

```bash
npm install @cloudbase/js-sdk
```

## 九、实施顺序

1. ✅ 安装依赖 + 创建 `services/cloudStorage.ts`
2. ✅ 创建 `utils/cloudHelpers.ts` 工具函数
3. ✅ 改造 `types.ts` 类型定义
4. ✅ 创建 `src/store/cloud-store.tsx` 状态管理
5. ✅ 改造 `utils/assetStorage.ts`（素材库）
6. ✅ 改造 `utils/generationHistory.ts`（生成历史）
7. ✅ 改造 `utils/boardStorage.ts`（画布存储）
8. ✅ 改造 `App.tsx`（生成/上传/展示逻辑）
9. ✅ 改造各组件适配
10. ✅ 测试 + 清理

## 十、风险点

| 风险 | 缓解措施 |
|------|---------|
| CloudBase SDK 体积较大（~200KB） | 使用分模块引入：`@cloudbase/js-sdk/storage` |
| 旧版 SDK GitHub 已归档 | 使用 npm 包 2.27.1（仍在维护） |
| 上传大文件可能超时 | 大文件用 `createSignedUploadUrl` + HTTP PUT |
| 临时 URL 有有效期 | 默认 7 天，图片类可设 `cacheControl: max-age=2592000` |
| 匿名登录有频率限制 | H5 阶段够用，转小程序后用微信登录 |
