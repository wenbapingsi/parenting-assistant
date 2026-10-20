## Why

E1.4 的工作台待处理摘要只存在于当前浏览器内存，并由四个业务页面最近一次读取结果临时拼装。刷新、
服务重启或换一台浏览器后，它不能稳定保留“哪些资料仍待审核”和单项已读状态；工作台也无法给出一个
服务端权威、同时诚实表达部分来源失败的入口。

E1.7A / UI-B2 先实现一个最小持久审核收件箱，而不是通用工作流引擎。收件箱只保存业务对象的最小引用、
审核动作与状态，真正的资料、生命周期和确认权限仍由基础资料、ASQ-3、健康体检与知识资料四个来源域
负责。

## What Changes

- 增加家庭范围内的持久审核收件箱，首批只覆盖 `child_profile`、`asq3_report`、`health_exam` 与
  `knowledge_source` 四类来源；
- 以来源对象及其当前版本为依据创建、刷新或关闭最小任务引用；收件箱不复制资料正文、OCR/解析证据、
  原件、文件名、知识引擎 Workspace/文档坐标或 provider 响应；
- 固定七类动作：确认基础资料、复核 ASQ-3、复核体检、发布知识资料、恢复知识发布、重试知识清理与
  修复知识索引，并分别声明 `family_steward` 或 `system_admin` 所需角色；
- 提供 `GET /pilot/v1/review-inbox?limit=50` 读取当前成员有权查看的 open 项及来源完整性状态；任一来源
  失败不得被折叠成权威零项，其他成功来源仍可使用；
- 每次 GET 在读取任何来源前先领取数据库内家庭范围的 generation lease；只有当前 generation 能提交
  对账，被后续请求取代的请求不得覆盖较新投影，且必须把全部来源报告为不完整；
- 提供 `POST /pilot/v1/review-inbox/:itemId/read` 单项已读接口。已读仅是当前账号的展示状态，不确认、
  发布、撤回、修复或关闭来源业务对象；
- 将 `#/overview` 原浏览器即时摘要替换为“审核收件箱”，支持 loading、ready-empty、ready-list、error
  和“部分来源未完整”，通过不透明游标显式加载超过 50 项的后续页，并让每项跳转到现有业务模块处理；
- 保留现有来源域 mutation、角色校验、CSRF、精确版本、人工核对和外发同意合同；不增加批量确认。
- 已加载页的来源不完整性在分页链中累积保留，后续成功页不能清除，须显式从第一页刷新；收件箱导航
  强制来源模块重新读取，基础资料未保存输入仍须通过既有覆盖确认。

## Capabilities

### New Capabilities

- `local-alpha-review-inbox`：本地 Alpha 中由来源域驱动、只保留最小引用和状态的持久审核收件箱。

### Modified Capabilities

- `local-alpha-management-console`：工作台从浏览器即时派生摘要升级为服务端权威审核收件箱，并保留
  来源完整性和账号切换防护。

## Non-goals

- 通用任务/工作流引擎、负责人分派、截止日期、提醒、推送、后台 worker 或跨设备实时同步
- 批量确认、批量发布、批量清理，或从工作台直接执行任一来源域 mutation
- 持久化资料标题、昵称、报告字段、知识元数据、OCR/RawDocument、原件、文件名、provider 输出、
  AnythingLLM/RAGFlow 坐标或业务对象副本
- 新的 OCR、Docling、模型、联网查询、AnythingLLM 调用或自动文档分类
- 玩具、图书、成长日志、对话反馈、资料冲突、计划或提醒的任务化
- 改变 ASQ-3/体检确认、基础资料妻子确认或知识资料管理员治理的既有角色边界

## Dependencies

- 现有本地 Alpha session、CSRF、家庭/成员 authority、PostgreSQL transaction 与 PAF2 边界
- 基础资料、ASQ-3、健康体检的权威 repository 与知识资料 catalog v2
- 现有管理后台 `#/overview`、四个目标工作区、request generation 与账号切换清理

## Rollout Assumptions

- 仍是 loopback-only、单家庭、单宝宝、两位固定成人的受监督本地 Alpha。
- migration 和 runtime 必须同时部署；收件箱重建/对账不能把读取不到的来源当成已解决。
- 收件箱是来源域的可重建最小投影，不是资料真值或确认审计的替代品。
- 每页最多返回 50 个 open 项；该上限不等于业务来源只允许存在 50 个待处理对象，Web 必须通过
  `nextCursor` 继续加载。

## Breaking-change Impact

工作台不再从当前浏览器已加载的四份响应即时拼装待处理数量，而是读取服务端收件箱；因此刷新和服务
重启后仍可恢复 open 项及当前账号的已读展示。四个业务模块、原有资料 API、生命周期和保存内容不变。
旧浏览器即时摘要没有持久数据需要迁移。回滚 runtime 前必须确认新增数据库 migration 的兼容策略；
回滚界面不得把无法读取的新收件箱重新表述为“0 项”。
