# MakingLovart 完整迭代方案

## 1. 文档目标

这份方案用于把 `MakingLovart` 从“可运行的 AI 白板原型”推进到“可持续迭代的 AI 创意工作台”。

规划原则：

- 设计规范以 Apple Human Interface Guidelines 为主，统一视觉语言、信息层级、交互反馈与可访问性。
- 功能能力以 Lovart 当前公开产品能力为主要对标对象，覆盖创意生成、画布组织、编辑回流、故事板与品牌化工作流。
- 在对标基础上加入适合本项目的差异化优化，不做单纯仿制。

---

## 2. 当前项目现状判断

结合仓库当前结构，项目已经具备一个较完整的雏形：

- 无限画布与基础绘制工具已经成立。
- `PromptBar` 已经是主创作入口，支持 `@` 引用、附件、模型选择、比例与分辨率切换。
- `WorkspaceSidebar`、`LayerPanel`、`RightPanel`、`AssetLibraryPanel`、`InspirationPanel` 已经形成“左工作区 / 中画布 / 右资源”的基础框架。
- 已经开始接入多模型、多 Provider、画板持久化、素材库与生成历史。

但目前仍处在“强原型、弱产品”的阶段，主要问题集中在：

### 2.1 产品层

- 核心工作流还偏“功能拼接”，缺少统一的主任务流。
- 白板、生成、编辑、资产、历史之间的闭环已经出现，但入口与反馈还不够统一。
- 还没有真正形成面向专业创作者的“项目级工作空间”。

### 2.2 交互层

- 画布、底部输入、右侧资产区都有输入权，主次关系尚可继续拉开。
- `@` 引用目前可用，但本质仍偏文本映射，不够结构化。
- 不同面板的密度、圆角、层级、阴影、按钮语义尚未形成统一系统。

### 2.3 工程层

- `App.tsx` 依然过重，画布状态、生成逻辑、面板状态、持久化、Provider 调度耦合较高。
- 数据层仍以本地持久化为主，适合原型，不适合项目级版本管理。
- Provider 能力抽象尚不完整，视频、图像编辑、引用生成、错误处理还未形成统一能力表。

结论：现在最需要的不是继续叠加按钮，而是先把“产品骨架、设计系统、工作流抽象、状态架构”四件事立住。

---

## 3. 目标产品定义

### 3.1 产品定位

MakingLovart 的目标不应只是“另一个 AI 生图工具”，而应定义为：

**一个以无限画布为中心、以对话式 AI 为驱动、面向视觉创作全流程的创意操作系统。**

### 3.2 核心价值

- 让用户在一个统一界面里完成想法整理、参考收集、提示编排、图片生成、图像编辑、视频扩展、故事板组织与结果导出。
- 让 AI 不是孤立的聊天框，而是直接作用于画布对象、工作流节点和项目资产。
- 让“生成结果”天然成为“画布资产”和“项目记忆”。

### 3.3 目标用户

- AI 视觉创作者
- 品牌设计师 / 营销团队
- 内容工作室 / 短视频团队
- 独立创作者 / 创意策划 / 导演型用户

---

## 4. 对标 Lovart 的目标能力版图

结合 Lovart 官网、公开介绍与 changelog，可以把需要重点对齐的能力分为 6 个大模块。

### 4.1 创作入口

- 对话式创作输入
- 多图参考驱动生成
- 画布内编辑命令
- 从生成结果直接回流画布

### 4.2 资产与项目

- 项目级资产库
- 风格 / 角色 / 品牌素材沉淀
- 历史结果可复用
- 支持从参考到产出的持续演进

### 4.3 图像编辑

- 选中元素后直接改图
- 局部区域编辑
- 扩图 / 重绘 / 风格迁移 / 去背景 / 智能替换
- 结果保留版本关系

### 4.4 叙事与视频

- 关键帧 / 首尾帧视频
- 多镜头故事板
- 从图片集到视频草案
- 画布中的镜头顺序管理

### 4.5 品牌与模板

- 风格锁定
- 品牌色 / 字体 / 语气 / 视觉 DNA
- 模板化产出
- 面向广告、社媒、演示稿的批量延展

### 4.6 协作与输出

- 项目保存与版本回溯
- 导出成作品包、故事板、分享链接
- 结果可再次编辑、重混、组合

---

## 5. Apple 风格设计规范落地原则

这里不是简单做“苹果视觉皮肤”，而是把 Apple HIG 的方法论转译到 Web 创作工具中。

### 5.1 设计原则

1. **Clarity**
   所有主操作必须一眼可判断。
   Prompt、选中态、当前模式、当前目标对象要始终清晰。

2. **Deference**
   UI 服务内容，不能抢用户画布。
   工具栏、面板、浮层必须让位于作品本身。

3. **Depth**
   用材质、阴影、模糊、层级和过渡建立空间关系。
   但动效必须克制，优先帮助理解，不做炫技。

### 5.2 信息架构建议

采用稳定的三段式工作台：

- 左侧：Workspace 与 Navigation
- 中央：Canvas Stage
- 右侧：Inspector / Assets / History / AI Details
- 底部：Primary Composer

其中底部输入区必须是唯一的主创作入口，右侧输入能力只能作为“上下文增强”，不能再次形成平行主入口。

### 5.3 视觉系统建议

#### Typography

- 英文优先 `SF Pro Display` / `SF Pro Text`
- 中文优先 `PingFang SC`
- Web 回退保留系统字体
- 标题、面板标题、数据标签、辅助说明需要明确分级

建议字号层级：

- 24/28: 页面级标题
- 20/24: 画板标题、主面板标题
- 17/22: 关键功能标题
- 15/20: 正文主文本
- 13/18: 辅助文本、表单说明
- 11/16: 元数据、标签

#### Color & Material

- 亮色模式以暖灰白和轻微蓝灰为基底，不要纯白硬切。
- 深色模式以中性炭黑为底，避免蓝紫偏色。
- 面板使用半透明材质 + 轻模糊，但只用于浮层和悬浮容器，不要整个画面都玻璃化。
- 主强调色建议控制为单一系统蓝，品牌扩展色仅用于内容，不用于系统导航。

#### Shape

- 一级浮层圆角：20-28
- 二级卡片圆角：16-20
- 小型控件圆角：10-14
- 图标按钮尽量统一圆角与内边距，减少视觉噪音

#### Shadow

- 面板阴影分为轻、中、重三档
- 选中态优先使用描边和背景材质变化，不依赖重阴影

### 5.4 控件与交互规范

#### Toolbar

- 左侧工具栏默认只保留最常用工具
- 次级工具进入分组弹层
- 当前模式必须有强状态反馈
- 支持长按或右键展开更多同类工具

#### Sidebar

- 左侧工作区建议采用 Apple 风格 source list
- 一级是项目与画板，二级是智能分组、最近使用、收藏、历史
- 支持拖拽排序、重命名、批量操作

#### Inspector

- 右侧统一为上下文检查器
- 未选中对象时显示项目、风格、模型、历史
- 选中对象时切换为对象属性、AI 操作、版本关系、引用来源

#### Search / Command

- 增加全局 Command Bar
- 支持搜索画板、元素、模型、模板、历史操作、命令
- 命令面板是 Apple 风格高效入口的关键补充

#### Menus / Context Actions

- 所有右键菜单遵循“少而准”
- 永远先放当前对象最可能的操作
- 破坏性操作必须独立分组

### 5.5 动效规范

- 面板出现：150-250ms，轻微上浮 + 透明度过渡
- 工具切换：仅反馈状态，不做大位移动画
- 画布对象操作：优先即时响应，AI 异步反馈通过 job 状态表达
- 支持 `prefers-reduced-motion`

### 5.6 可访问性规范

- 所有核心操作必须可键盘访问
- 关键按钮、图标、切换、画板项需补齐 `aria-label`
- 焦点态要明确，不可只依赖颜色变化
- 文本与背景对比度满足可读性要求
- 画布操作补齐快捷键提示

---

## 6. 目标产品结构重构

建议把产品结构从“多个功能面板拼装”升级为以下五层：

### 6.1 Workspace Layer

- 项目
- 画板
- 文件夹 / 分组
- 最近打开
- 收藏模板

### 6.2 Canvas Layer

- 无限画布
- 多选 / 分组 / 对齐 / 吸附
- 镜头帧 / 分镜容器
- 对象级引用与关系

### 6.3 AI Composer Layer

- 主 Prompt 输入
- 结构化引用 Token
- 风格锁
- 角色锁
- 品牌锁
- 输出模式切换

### 6.4 Inspector Layer

- 对象属性
- 生成参数
- AI 编辑动作
- 历史版本
- 模型与成本信息

### 6.5 Asset & Memory Layer

- 参考图
- 生成历史
- 品牌资产
- 风格模板
- 项目记忆

---

## 7. 迭代总路线

建议分为 5 个阶段推进，每个阶段有明确目标、验收标准与依赖边界。

## Phase 0：基础治理

### 目标

先解决当前原型扩展中的系统性风险，保证后续迭代不继续堆债。

### 交付项

- 拆分 `App.tsx`
- 建立统一状态层
- 建立 Provider capability map
- 本地存储统一迁移到 IndexedDB 方案
- 统一 design token
- 补齐基础埋点与错误边界

### 建议拆分

- `canvas-store`
- `workspace-store`
- `generation-store`
- `asset-store`
- `ui-shell-store`
- `provider-store`

### 验收标准

- 主流程代码从单体组件拆出
- 新增 Provider 或新增生成模式不再需要在多个 UI 组件中硬编码
- 历史、资产、画板、配置拥有统一持久化接口

---

## Phase 1：Apple 风格工作台重构

### 目标

把当前界面升级为真正稳定的 Apple 风格创作工作台。

### 交付项

- 左侧 `WorkspaceSidebar` 重构为 source list 风格
- 左工具栏视觉统一，减少噪音
- 右侧 `RightPanel` 统一为 Inspector
- 底部 `PromptBar` 变为主创作 Dock
- 统一面板材质、圆角、阴影、边框、动效
- 统一 Light / Dark 主题语义

### 重点改造

#### 左侧

- 画板列表
- 最近项目
- 智能分组
- 资源入口
- 项目设置入口

#### 中央

- 画布顶部增加上下文标题栏
- 显示当前项目、当前画板、缩放、选择状态

#### 右侧

- 分为 `Inspect` / `Assets` / `History` / `Model`
- 根据选中对象自动切换默认 Tab

#### 底部

- 主输入框支持模式切换：创建、编辑、视频、故事板
- 输入框支持结构化引用 chips
- 结果状态支持队列展示

### 验收标准

- 任意时刻用户都能看懂“我现在在哪个画板、选中了什么、正在用什么模式、下一步该做什么”
- 整体界面密度统一
- 画布可视面积显著提升

---

## Phase 2：Lovart 核心能力对齐

### 目标

把当前项目从“AI 白板”升级为“AI 创意生产工作流”。

### 交付项

- 结构化引用系统 2.0
- 对象级图像编辑
- 结果回流画布
- 多图参考生成
- 视频工作流增强
- 版本链路与可回退编辑

### 关键功能

#### 1. 结构化引用

- `@元素` 不再只是文本，而是对象 token
- token 持有元素 ID、类型、缩略图、描述快照
- 删除对象后给出 token 失效提示
- 多图引用时支持顺序与权重

#### 2. 对象级 AI 编辑

- 选中图片后直接出现 Quick Edit
- 常见动作：
  - 重绘
  - 扩图
  - 去背景
  - 替换主体
  - 风格统一
  - 清晰度增强

#### 3. 版本关系

- 每次生成和编辑都保留 parent-child 关系
- 支持回看“原图 -> 变体 -> 精修 -> 导出图”

#### 4. 多图参考生成

- 支持拖拽多张图到 PromptBar
- 支持在画布中框选多个元素后直接进入联合生成
- 自动提取参考用途：
  - 角色
  - 场景
  - 构图
  - 材质

#### 5. 视频工作流

- 文生视频
- 图生视频
- 首尾帧动画
- 分镜到视频草案

### 验收标准

- 用户可以围绕一个结果持续编辑，而不是每次都重新开始
- 多图参考可以稳定工作
- 视频模式不再只是附属入口，而是完整链路

---

## Phase 3：故事板、品牌化与专业创作增强

### 目标

让产品从“生成工具”进入“创意项目工具”。

### 交付项

- Storyboard 模式
- Brand Kit
- Style DNA
- 模板系统
- 批量延展

### 关键功能

#### 1. Storyboard 模式

- 画布支持镜头容器
- 支持镜头标题、镜头说明、时长、转场
- 支持镜头顺序重排
- 支持从画布镜头批量生成故事板视图

#### 2. Brand Kit

- 品牌色
- 字体
- Logo
- 语气
- 视觉风格关键词
- 禁用词和负向约束

#### 3. Style DNA

- 从参考图自动分析风格特征
- 保存为风格预设
- 用于后续统一生成

#### 4. 批量延展

- 同一风格生成不同尺寸
- 社媒图、海报、封面、横幅批量出图
- 同一创意在多个版式中自动复用

### 验收标准

- 产品开始支持连续项目，而不是一次性灵感实验
- 对品牌与风格一致性有明显帮助

---

## Phase 4：协作、输出与商业化能力

### 目标

把作品交付链路补齐，让项目能真正交出去。

### 交付项

- 项目版本快照
- 导出中心
- 分享链接
- 协作评论
- 批注与审批状态
- 成本与配额中心

### 输出能力建议

- 导出 PNG / JPG / MP4 / PDF Storyboard
- 导出分镜板
- 导出项目素材包
- 导出带参数的创作记录

### 验收标准

- 从创意生成到交付不需要切换多个工具
- 项目可以被团队成员理解与复用

---

## 8. 功能优先级矩阵

### P0 必做

- `App.tsx` 拆分与状态治理
- Design Token 体系
- 结构化 `@` 引用
- Provider 能力抽象统一
- 对象级 Quick Edit
- 视频完整工作流
- IndexedDB 项目级持久化

### P1 重要

- Storyboard 模式
- Brand Kit
- 风格预设
- 版本链路
- Command Bar
- 批量延展导出

### P2 增强

- 协作评论
- 分享链接
- 模板广场
- 智能推荐
- 成本分析

---

## 9. 设计系统落地建议

### 9.1 Token 体系

建议抽成统一 token，而不是散落在组件类名里：

- `color.surface.*`
- `color.text.*`
- `color.border.*`
- `color.fill.accent`
- `radius.*`
- `space.*`
- `shadow.*`
- `motion.duration.*`
- `motion.curve.*`

### 9.2 组件优先级

先做以下基础组件统一：

- Button
- IconButton
- SegmentedControl
- SidebarItem
- PanelShell
- FloatingToolbar
- InspectorSection
- TokenChip
- AssetCard
- CommandDialog

### 9.3 组件行为约束

- 所有浮层统一关闭逻辑
- 所有列表统一选中逻辑
- 所有危险操作统一确认模式
- 所有空状态统一文案与插画风格

---

## 10. 技术架构建议

## 10.1 前端状态架构

建议采用“领域分层 + 命令式动作”的结构：

- Canvas Domain
- Workspace Domain
- Asset Domain
- Generation Domain
- Provider Domain
- Shell UI Domain

所有 AI 操作统一走 `job` 模型：

- `queued`
- `running`
- `succeeded`
- `failed`
- `canceled`

这样可以把 UI 状态、生成记录、重试机制、成本记录统一起来。

## 10.2 数据模型建议

### Project

- id
- name
- brandKit
- stylePresets
- boards
- assets
- jobs
- exports

### Board

- id
- name
- order
- viewport
- elements
- storyboardMeta

### Element

- type
- bounds
- metadata
- aiLineage
- references
- lockedStyleId

### Job

- id
- mode
- provider
- model
- input
- references
- output
- usage
- status

## 10.3 Provider 抽象建议

建立能力矩阵：

- text polish
- text to image
- image edit
- image to video
- text to video
- inpainting
- upscaling
- background removal

每个 Provider 只声明自己支持的能力、参数范围、成本单位、错误码映射。

UI 绝不直接依赖具体 Provider 细节。

## 10.4 性能建议

- 画布层与面板层分开渲染
- 大图缩略图异步生成
- 历史记录分页加载
- 视频预览延迟挂载
- 大模型与编辑器模块按需加载

---

## 11. 可以超越 Lovart 的优化建议

下面这些不是简单对标，而是这个项目更有机会做出差异化的地方。

### 11.1 Project Memory

为每个项目维护“创作记忆”：

- 当前品牌
- 当前角色设定
- 当前风格方向
- 当前目标平台
- 最近使用模型与参数

这样用户不需要每次重复描述上下文。

### 11.2 AI Creative Brief

在正式生成前，允许用户先生成一份创意简报：

- 目标受众
- 传播主题
- 风格方向
- 画面关键词
- 推荐版式
- 推荐镜头

这是从“会生成”升级到“会策划”的关键一步。

### 11.3 Prompt Graph

把 Prompt 从纯文本升级成结构化组合：

- 主描述
- 风格块
- 角色块
- 场景块
- 镜头块
- 负向约束块

用户可以像搭积木一样构造生成指令。

### 11.4 AI QA Layer

增加自动校验：

- 品牌色是否一致
- 字体是否符合 Brand Kit
- 角色是否偏移
- 尺寸是否适配目标平台

### 11.5 Timeline + Canvas 双视图

故事板和视频场景适合引入双视图：

- Canvas View 负责自由发散
- Timeline View 负责顺序与时长

### 11.6 Cost Awareness

在每次生成前轻量提示：

- 模型
- 预计耗时
- 预计成本区间

这会显著提升专业用户的可控感。

---

## 12. 版本节奏建议

如果按 12 到 16 周为一个大周期，建议节奏如下：

### Sprint 1-2

- 状态拆分
- Provider 抽象
- Token 体系
- 持久化升级

### Sprint 3-4

- Apple 风格 Shell
- Sidebar / Toolbar / Prompt Dock / Inspector 重构
- 快捷键与可访问性补齐

### Sprint 5-6

- 结构化引用
- 对象级编辑
- 版本链路
- 多图参考

### Sprint 7-8

- 视频完整工作流
- Storyboard 模式
- Brand Kit
- 输出中心

---

## 13. 验收指标

### 体验指标

- 首次进入 30 秒内可完成一次生成
- 90 秒内可完成“参考图 -> 编辑 -> 回流画布”
- 多面板同时打开时画布仍保留足够操作空间

### 产品指标

- 项目保存成功率
- 生成成功率
- 编辑链路复用率
- 历史结果回流画布比例
- 多图参考使用率
- 视频工作流完成率

### 工程指标

- 主工作流关键路径组件解耦
- 主要状态域可独立测试
- Provider 接入成本显著下降
- 构建体积与首屏性能得到控制

---

## 14. 对当前仓库的直接实施建议

按照当前代码结构，建议下一步就从下面这些任务开干：

1. 把 `App.tsx` 拆成 `features/canvas`、`features/generation`、`features/workspace`、`features/inspector`。
2. 把 `RightPanel` 改造成统一 Inspector，不再同时承担“侧边主工作区 + 内嵌 Prompt”两种角色。
3. 把 `PromptBar` 定义为全局 Primary Composer，右侧不再复制主输入逻辑。
4. 把 `WorkspaceSidebar` 升级为项目导航，而不是只承载画板与图层。
5. 把 `@mention` 从字符串匹配升级为结构化 token。
6. 把 `assetStorage`、`generationHistory`、`boardStorage` 整理成统一仓储接口。
7. 建立 `tokens.css` 或 `design-tokens.ts`，统一全局视觉变量。
8. 增加 `job center`，统一所有生成与编辑任务的状态显示。

---

## 15. 最终结论

MakingLovart 现在最正确的方向，不是继续做“更多 AI 功能入口”，而是把它收束成一个真正专业、清晰、连续的创意工作台。

产品上要做到：

- 以画布为中心
- 以 PromptBar 为主入口
- 以 Inspector 为上下文控制中心
- 以项目记忆和资产系统为长期壁垒

设计上要做到：

- Apple 式清晰层级
- 克制材质
- 一致控件
- 高可读、高可达、高反馈

工程上要做到：

- 领域拆分
- 状态收口
- Provider 抽象
- 项目级持久化

如果这三层同时推进，MakingLovart 才有机会从“做得像”走到“真正能用，而且值得持续使用”。

---

## 16. 参考资料

### Apple

- Apple Human Interface Guidelines: <https://developer.apple.com/design/human-interface-guidelines/>
- Designing for search: <https://developer.apple.com/design/human-interface-guidelines/search-fields>
- Toolbars: <https://developer.apple.com/design/human-interface-guidelines/toolbars>
- Navigation and layout guidance: <https://developer.apple.com/design/human-interface-guidelines/>
- Accessibility: <https://developer.apple.com/design/human-interface-guidelines/accessibility>
- Color and materials: <https://developer.apple.com/design/human-interface-guidelines/color>

### Lovart

- Official site: <https://lovart.ai/>
- Changelog: <https://www.lovart.ai/changelog>
- Product docs: <https://www.lovart.ai/docs>
- Product blog / use cases: <https://www.lovart.ai/blog>
