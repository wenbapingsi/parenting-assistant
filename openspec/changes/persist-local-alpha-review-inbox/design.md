## Context

E1.4 已将 ASQ-3、体检和知识资料改为列表优先，并在工作台从 profile state、三个列表响应派生浏览器内
即时待办。这个切片解决了“未知状态不能显示成 0”，但它并不具备跨刷新/重启的任务身份、单项已读或
服务端一致视图。与此同时，四个来源域已经各自拥有成熟且不同的状态机：profile draft 由家庭主理人
确认，ASQ-3/体检草稿在各自模块人工复核，知识资料则包含普通发布、发布恢复、外部清理和索引修复。

因此 E1.7A 不抽象或复制这些状态机。它只增加一个由来源域驱动的最小持久索引，让工作台知道“到哪里
处理什么”；打开对象、判断当前内容和真正改变生命周期都回到来源域完成。

## Goals

- 工作台在浏览器刷新和 Alpha 服务重启后仍能恢复当前 open 审核项；
- 单项已读状态可以持久保存，同时与业务解决/关闭严格分开；
- 首批四个来源以稳定枚举映射到现有业务工作区和权限；
- 任一来源读取失败时保留不确定性，绝不显示误导性的全局零项；
- 收件箱读取和查看保持纯本地、零 provider/OCR/AnythingLLM 调用。

## Decisions

### 1. 收件箱是来源域驱动的最小投影

`0018_local_pilot_review_work_items` 中的收件箱记录只允许包含家庭范围、opaque item/subject 引用、
精确来源版本、受控 `subjectKind`、受控 `action`、`requiredRole`、`open | closed` 生命周期及必要时间
信息；单独的逐成员 marker 只保存 `(household, item, member, readAt)`。它们不
保存用于展示的资料正文，也不成为第二份 profile/report/catalog。

首批 `subjectKind` 固定为：

| subjectKind       | 权威来源                       |
| ----------------- | ------------------------------ |
| `child_profile`    | 加密 child-profile revision   |
| `asq3_report`      | ASQ-3 report repository       |
| `health_exam`      | health-exam report repository |
| `knowledge_source` | product knowledge catalog v2  |

同一来源对象及当前版本对应的任务必须有稳定幂等坐标。重复刷新不得产生重复 open 项；来源版本或状态变化
只能按来源域规则刷新、替代或关闭对应投影，不能由收件箱猜测业务等价关系。数据库可以保留 closed 项用于
最小生命周期证据，但普通 GET 只返回 open 项。

### 2. 动作和角色使用封闭枚举

动作只表达下一步导航意图，不授予权限：

| action                         | requiredRole     | 权威来源状态                                             | 目标工作区        |
| ------------------------------ | ---------------- | -------------------------------------------------------- | ----------------- |
| `confirm_child_profile`        | `family_steward` | profile draft                                            | `#/child/basic`   |
| `review_asq3_report`           | `family_steward` | ASQ-3 draft                                              | `#/child/asq`     |
| `review_health_exam`           | `family_steward` | health-exam draft                                        | `#/child/health`  |
| `publish_knowledge_source`     | `system_admin`   | knowledge `draft`                                        | `#/knowledge`     |
| `resume_knowledge_publication` | `system_admin`   | knowledge `publish_pending`                              | `#/knowledge`     |
| `retry_knowledge_cleanup`      | `system_admin`   | knowledge `cleanup_pending \| cleanup_failed`            | `#/knowledge`     |
| `repair_knowledge_index`       | `system_admin`   | published knowledge `remote_missing \| ambiguous \| unavailable` sync | `#/knowledge` |

`canAct` 只根据当前服务端成员角色帮助 Web 显示“去处理”或“查看”。它不是 capability token；目标模块仍
必须重新读取来源对象并执行原有 authority、CSRF、exact revision、人工确认和生命周期校验。妻子不能通过
收件箱发布或修复知识资料，管理员也不能借此代替妻子确认 profile/报告。

### 3. 持久已读不等于业务关闭

`POST /pilot/v1/review-inbox/:itemId/read` 接受空 JSON 与既有 CSRF，会把当前账号对该 open 项的展示
标记为已读。它不修改 `status=open`，不调用来源域 mutation，也不证明用户看过原件、差异或证据。服务端
以 `readAt >= item.updatedAt` 判断当前成员已读；item 更新或关闭后重开会因为 `readAt < updatedAt` 自动
重新显示未读，不需要复制另一份业务状态。

只有权威来源状态已经不再要求该 action，收件箱对账才能把任务关闭。来源后来形成一个新的版本或新的
动作时应产生/恢复相应 open 投影，并按实现合同重新呈现未读，而不能沿用旧对象的已读来掩盖新任务。

### 4. 读取按来源报告完整性而非假装跨域事务

`GET /pilot/v1/review-inbox?limit=50` 要求有效 session，`limit` 有界且最大为 50。服务端在当前家庭权限
下对账首批来源，并返回当前成员可见的 open 项以及 `incompleteSources`。数据库 repository 的显式
reconcile 只允许 `completeSubjectKinds` 关闭本轮消失的任务；不完整来源只能保留旧 open 投影并在响应
中报告。四个来源不是一个原子存储，
因此响应必须显式区分完整、部分完整与整体失败。

每次 GET（包括后续页）必须在读取任何来源前，先在数据库内原子领取家庭范围递增的 generation lease。
提交对账时在同一事务内检查该 generation 仍为当前值；只有当前 generation 才能创建、刷新、重开或
关闭投影。后续请求领取 lease 后，旧 generation 即失效，旧请求不得覆盖较新投影；其响应必须把四个来源全部
列入 `incompleteSources`，即使来源读取本身成功或返回的 open 集合为空，也不得声明权威零项。
该数据库 fence 独立于浏览器的 session/request generation，必须覆盖多个请求及服务进程之间的竞争。

超过 50 项时，响应返回不透明 `nextCursor`。Web 通过显式“加载更多”读取后续页、拒绝跨页重复 item ID，
并把数量表述为“已加载”而不是总数；后续页失败保留已经展示的页供重试。显式刷新或重新进入 overview
始终从最新第一页开始，不复用旧 cursor。
任一已加载页报告的 `incompleteSources` 在当前分页链累积保留，后续页全部成功也不能清除；只有显式
从第一页刷新才重建完整性状态。旧 cursor 之前可能出现新任务，因此不能把后续页成功视为全局完整。

某一来源超时、损坏、无权读取或暂时不可用时：

- 不得根据“本次没读到”关闭该来源既有任务；
- 不得把该来源贡献计为 0 或显示全局“全部处理完成”；
- 其他已成功来源以及失败来源此前仍 open 的最小投影可以返回和导航；
- Web 显示“当前列表不是完整最新状态，缺失来源不按 0 计算”，并允许显式刷新。

只有所有当前可见来源成功完成对账且 open 集合为空时，UI 才能显示权威空状态。该请求不启动后台轮询、
队列或 provider 作业。

### 5. 来源内容按需从业务模块读取

收件箱 item 不返回或缓存昵称、标题、文件名、报告字段、差异、OCR evidence 或知识引擎标识。Web 使用
受控 subject/action 中文标签说明任务类型，点击后只导航到既有工作区。目标页再从来源域读取当前对象；
若任务在点击前已经解决、版本漂移或不可见，目标页以自身权威状态为准，不能使用收件箱快照恢复旧内容。
“去处理/查看”必须强制目标模块重新读取，不能复用旧 ready 缓存；基础资料若有未保存输入，仍须先走
既有覆盖确认，获准后才重新载入。

这会让列表文案比复制标题更简洁，但避免建立四套敏感摘要、加密与删除语义。未来若需要详情深链，必须
另行设计最小授权定位合同，不能把 opaque subject ID 写入 hash。

### 6. 工作台替换 E1.4 浏览器即时摘要

`#/overview` 的“审核收件箱”使用以下状态：未登录、loading、ready-empty、ready-list、error，以及
ready 下的部分来源未完整标记；后者显示“当前列表不是完整最新状态，缺失来源不按 0 计算”。登录后进入或切回 overview 自动读取一次；用户可显式刷新，但页面不做
后台轮询。

每项提供“去处理/查看”导航；只有当前账号尚未读的 item 才显示单项“标记已读”。没有批量已读、批量
确认或工作台内联业务操作。离开 overview、退出、会话失效和切换账号时中止请求并提升现有 generation/
session fence，迟到响应不得进入新账号页面。

当 `nextCursor` 非空时提供单一“加载更多”动作；分页读取期间禁用刷新和已读写，失败只提示后续页可重试，
不擦除已经加载的事项。

## Data and Retention Boundaries

最小收件箱记录随来源任务存在而保留；业务解决后转为 closed，不再由普通 GET 返回。它只保留引用、受控
枚举和最小状态，不复制原件或内容。来源对象删除、停用、确认、发布、撤回或修复的保留和删除仍完全遵循
各自策略；关闭收件箱项不会删除来源对象，删除来源对象也不能让收件箱成为内容备份。

家庭整体 stop-use/purge 必须覆盖收件箱家庭行；单份报告永久删除或知识资料草稿删除应通过来源域状态
使对应 open 项关闭，不需要也不得从任务记录恢复已删除内容。PostgreSQL WAL、快照和备份边界与其他
Alpha 关系数据相同，本阶段不声明物理擦除完成。

## Provider and External-service Boundary

GET、单项已读、工作台打开/刷新、item 导航和来源对账均不得调用 generation provider、OCR、Docling、
联网目录、AnythingLLM 或 RAGFlow。收件箱可以指示知识资料需要发布/恢复/清理/修复，但只有管理员进入
知识模块后显式执行现有动作，才可能触发受既有合同约束的 AnythingLLM 调用。

## Failure Handling

- migration/收件箱存储不可用：返回稳定本机错误，Web 显示可重试 error，不回退成 0；
- 单一来源对账失败：返回其他成功来源和 `incompleteSources`，保留失败来源既有 open 项状态；
- 对账 generation 已被取代：不写入旧投影，响应把四个来源全部标记不完整，禁止权威零项；
- subject/action/role/status 枚举或引用无效：失败关闭，不把未知任务渲染为可执行动作；
- read 使用不存在、closed、越权或别的家庭 item：不得泄露其存在，且不修改任何行；
- read 超时或冲突：当前 item 继续显示未读并允许重试，不推断服务端已成功；
- 账号切换时旧 GET/POST 完成：由 request/session fence 丢弃，不改变新账号 DOM；
- 点击后来源版本已变化：目标模块按来源域当前状态处理，收件箱不能绕过冲突或重放旧 mutation。

## Security and Privacy

- GET/read 都要求既有 authenticated session；read 另要求 same-origin CSRF；
- 服务端按当前家庭和成员过滤项目，且 `canAct` 不替代目标域授权；
- strict response 只可携带 item/subject ID、精确版本、受控枚举、read/canAct 与必要时间/分页字段；不得
  携带其他来源坐标、资料正文、原件、文件名、OCR、凭据、provider 原始错误或 AnythingLLM 坐标；
- item/subject ID 只可存在于当前页面瞬态 DOM/内存和同源 read 请求；不得作为可见文案渲染、写入 URL hash、浏览器持久
  存储、遥测或自由文本日志；
- 客户端不把收件箱写入 localStorage/IndexedDB；持久性来自服务端最小记录；
- limit、严格 schema 和封闭枚举防止任务集合或未知 action 无界进入 DOM。

## Alternatives Considered

### 继续使用 E1.4 浏览器即时汇总

实现最少，但无法跨刷新/重启保存单项已读，也要求工作台同时掌握四个业务列表。E1.7A 采用服务端最小
投影，同时保留来源域真值。

### 在任务行复制标题和摘要

可以改善列表可读性，但会复制家庭资料、加密与删除责任，并使报告/知识版本漂移时出现第二份旧真值。
本阶段只显示受控任务类型，详情回源读取。

### 在工作台直接确认或批量处理

会绕过报告原件/差异核对、角色边界和知识外部副作用恢复，也把异构状态机伪装成统一事务，因此明确
不采用。所有业务处理继续在原模块逐项完成。

### 用 worker/事件总线异步创建任务

长期可降低读取时对账成本，但当前本地单家庭数据有界，引入 outbox、重放、死信和后台服务会显著扩大
故障面。本阶段采用有界同步对账和相关 mutation 后失效/刷新，不承诺实时推送。

## Validation

- 数据层测试覆盖最小 schema、幂等 task identity、open/closed、逐成员已读、家庭隔离、来源版本变化和
  stop-use/purge，以及数据库 generation lease 对并发迟到对账的拒绝；
- API 测试覆盖 limit、四类 subject、七类 action、两种 role、partial-source failure、真实空集合、越权/
  closed read、CSRF、被取代请求的全部来源不完整与零 provider/OCR/AnythingLLM 调用；
- Web 测试覆盖 overview 自动读取/显式刷新、五种基础状态、部分来源未完整、单项已读、去处理/查看、
  canonical route、账号切换/离开 overview abort 和迟到响应丢弃；
- 运行 format、typecheck、lint、focused/full tests、strict OpenSpec validation 和 repository checks；
- attended 浏览器走查覆盖夫妻两账号、四来源 open/解决/已读、服务重启、部分来源失败、真实零和无批量
  确认；完成前不得宣称真实数据收件箱验收已完成。
