## Context

玩具是带有品牌、型号、玩法、安全信息和能力关联的家庭实物；图书则是带有作者角色、出版社、ISBN、
版本和书目主题的出版物。两者的联网数据源、校验、详情页和宝宝事件语义均不同。统一导航有利于发现，
统一持久化模型则会产生大量空字段、模糊约束和难以独立演进的 provider 合同。

因此，“玩具与图书”只作为 WebUI 入口，内部采用两个独立 bounded context。它们复用 PAF2、authority、
RLS、幂等、并发、分页、purge 与 provider 管理基础设施，但不复用领域 payload 或通用资源表。

## Toy Domain

### Toy

`child-toy/v1` 由稳定 `toyId` 标识，包含名称、可选品牌/系列/型号/条码/厂商、玩具类型、玩法摘要、
材质/部件摘要、厂商标称年龄与安全提示、获得信息、家庭标签/备注和 `active | archived` 生命周期。
名称、型号和条码均不唯一，允许复购、套装拆分和同款多个实物。

每个从联网候选导入的字段保存 `user | catalog` 来源、provider ID 和可选来源 URL；
record-level catalog source 保存供应商、候选外部 ID 和查询时间。记录版本与 `updatedAt` 表示用户确认
保存时点；D1 不额外保存 per-field `confirmedAt`。用户修改后该字段变为 `user`，后续查询只能产生差异建议，不能覆盖。
编辑既有记录时，只补充非身份字段不会把整条 record-level source 换绑到另一个候选；取消候选、切换
供应商或失败重查会恢复候选注入前快照，未确认值不能降格为人工来源。

### Toy Ability Link

`child-toy-ability-link/v1` 把一个玩具映射到受控能力维度：精细动作、大运动与身体协调、
视觉空间、认知与问题解决、语言与沟通、专注与执行功能、社交情绪与合作、想象与创造、感官探索。

每条持久关联包含能力维度、有界说明、来源类型、证据等级、生成方式
`source_statement | model_inference`、最多 8 个来源 URL 和备注。候选在 WebUI 内是瞬态的；家长确认保存后才会创建关联，
D1 不额外保存另一个 confirmation status 或 challengeId。厂商、零售商与模型推断不得显示为临床事实，UI
统一使用“可能支持练习”。没有来源 URL 的模型输出只能保存为明确标记的推断。

### Toy Challenge and Play Event

`child-toy-challenge/v1` 包含标题、可选成功标准、顺序和 `active | retired`。已经被事件引用的挑战只能
停用，不能改写核心含义；未被引用的误建挑战可以删除。

`child-toy-play-event/v1` 属于一个 toy 和当前单宝宝，包含发生日期、可选 challengeId、玩法、观察阶段和
备注。观察阶段为 `introduced | exploring | completed_with_support | completed_independently |
repeated_independently`。最后一项只能由家长选择；系统不按次数自动升级。
时间线使用受约束的 `occurred_on` 日期索引和 `(occurred_on, created_at, id)` 游标，补录旧事件不会因
录入较晚而显示在顶部；页面从完整 challenge 列表解析并显示历史关联标题。
WebUI 的出生日期、阶段日期、事件日期和“今天”统一使用浏览器本地日历日；已确认出生日期变化时只刷新
已打开时间线的月龄文本，不重建或覆盖未保存的挑战/目标关联表单。

## Book Domain

### Book

`child-book/v1` 表示家庭持有的具体版本，而不是抽象作品。它包含书名/副标题、作者/译者/绘者、出版社、
出版日期来源原文（最多 40 UTF-8 字节，ISO 精度或供应商原文均不伪造日值）、版次、装帧、页数、语言、
ISBN-10/13、系列/册号、主题、图书类型、标称适读年龄、有界简介、
封面缩略图 URL、获得信息、标签/备注和 `active | archived` 生命周期。

联网候选可以同时提供 work ID 和 edition ID，但家庭记录以 edition 为准。书名与 ISBN 不唯一，允许同名
版本和多份持有。字段来源与用户覆盖规则和玩具相同。

### Book Goal and Reading Event

`child-book-goal/v1` 类型为 `reading | comprehension`，包含标题、可选成功标准、顺序和
`active | retired`。已被引用后只能停用。

`child-book-reading-event/v1` 包含发生日期、阅读方式、可选 goalId、参与/完成阶段、理解信号和备注。
阅读方式为亲子共读、听读、自主翻阅、自主阅读或讨论；理解信号为指认、回忆、复述、解释、联系/应用。
阅读方式和理解信号不是线性分数，阅读次数不会自动转化为理解。
阅读时间线使用同一发生日期游标，并显示关联 reading/comprehension goal 标题。

## Persistence

`0012_local_pilot_child_toys_and_books` 已新增两组独立关系：

- `local_pilot_child_toys`
- `local_pilot_child_toy_ability_links`
- `local_pilot_child_toy_challenges`
- `local_pilot_child_toy_play_events`
- `local_pilot_child_books`
- `local_pilot_child_book_goals`
- `local_pilot_child_book_reading_events`

`0013_local_pilot_child_resource_owner_privileges` 不新增业务表。它只给上述七表的 migration owner 恢复
PostgreSQL 外键 referential-integrity trigger 所需的 `SELECT`、`DELETE` 与列级 `UPDATE(id)`，不授予
`INSERT`、`TRUNCATE`、`REFERENCES`、`TRIGGER` 或整表 `UPDATE`，也不改变 runtime role、FORCE RLS、
policy 或 trigger。迁移在精确前置 ACL、表 owner 和 ledger 合同下执行，并把自身加入 purge ledger。

每行使用 household coordinate、随机 UUID、乐观版本、生命周期和 PAF2 保护 payload。敏感正文、标签、
目标、来源摘要与备注不写日志或浏览器持久化。来源 URL 进入 PAF2 payload，避免查询参数泄露家庭输入。
事件表仅额外保存受校验的 `occurred_on date` 作为 RLS 内排序索引；它不包含观察正文。归档父记录保持
只读，所有 nested mutation 都先锁父记录并要求 `active`，幂等的已提交创建重放除外。

创建或更新玩耍/阅读事件还会在同一 principal transaction 中只读当前家庭的活动已确认宝宝资料，并用
其中出生日期校验 `occurredOn` 不早于出生日期且不晚于本地今天。没有活动已确认资料时 repository 返回
profile-required，API 固定映射为 `409 child_profile_required`；草稿、已停用历史和浏览器缓存不能替代。
这项读取只用于存在性与日期边界，不是资料确认或修订，因此必须对丈夫和妻子使用相同的 SELECT/RLS
语义，不得使用会要求资料 UPDATE policy 的行锁模式。妻子专属的资料确认/停用权限不能让丈夫在已确认
资料存在时得到“资料不存在”的假阴性。

玩耍/阅读事件 mutation 的执行边界是本机 schema 校验、PAF2 和 PostgreSQL transaction；它不经过
generation、catalog、OCR、照片理解或 knowledge provider。repository 接受 PostgreSQL `date` 的规范
`YYYY-MM-DD` 字符串，以及 node-postgres 在 `RETURNING`/读取时提供的本地午夜 JavaScript `Date`；后一
形态按本地年月日重建同一字符串，禁止先转 UTC 导致日历日漂移，无效或非本地午夜值失败关闭。

`LocalPilotToyPersistenceError` 与 `LocalPilotBookPersistenceError` 在 API 边界统一映射为
`503 child_resource_unavailable`；WebUI 告知本次操作未保存、要求重新载入后重试，不得归因于模型。
transaction 失败继续全量回滚，不能创建半成品事件。

实现的硬上限为：每家庭 256 个玩具、512 本图书、每玩具 32 个挑战、每图书 32 个目标、每家庭各 5,000 条玩耍/阅读事件；
列表与时间线使用稳定游标，每页最多 50 条。两组关系分别加入 FORCE RLS、窄 runtime grants、stop-use、
active-payload purge、offline archive/quarantine/restore 和精确数据库 attestation。

## Network Metadata Lookup

### Capability Separation

新增 `catalog_lookup` provider capability，与 `generation`、`ocr`、`document_parser`、`knowledge` 分离。
后台公开固定 toy lookup 与各 book lookup 适配器的 provider/model/region/readiness/retention 状态；
玩具当前固定 Qwen；图书请求由用户在可见 provider 选择或推荐上点击带 provider 名称的动作后显式确认。
复用同一个百炼 API Key 只是凭据复用，不代表复用聊天模型、选择状态或数据披露审批。

首轮已实现适配器：

- `qwen_web_toy_lookup`：Qwen 以强制联网搜索返回玩具候选、来源和有界能力映射；
- `open_library_book_lookup`：按 ISBN 或书名读取结构化 work/edition 数据；
- `google_books_book_lookup`：按 ISBN/书名/作者读取 volume 数据，需要独立 API 配置；
- `qwen_web_book_enrichment`：在结构化书目覆盖不足时，由用户明确选择后补全中文版本候选。

照片阶段得到带 evidence 的中文 title-only 图书候选时，WebUI 可以用本机确定性汉字检测推荐
`qwen_web_book_enrichment`，但必须同时满足：候选没有带 evidence 且校验有效的 ISBN、Qwen 图书服务
ready、当前图书导入草稿还没有用户手工 provider 选择。推荐只改变照片动作的说明和目标，不预先静默
改写下方 selector，也不发请求；动作文字必须包含 provider 名称。用户点击后，页面才把 selector 对齐到
Qwen 并只发起该一次请求。任何手工选择都优先，后续照片候选不得将其覆盖。

Qwen 适配器复用本机 vault 中已配置的百炼 API Key、可选 Workspace 和保留选择，但
catalog 模型代码固定为 `qwen-plus`，不跟随聊天的 provider/model 选择。Qwen 结构化 catalog 请求
不设置 `max_tokens` 或 `max_completion_tokens`；候选数、字段长度、响应字节、超时与取消仍保持有界。
Open Library 不需要
API Key；Google Books API Key 只能由管理员在独立 catalog 配置中保存，不会回显。

系统不设置隐式 fallback。一个适配器失败时保留输入并返回可操作错误，用户可以手工填写或明确改用另一个
已配置适配器。不同供应商结果只能通过统一、严格、有界的候选合同进入 WebUI。
Open Library 标题查询在 Search API 按当前查询条件排序的 `editions.docs` 中采用首个可用版本，不得把 work 的
`edition_key` 第一项当作命中版本。书名查询在一个有界 Search API 请求中取得具体 edition 字段投影，
不为每个 edition 或 author 发 N+1 请求；无封面哨兵与单个畸形候选只降级对应字段/候选。
locale 通过 `lang` 作为版本排序偏好，不以 `language` 硬过滤缺少语言元数据的版本。Google Books
`printType` 不当作装帧；有效 ISBN 查询只发送规范化 ISBN，不叠加 locale、作者或出版社条件。只有实际
非空字段产生 provenance。

Open Library 的 title/author/publisher 只在出站查询副本中 trim、折叠空白，并删除两个汉字之间的空白，
以容忍 OCR 产生的“猜 猜 我”形式；页面输入、照片 evidence 和持久值不改变，也不翻译标题。Open Library
对中文书名返回零候选时，页面说明其中文译名/具体版本覆盖可能有限；Qwen ready 时可以显示带名称的
“改用 Qwen 中文联网补全再查一次”动作，也可以建议手工选择 Google Books 或补 ISBN。零候选本身不改变
provider、不触发第二次请求；每次重查仍须再次点击。

### Query and Candidate Contracts

玩具查询只允许名称、品牌、型号、条码和语言/地域偏好；图书查询只允许 ISBN、书名、作者、出版社和
语言偏好。玩具查询必须至少包含名称或有效条码，品牌和型号只能作为辅助条件；标准长度的纯数字 GTIN
必须通过校验位，其他产品码继续受字符和长度约束。宝宝昵称、出生日期、成长事件、家庭备注和成员身份不得进入 provider 请求。

`toy-lookup-candidate/v1` 最多 5 项，包含候选身份、名称、品牌/型号、标称年龄、玩法摘要、图片链接、
来源列表、字段来源和能力关联候选。`book-lookup-candidate/v1` 最多 10 项，包含作品/版本身份、书目字段、
封面链接、来源列表和字段来源。

Qwen 响应按候选逐项解析，单个畸形候选只被隔离，不得遮蔽同批有效候选。通过基础结构校验后执行可信
字段投影：玩具 `name`、图书 `title` 只有在字段级 provenance 引用同一候选的有效来源时才保留，缺少该
必填身份字段的有效来源才拒绝整个候选；其他非空可采用字段若缺少 provenance、引用悬空来源或存在重复/
无效 provenance，则将该可选字段清空并移除相应 provenance，不得补造来源或把联网值降格为人工值。
玩具 ability 逐项校验，结构、受控维度、来源引用或证据等级不合格的单项单独丢弃，不拖垮候选内其他
可信字段或有效 ability。所有保留字段仍必须满足完整字段来源合同，所有保留来源 URL 仍必须是规范化、
无凭据且在字节上限内的 HTTPS URL；可信字段投影不构成放宽。

Provider 原始响应、完整网页或长正文保持请求内瞬态；服务端只返回有界候选。用户选择候选后仍需预览
字段差异；应用候选只填当前为空的表单字段，任何已有值只展示差异，不由候选默认覆盖。最终创建/更新
仍须用户确认。持久化只保存规范化字段和必要 provenance，不保存原始搜索结果。

### Reliability and Disclosure

- 查询只能由用户点击触发，不随键入自动调用；
- 请求支持 AbortSignal、固定超时、响应字节上限、结构校验和 correlation ID；catalog provider 最多运行
  30 秒，API operation timeout 为 35 秒，浏览器 watchdog 为 45 秒；浏览器 watchdog 覆盖 `fetch` 和
  完整响应体读取，不能在只收到 headers 后提前清除；
- provider-admin 把配置 mutation 串行化时，带 request signal 的 catalog/resource-photo 等只读调用使用
  同一 signal 等待 mutation barrier；该等待计入调用方的 API operation deadline，而不是在 barrier 后才
  开始受约束。等待期间取消会在创建 provider 或调用 transport 前结束，且 barrier/abort 竞速会移除
  listener 并收敛 promise rejection；
- provider 错误不创建草稿、不清空表单、不调用隐藏 fallback；
- 成功、无候选、错误、超时或取消进入终态时，WebUI 都释放当次 controller 与 busy 状态，并根据当前
  session、表单可编辑性和 provider readiness 恢复查询/取消控件；
- provider/Web/DB 统一拒绝带凭据或规范化后超过 2,048 UTF-8 字节的 HTTPS URL；ISBN 保存与查询使用
  同一校验位规则；玩具产品码使用同一受限 ASCII 合同，其中 8/12/13/14 位纯数字 GTIN 还必须通过
  校验位；
- URL、query 和模型响应不得写日志；若后续增加请求审计，也只能记录 capability、provider、结果码、耗时区间和候选数；
- D1 只在表单中显示/保存远程缩略图 URL 文字，不由浏览器发起图片请求；D1.3 若显示图片，须另行设计代理/白名单或显式外链策略；
- 任何能力标签都要保留来源等级；安全提示明确以实物包装、说明书与监管信息为准。

## Lifecycle and Authority

- 任一活动配偶可以创建、编辑、归档/恢复及删除玩具、图书、目标和成长事件；
- 活动已确认宝宝资料存在时，丈夫与妻子都可创建或更新玩耍/阅读事件；profile 前置读取不得依赖资料
  确认/更新权限。2026-10-13 的真实本机走查发现并修复了丈夫侧 RLS 行锁假阴性，仍待双账号 attended 复测；
- 两类事件 mutation 对夫妻共享同一 repository/transaction 语义，不调用模型；数据库不可用使用
  `child_resource_unavailable`，不得复用 provider/模型不可用文案；
- 创建使用成员绑定 idempotency key；修改与删除使用 `expectedVersion`；
- 被事件引用的挑战/目标不可删除或改写核心含义；
- 归档资源在恢复前保持只读；服务端在所有顶层/子记录 mutation 中执行状态门禁；
- 永久删除玩具/图书必须明确确认级联，并在单个领域事务中移除其关联数据；
- 永久删除不构成 WAL、快照、备份或导出清除证明；
- 联网候选本身不是家庭记录，未确认候选在刷新、登出、账号切换和 request generation 变化时清理。

## Implemented APIs

玩具与图书使用独立 API：

- `GET/POST /pilot/v1/toys`
- `GET/PATCH/DELETE /pilot/v1/toys/:toyId`
- `POST /pilot/v1/toys/:toyId/archive|restore`
- `GET/POST /pilot/v1/toys/:toyId/abilities`
- `PATCH/DELETE /pilot/v1/toys/:toyId/abilities/:abilityLinkId`
- `GET/POST /pilot/v1/toys/:toyId/challenges`
- `PATCH/DELETE /pilot/v1/toys/:toyId/challenges/:challengeId`
- `POST /pilot/v1/toys/:toyId/challenges/:challengeId/retire`
- `GET/POST /pilot/v1/toys/:toyId/play-events`
- `PATCH/DELETE /pilot/v1/toys/:toyId/play-events/:eventId`
- `POST /pilot/v1/toy-catalog:lookup`
- `GET/POST /pilot/v1/books`
- `GET/PATCH/DELETE /pilot/v1/books/:bookId`
- `POST /pilot/v1/books/:bookId/archive|restore`
- `GET/POST /pilot/v1/books/:bookId/goals`
- `PATCH/DELETE /pilot/v1/books/:bookId/goals/:goalId`
- `POST /pilot/v1/books/:bookId/goals/:goalId/retire`
- `GET/POST /pilot/v1/books/:bookId/reading-events`
- `PATCH/DELETE /pilot/v1/books/:bookId/reading-events/:eventId`
- `POST /pilot/v1/book-catalog:lookup`
- `GET /pilot/v1/catalog-lookup/status`
- `PUT /pilot/v1/admin/catalog-lookup/google-books`

所有变更请求继续要求 session、Origin、CSRF 和活动 authority。Lookup API 要求显式 provider snapshot，
但不接受或返回 provider credential。集合只返回卡片摘要，详情和时间线独立分页。

## WebUI

管理后台新增与“宝宝档案”并列的一级“成长资源”入口，并提供玩具库和图书库两个独立工作区；宝宝档案
内部只保留基础资料、ASQ-3 和健康体检，不重复资源切换项。玩具库具有玩具筛选、能力标签、挑战和玩耍
时间线；图书库具有书目筛选、阅读/理解目标和阅读时间线。新增流程均提供“联网查找”和“手工录入”，
候选结果、来源、字段差异及外部披露在保存前可见。

页面把 `repeated_independently` 渲染为家长观察而非系统判定的能力达标。Lookup、详情和表单状态在登出、
账号切换、刷新、删除、取消和 request generation 变化时清理。照片线索发起 catalog lookup 后，照片卡片
只展示已经交接查询条件的 handoff 提示；真实查询进度和终态归属玩具/图书 catalog 状态区，照片卡片不
持续显示“正在联网查找”。

## Assistant Boundary

D1 的聊天路径不读取已保存玩具/图书数据。联网录入模型只接收产品查询字段与本次网页搜索结果，不能读取
宝宝事件。后续独立 D2.1 变更已在本地意图明确为玩具进度、阅读历史或理解观察时读取最多 5 个 active
资源 identity 和跨来源最多 5 条日期事件，并保存实际版本的 turn provenance；它不读取能力关联、挑战
或目标。AnythingLLM 永远不承载家庭私有玩具/图书记录。

## Delivery Slices

1. **D1.1 独立领域闭环（已实现）**：两组数据库/repository/API、手工管理、目标/事件、WebUI、归档/删除与 purge；
2. **D1.2 联网候选导入（已实现，待真实上游验收）**：独立 provider capability、Qwen 玩具搜索、书目适配器与来源/差异确认；
3. **D1.3A 照片辅助录入（已实现，待真实照片验收）**：一至三张瞬态本机照片、独立视觉候选、证据核对与显式 catalog 衔接；
4. **D1.3B / D1.3C 后续体验**：加密本机媒体、缩略图/EXIF/删除生命周期、摄像头 ISBN/条码、批量、重复提醒和导出；
5. **D2.1 助手读取（已实现，待真实数据验收）**：显式意图、active identity + 日期事件有界上下文、turn provenance 和来源渲染；
6. **D2.2 精确分析（已实现，待真实数据验收）**：能力/挑战/目标读取、确定性趋势、详情深链和更细粒度引用。

D1.1、D1.2 与 D1.3A 的实现和模拟测试已完成；2026-10-13 的真实数据试录已发现并修复丈夫读取已确认
profile 时受妻子专属 UPDATE RLS 行锁影响的角色假阴性，但修复后的丈夫/妻子事件创建与更新矩阵尚未
attended 复测。真实照片、中国大陆玩具、中文童书与真实上游的 attended 质量验收仍是首轮可用性出口，
不应由模拟响应、单次缺陷复现或 API Key 已配置来代替。

后续质量增强可把 Qwen 联网查询拆成两阶段：先由 DashScope 原生搜索返回 source metadata，再由独立
结构化映射只引用来源序号，最终由本机代码绑定 URL 与逐字段 provenance。当前实现仍使用兼容接口中的
模型结构化来源，该两阶段通道尚未实现，也没有通过真实上游 attended 验收。

## Confirmed Decisions and Remaining Gates

已确认并实现：统一导航、独立领域模型；玩具采用九个能力维度与来源/证据等级；查询显式触发并人工确认；
Qwen catalog 使用固定 `qwen-plus` 且不设置输出 token cap；图书可显式选择 Open Library、Google Books 或 Qwen；
重新查询不覆盖人工值。完整 repository check 与严格 OpenSpec 校验已通过；未完成门槛是真实上游/真实样本
attended 验收、账号条款与地域/保留复核，不得将当前结果解读为生产批准。
