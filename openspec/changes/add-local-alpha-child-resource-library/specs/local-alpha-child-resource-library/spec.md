## ADDED Requirements

### Requirement: Alpha SHALL model toys and books as separate domains

系统 SHALL 把玩具及其能力关联、挑战、玩耍事件，与图书及其阅读/理解目标、阅读事件保存为两组独立
领域实体、repository 和 API。系统 SHALL NOT 使用带 `toy | book` 类型的通用资源 payload/table。
两组领域 MAY 复用加密、权限、幂等、分页、purge 和 provider 基础设施。

#### Scenario: 家长分别打开玩具库和图书库

- **WHEN** 家长进入独立一级入口“成长资源”
- **THEN** 页面提供独立“玩具库”和“图书库”
- **AND** 宝宝档案不重复提供玩具或图书切换项
- **AND** 加载一个子模块不得要求解析另一子模块的领域 payload

#### Scenario: 两类数据独立演进

- **WHEN** 图书增加新的版本字段
- **THEN** 玩具合同、玩具校验和玩具事件不需要增加空占位字段或版本升级

### Requirement: Toy catalog SHALL preserve physical toy identity and dated play progress

玩具库 SHALL 支持玩具档案的创建、编辑、归档、恢复和明确永久删除，并支持有序挑战与按日期发生的
玩耍事件。名称、型号和条码 SHALL NOT 作为唯一键。被事件引用的挑战 SHALL NOT 被删除或静默改变
核心含义；观察阶段 SHALL 限于接触、探索、协助下完成、独立完成和家长确认的连续多次独立完成。
标称适用年龄的 `0` 月 SHALL 作为有效边界保留，不得被请求校验转换为空值。

#### Scenario: 家庭为一个玩具记录多个阶段

- **WHEN** 家长为同一个拼图在不同日期记录探索、协助完成和独立完成
- **THEN** 系统保留一个玩具档案和三条独立玩耍事件
- **AND** 后一次事件不覆盖早期阶段

#### Scenario: 家长补录更早发生的玩耍记录

- **WHEN** 家长今天补录一条发生日期早于现有事件的记录
- **THEN** 时间线和跨页游标按发生日期把它放到较早位置
- **AND** 页面显示其关联挑战标题而不是只显示内部 ID

#### Scenario: 家庭拥有两个同款玩具

- **WHEN** 家长用相同型号或条码创建第二个玩具
- **THEN** 系统 MAY 提醒可能重复但 SHALL NOT 拒绝保存

### Requirement: Toy lookup SHALL return reviewable candidates and sourced ability links

系统 SHALL 仅在用户主动触发时向已选择的 toy lookup provider 发送玩具名称、品牌、型号、条码及必要
语言/地域偏好。查询 SHALL 至少包含名称或有效条码；品牌和型号只能作为辅助条件。8/12/13/14 位纯数字
GTIN SHALL 通过校验位，其他产品码 SHALL 继续满足受限字符和长度合同。响应 SHALL 最多包含 5 个严格
校验候选。系统 SHALL 按候选逐项隔离基础结构无效的结果，且 SHALL 对其余候选执行可信字段投影。
必填 `name` SHALL 携带引用同一候选有效来源的字段级 provenance，否则整个候选 SHALL 被拒绝；其他非空
可采用字段缺失 provenance 或引用悬空来源时，系统 SHALL 清空该可选字段并移除无效 provenance，SHALL
NOT 补造来源或将其改标为人工值。候选能力关联 SHALL 使用受控能力维度，并保存来源 URL、来源类型、证据等级及
`source_statement | model_inference` 生成方式。页面 SHALL 使用“可能支持练习”而不是发育达标或临床
有效措辞。应用候选 SHALL 只填当前为空的表单字段；任何已有值只显示差异，不得由候选默认覆盖。

#### Scenario: Qwen 返回玩具候选

- **WHEN** 家长提交玩具名称和型号并主动联网查找
- **THEN** 系统显示当前 provider、最多 5 个候选、字段来源和能力关联来源
- **AND** 在家长选择并确认前不创建玩具或能力关联

#### Scenario: Qwen 同批候选和字段质量不一致

- **WHEN** Qwen 返回一个基础结构无效候选、一个 `name` 有有效来源但可选字段来源缺失或悬空的候选，以及其他有效候选
- **THEN** 系统只隔离基础结构无效候选，并保留其他有效候选
- **AND** 系统保留有来源的 `name`，清空无可信来源的可选字段，且不自动补造 provenance
- **AND** 只有 `name` 缺少有效来源时才丢弃整个玩具候选

#### Scenario: 玩具能力项无效

- **WHEN** 同一可信玩具候选包含来源引用、受控维度或证据等级无效的 ability 和其他有效 ability
- **THEN** 系统只丢弃无效 ability，保留候选的可信字段和其他有效 ability
- **AND** 不伪造 ability 来源或降低其证据等级要求

#### Scenario: 能力结论只有模型推断

- **WHEN** provider 没有返回专业或厂商来源而模型根据玩法提出能力维度
- **THEN** 页面把该项明确标记为模型推断
- **AND** 不得把它显示为标准、研究证明或宝宝实际能力

#### Scenario: 玩具查询失败

- **WHEN** 选择的 provider 超时、不可用或返回无效合同
- **THEN** 系统保留用户表单并返回可操作错误
- **AND** 不创建半成品、不清空输入、不静默调用另一 provider

### Requirement: Book catalog SHALL preserve concrete editions and dated reading progress

图书库 SHALL 把家庭持有的具体版本作为稳定实体，支持书名/副标题、作者角色、出版社、出版信息、
ISBN、系列、语言、页数、主题、封面来源及家庭字段。它 SHALL 支持阅读/理解目标和按日期发生的阅读
事件。相同书名或 ISBN SHALL 允许保存多份。

#### Scenario: 家庭保存具体中文版本

- **WHEN** 家长从同一作品的多个候选中选择一个出版社和 ISBN 明确的版本
- **THEN** 系统保存该具体版本而不是只有抽象作品标题

#### Scenario: 一次共读没有理解信号

- **WHEN** 家长记录亲子共读但未选择理解信号
- **THEN** 系统保存阅读事件且不自动标记理解目标完成

#### Scenario: 家长补录更早发生的阅读记录

- **WHEN** 家长补录一条较早日期且关联阅读目标的事件
- **THEN** 系统按发生日期排序并显示目标标题
- **AND** 录入时间不得改变其在时间线中的业务顺序

### Requirement: Growth event profile prerequisite SHALL be role-neutral for active spouses

创建或更新玩耍事件和阅读事件 SHALL 要求当前家庭存在活动、已确认的宝宝资料，并 SHALL 使用其中的
出生日期校验 `occurredOn` 不早于出生日期且不晚于本地今天。草稿、已停用历史或客户端缓存 SHALL NOT
满足该前置条件；没有活动已确认资料时 API SHALL 返回 `409 child_profile_required`，且不得创建或修改
事件。

丈夫与妻子 SHALL 对这项只读前置条件获得相同结果。资料确认、停用或修订 MAY 继续要求妻子权限，但
profile prerequisite 读取 SHALL NOT 使用要求 UPDATE RLS 的行锁模式，也 SHALL NOT 因成员缺少资料
确认/更新权限而把已存在的确认资料判断为不存在。

#### Scenario: 丈夫在已确认资料下记录并更新阅读事件

- **WHEN** 家庭已有活动、已确认宝宝资料，活动丈夫为一本 active 图书创建阅读事件并随后更新该事件
- **THEN** 系统使用确认资料中的出生日期校验两次提交并保存有效事件
- **AND** 系统不得因为丈夫不能确认或停用宝宝资料而返回 `child_profile_required`

#### Scenario: 妻子在同一资料下记录并更新玩耍事件

- **WHEN** 家庭已有同一份活动、已确认宝宝资料，活动妻子为一个 active 玩具创建玩耍事件并随后更新该事件
- **THEN** 系统执行与丈夫相同的 profile 存在性和日期边界检查
- **AND** 成功语义不得依赖成员是否同时具有资料确认/更新权限

#### Scenario: 家庭没有活动已确认宝宝资料

- **WHEN** 丈夫或妻子尝试创建或更新玩耍事件或阅读事件，但家庭只有草稿、已停用历史或完全没有资料
- **THEN** API 返回 `409 child_profile_required`
- **AND** 系统不创建或修改事件，也不使用草稿或历史出生日期继续

#### Scenario: 成长事件发生日期超出宝宝生命周期边界

- **WHEN** 活动配偶提交的 `occurredOn` 早于已确认出生日期或晚于本地今天
- **THEN** API 拒绝无效请求并保持现有事件不变
- **AND** 系统不得把日期错误误报为成员角色或资料不存在

### Requirement: Growth event persistence SHALL be local-only and driver-stable

玩耍事件和阅读事件的创建、更新与删除 SHALL 只经过本机验证、加密和 PostgreSQL transaction，SHALL NOT
调用 generation、catalog、OCR、照片理解或 knowledge provider。任何玩具/图书 repository 持久化故障
SHALL 在 API 边界返回 `503 child_resource_unavailable`，WebUI SHALL 明确说明本次操作未保存并要求重新
载入后重试，SHALL NOT 将其描述为 Alpha 或模型服务不可用；失败 transaction SHALL NOT 留下事件或其他
半成品。

repository 从 PostgreSQL `date` 读取 `occurred_on` 时 SHALL 同时接受规范 `YYYY-MM-DD` 字符串和
node-postgres 的本地午夜 JavaScript `Date`。驱动 `Date` SHALL 按本地年月日规范化为同一日历日期，
SHALL NOT 经 UTC 转换造成前后一天漂移；无效或非本地午夜值 SHALL 失败关闭。

数据库升级 SHALL 包含 `0013_local_pilot_child_resource_owner_privileges`。该迁移 SHALL 只为七张成长
资源表的 migration owner 恢复 PostgreSQL 外键 referential-integrity trigger 所需的 `SELECT`、`DELETE`
与列级 `UPDATE(id)`；SHALL NOT 授予 `INSERT`、`TRUNCATE`、`REFERENCES`、`TRIGGER` 或整表 `UPDATE`，
也 SHALL NOT 改变 runtime role、RLS、policy 或 trigger。

#### Scenario: node-postgres 返回本地午夜 Date

- **WHEN** 活动配偶创建阅读或玩耍事件，数据库 `RETURNING occurred_on` 返回本地午夜 JavaScript `Date`
- **THEN** repository 保存成功并在响应中返回与请求相同的 `YYYY-MM-DD`
- **AND** 系统不因 UTC 时区转换改变事件日期

#### Scenario: 活动配偶写入带外键的成长事件

- **WHEN** 数据库已升级到 `0013`，丈夫或妻子为 active 资源创建或更新引用挑战/目标的有效事件
- **THEN** PostgreSQL 外键 RI trigger 在 owner 最小 ACL 下完成检查，事件按既有 principal 和 FORCE RLS 保存
- **AND** runtime role 不获得更宽表权限，夫妻成功语义保持一致

#### Scenario: 成长资源持久化暂时不可用

- **WHEN** 玩耍或阅读事件 mutation 遇到 repository 持久化错误
- **THEN** API 返回 `503 child_resource_unavailable`，且本次 transaction 不保存事件
- **AND** WebUI 显示成长资料服务不可用及重新载入建议，不显示模型服务不可用
- **AND** 系统不调用或切换任何模型 provider

### Requirement: Book lookup SHALL support ISBN and bibliographic candidate review

系统 SHALL 支持通过 ISBN，或书名加可选作者/出版社，调用明确选择的 book lookup provider。响应 SHALL
最多包含 10 个具体版本候选及字段来源。系统 SHALL 按候选逐项隔离基础结构无效的结果。必填 `title`
SHALL 携带引用同一候选有效来源的字段级 provenance，否则整个候选 SHALL 被拒绝；其他非空可采用字段
格式、长度或校验位无效，或缺失有效 provenance 时，系统 SHALL 清空该可选字段及其 provenance，SHALL NOT 补造
来源或将其改标为人工值。结构化书目 provider 与 Qwen 联网补全 SHALL 是独立、显式选择
的适配器，不得静默串联。应用候选 SHALL 只填当前为空的表单字段；任何已有值只显示差异，不得由候选
默认覆盖。用户选择候选并确认后才可保存规范化字段与必要 provenance。

照片候选包含有逐字段 evidence 的中文书名、没有带 evidence 且校验有效的 ISBN、Qwen 图书 lookup 已
ready，并且用户尚未在当前图书导入草稿中手工选择 provider 时，WebUI MAY 确定性推荐 Qwen 中文联网
补全。该推荐 SHALL NOT 预先改写 provider selector 或发出网络请求；照片动作 SHALL 显示 provider 名称，
且只有用户点击后才可将 selector 对齐到 Qwen 并发出一次请求。任何用户手工 provider 选择 SHALL 优先，
SHALL NOT 被照片推荐覆盖。

#### Scenario: ISBN 命中一个图书版本

- **WHEN** 家长提交有效 ISBN 并主动查询
- **THEN** 页面显示书名、作者角色、出版社、出版日期、ISBN、封面来源和 provider
- **AND** 结构化 provider 以规范化 ISBN 精确查询，不以页面语言或可选书目信息进一步限制结果
- **AND** 来源只有出版年、年月或其他有界日期原文时保留该精度，不伪造日值也不静默丢弃
- **AND** 家长确认后才创建家庭图书记录

#### Scenario: 查询结果覆盖不足

- **WHEN** 当前结构化书目 provider 没有返回候选或缺少字段
- **THEN** 页面允许手工继续或明确选择另一个已配置 provider
- **AND** 系统不得在后台自动把查询转发给 Qwen 或其他服务

#### Scenario: 中文 title-only 照片推荐 Qwen

- **WHEN** 图书照片候选的有效 `lookupQuery` 只有带 evidence 的中文书名、没有带 evidence 的有效 ISBN，Qwen 图书 lookup 已就绪，且用户没有手工选择 provider
- **THEN** 页面 MAY 显示 Qwen 中文联网补全的确定性推荐，但不预先改变 provider selector
- **AND** 照片动作明确显示 Qwen provider 名称，点击前不调用任何 catalog provider
- **AND** 用户点击后只发起一次 Qwen 查询

#### Scenario: 用户已经手工选择图书 provider

- **WHEN** 用户在当前图书导入草稿中手工选择 Open Library、Google Books 或 Qwen，随后照片候选命中中文 title-only 推荐条件
- **THEN** 页面保留用户选择，照片动作显示该 provider 名称
- **AND** 推荐逻辑不得覆盖选择或在点击前联网

#### Scenario: Open Library 对中文书名返回零候选

- **WHEN** 用户显式用 Open Library 查询中文书名且响应成功但候选为空
- **THEN** 页面说明 Open Library 对中文译名或具体版本的覆盖可能有限，并保留当前表单与 provider
- **AND** 页面 MAY 在 Qwen ready 时提供带名称的“改用 Qwen 中文联网补全再查一次”动作，也可提示显式选择 Google Books 或补充 ISBN
- **AND** 系统不得自动改变 provider 或发起第二次请求；用户必须再次点击才可重查

#### Scenario: Open Library 规范化带空格的中文查询副本

- **WHEN** 有界 title、author 或 publisher 查询输入在汉字之间包含 OCR 引入的空白
- **THEN** Open Library adapter 只在出站查询副本中折叠空白并删除两个汉字之间的空白
- **AND** 页面输入、照片 evidence 和持久化值保持原样，系统不翻译书名或放宽候选校验

#### Scenario: Qwen 书目候选只有部分字段可溯源

- **WHEN** Qwen 候选的 `title` 有有效来源，但某个可选书目字段缺少 provenance 或引用悬空来源
- **THEN** 系统保留该候选和有来源的 `title`，并清空该可选字段及其无效 provenance
- **AND** 缺少有效主标识、`title` 或其有效来源时，系统丢弃该候选
- **AND** 同批其他有效候选仍可继续审阅

#### Scenario: 书目响应包含有效和不可采用资料

- **WHEN** Qwen 返回校验位错误的可选 ISBN、Google Books 返回非正页数，或 Open Library 返回超长主题
- **THEN** 系统只清空该可选字段及其 provenance，保留通过主标识和来源校验的候选及其他有效字段
- **AND** 仅对实际清空了无效可选值的候选，页面显示未采用的字段名，不显示原值；正常缺省字段不提示
- **AND** 有可用候选、零命中、整批候选不可用、供应商请求失败及输入校验失败有各自的结果或错误呈现

#### Scenario: 已保存图书重新查询

- **WHEN** 家长对已经人工修正的图书重新联网查询
- **THEN** 系统只显示字段差异建议
- **AND** 不得默认覆盖任何已有表单值，不论其既有来源为何
- **AND** 查询失败不保存任何修改；重试后采纳同名候选，只给实际补入的空白字段记录联网来源，已有书名保留原来源
- **AND** 确认保存更新原图书 ID 并保留阅读历史，馆藏数量不增加

### Requirement: Lookup capability SHALL remain separate and minimize disclosure

联网资料查询 SHALL 作为独立 `catalog_lookup` capability 管理，与聊天 generation、OCR、document parser
和 AnythingLLM 选择相互独立。后台 SHALL 展示 provider、model、region、readiness 与 retention 状态。
Provider 请求 SHALL NOT 包含宝宝昵称、出生日期、成长事件、家庭备注或成员身份。原始搜索页、长网页
正文和原始模型响应 SHALL NOT 持久化。所有保留的来源 URL SHALL 是规范化、无凭据且不超过 2,048
UTF-8 字节的 HTTPS URL；可信字段投影和候选隔离 SHALL NOT 放宽该要求或完整字段级来源约束。

#### Scenario: 复用百炼 API Key

- **WHEN** 管理员已保存并批准百炼凭据，且用户显式选择 Qwen catalog lookup
- **THEN** 系统 MAY 复用已保存的百炼凭据、Workspace 和保留选择，并使用固定 `qwen-plus` catalog 模型
- **AND** 玩具 lookup 的选择、状态披露和请求快照仍与聊天/OCR 独立
- **AND** Qwen 结构化请求不设置 `max_tokens` 或 `max_completion_tokens`，并继续由候选数、字段长度、响应字节、超时和取消保持有界

#### Scenario: DashScope 原生来源通道尚未交付

- **WHEN** 评估当前 Qwen catalog 来源质量与完成状态
- **THEN** DashScope 原生 source metadata、独立结构化映射和本机代码绑定来源的两阶段通道只作为后续质量增强
- **AND** 当前实现和模拟测试不得替代真实上游 attended 验收

#### Scenario: 图书查询凭据独立

- **WHEN** 用户明确选择 Open Library
- **THEN** 系统不要求 API Key
- **AND** 书名查询采用当前查询条件下的匹配 edition，而不是 work 的任意首个 edition key
- **AND** 单次书名查询不为每个版本或作者追加 N+1 请求，单个畸形候选也不使其他有效候选失败

#### Scenario: Qwen 图书来源和摘要按版本隔离

- **WHEN** 显式 Qwen 图书查询的候选包含非法、无关或重复来源，或来源摘要缺失或无效
- **THEN** 系统 SHALL 按版本丢弃无效来源、去重相同 ID 的相同来源，并撤销冲突 ID 的全部证据
- **AND** 系统 SHALL 只清空不可用的来源摘要和失去有效证据的可选字段，且清理相应来源引用
- **AND** 系统 SHALL 仅保留由本版本的可信出版社或书目数据库来源支持的书名，用户手动采纳后方可预填

#### Scenario: Qwen 图书完整显示来源摘要并严格限制响应总大小

- **WHEN** 整次 Qwen 图书原始响应不超过 524288 字节，且某条来源摘要有效
- **THEN** 模型结构化约定、适配器、API 和 Web SHALL 无单字段长度限制并逐字保留摘要，包括有效的超长多字节摘要
- **AND** 用户 SHALL 能在候选和采纳核对区展开查看摘要，保存沿用现有字段来源引用的合同
- **WHEN** 响应声明长度或流式累计大小超过 524288 字节
- **THEN** 系统 SHALL 拒绝该响应，停止读取并返回脱敏的既有错误

#### Scenario: Qwen 图书整批候选不可用

- **WHEN** Qwen 书目响应无法解析，或候选缺少可追溯的可信书名来源且没有其他可用候选
- **THEN** API SHALL 继续返回 `502 catalog_response_invalid` 及同一服务端 `requestId`，并分别提供 `unparseable_response` 或 `missing_title_source`
- **AND** 错误响应、日志及 Web 错误提示 SHALL 省略原始上游内容和被丢弃值，查询、编辑草稿及保存记录 SHALL 保留

#### Scenario: 管理员配置 Google Books

- **WHEN** 用户明确选择 Google Books
- **THEN** 系统只使用管理员单独保存的 Google Books API Key，且不在状态响应中回显

#### Scenario: 用户取消查询

- **WHEN** 用户取消正在进行的联网资料请求或切换账号
- **THEN** 系统中止请求并清除请求内候选
- **AND** 不保存 provider 原始响应或候选草稿

#### Scenario: 用户取消已经预填的候选

- **WHEN** 用户选择候选后取消、切换供应商或重查失败
- **THEN** 系统恢复候选注入前的表单状态，或继续把这些字段标为待确认候选
- **AND** 不得绕过确认把候选值伪装成人工来源保存

### Requirement: Catalog lookup lifecycle SHALL be bounded and recoverable

Catalog provider 操作 SHALL 在 30 秒内终止，API 路由 SHALL 使用 35 秒 operation timeout，浏览器 SHALL
使用 45 秒 watchdog。浏览器 watchdog SHALL 覆盖请求发送、等待响应和完整响应体读取，SHALL NOT 在仅
收到 response headers 后提前解除。成功、有响应但无候选、错误、超时和用户取消 SHALL 都进入明确终态；
WebUI SHALL 释放当次 controller 与 busy 状态，并按当前 session、表单可编辑性和 provider readiness
重新计算查询与取消控件。

带 request signal 的 catalog lookup 和 resource-photo preview 若需要等待 provider-admin mutation barrier，
该 barrier 等待 SHALL 受同一 API operation signal 约束，SHALL NOT 在 provider timeout 启动前无限等待。
等待期间收到取消或 operation deadline 时，系统 SHALL 在构造 provider 或调用 transport 前终止，并
SHALL NOT 留下未处理的 promise rejection。

照片线索提交到 catalog lookup 后，照片卡片 SHALL 只显示已经完成交接并指向 catalog 状态区的提示。
真实查询进度、结果和错误 SHALL 只由对应 catalog 状态区负责；照片卡片 SHALL NOT 在请求终止后继续显示
“正在联网查找”。

#### Scenario: 响应头已返回但响应体停滞

- **WHEN** catalog API 已返回 response headers，但响应体在浏览器 45 秒 watchdog 内未能完整读取
- **THEN** 浏览器把本次查询终止为超时，而不是永久保持 busy
- **AND** 服务端自身仍分别受 30 秒 provider 与 35 秒 API operation timeout 约束

#### Scenario: 查询在 provider 配置写入期间被取消

- **WHEN** catalog 或 resource-photo 只读调用正在等待未完成的 provider-admin mutation barrier，且其 request signal 被取消或达到 operation deadline
- **THEN** 等待立即以固定取消错误终止，不继续创建 provider 或发起上游 transport
- **AND** provider 专属 timeout 尚未启动也不能使该等待变成无界
- **AND** barrier 后续完成不得产生迟到上游调用或未处理 rejection

#### Scenario: 查询进入任一终态

- **WHEN** 查询成功、无候选、返回错误、超时或被用户取消
- **THEN** 页面释放当次 controller 与 busy 状态并停止加载态
- **AND** 没有活动请求时取消控件恢复禁用
- **AND** 当前会话、表单和 provider 仍允许查询时，联网查找控件恢复可用

#### Scenario: 照片线索交接给目录查询

- **WHEN** 家长点击“使用该线索联网补全”并提交有效照片线索
- **THEN** 照片卡片说明线索已交接，并引导家长查看对应 catalog 状态区
- **AND** catalog 状态区展示真实的进行中与最终结果
- **AND** 查询终止后照片卡片不得仍声称正在联网查找

### Requirement: WebUI SHALL keep toy and book management independent

WebUI SHALL 在独立一级入口“成长资源”下提供独立玩具与图书列表、搜索、详情、录入和时间线，且 SHALL
NOT 在宝宝档案内部重复资源切换项。玩具页面 SHALL 展示能力
关联、挑战与玩耍事件；图书页面 SHALL 展示具体版本、阅读/理解目标与阅读事件。所有联网候选、来源和
字段差异 SHALL 在保存前可见。

每个资源库 SHALL 把“查询已保存资料”和“导入/新增资料”呈现为两个可区分且不会同时混杂主要任务的
视图。直接进入或刷新资源库时 SHALL 默认显示已保存资料查询；照片识别、联网 catalog lookup、候选核对
与手工录入 SHALL 只位于用户显式打开的导入/新增视图。本地库查询与联网查找 SHALL 使用不同标签，且
切换视图或资源库 SHALL NOT 自行触发 catalog 请求或任何创建、更新、删除。

玩具和图书 SHALL 各自维护筛选、导入草稿、照片线索、候选和请求状态。当前会话内离开再返回时，尚未
保存的对应资源草稿 SHALL 保留且 SHALL NOT 被另一资源类型覆盖；明确取消/重置、刷新、退出、会话失效
或账号切换仍 SHALL 按既有清理合同移除瞬态状态。

#### Scenario: 家长进入玩具库查询已有记录

- **WHEN** 家长直接进入或刷新玩具库
- **THEN** 页面默认显示“查询已保存玩具”和已保存玩具列表/筛选
- **AND** 页面不自动展开导入表单，不调用联网 catalog provider，也不创建或修改玩具

#### Scenario: 家长从查询切换到导入后返回

- **WHEN** 家长在玩具导入视图填写未保存内容，切换到查询视图后再返回导入视图
- **THEN** 同一登录会话内的玩具草稿继续保留
- **AND** 两次视图切换本身不发起联网查找或业务写入

#### Scenario: 玩具和图书的查询与导入状态相互隔离

- **WHEN** 家长带着未保存玩具草稿切换到图书库
- **THEN** 图书库默认展示自己的已保存图书查询，不显示玩具导入字段、候选或请求状态
- **AND** 家长返回玩具导入视图时原玩具草稿仍在，除非期间发生了明确取消或既有会话清理边界

#### Scenario: 家长新增玩具

- **WHEN** 家长打开“新增玩具”
- **THEN** 页面提供玩具专用手工字段、联网查找和能力候选
- **AND** 不显示作者、出版社或 ISBN 作为核心表单

#### Scenario: 家长新增图书

- **WHEN** 家长打开“新增图书”
- **THEN** 页面提供 ISBN/书名查找、版本候选和书目字段
- **AND** 不显示玩具能力或玩具挑战字段

#### Scenario: 已确认出生日期变化

- **WHEN** 已打开资源时间线后，宝宝的已确认出生日期被更正、重新载入或停用
- **THEN** 页面立即按浏览器本地日历日重算现有事件月龄标签
- **AND** 不重建或覆盖尚未保存的挑战/目标关联表单

### Requirement: Toy and book records SHALL remain private and lifecycle complete

两组领域数据 SHALL 纳入 session/Origin/CSRF、活动 authority、FORCE RLS、窄 grants、PAF2、乐观版本、
幂等创建、stop-use、purge 和 offline evidence。归档 SHALL 保留历史；资源级永久删除 SHALL 在单个领域
事务内级联其目标与事件，并说明不构成 WAL、快照、备份或导出清除证明。

#### Scenario: 家庭 purge 完成

- **WHEN** active-payload purge 成功提交完成回执
- **THEN** 玩具、能力关联、挑战、玩耍事件、图书、图书目标和阅读事件均不再存在

#### Scenario: 陈旧页面尝试修改已归档资源

- **WHEN** 另一页已经归档玩具或图书后，陈旧页继续修改顶层或子记录
- **THEN** repository 在同一事务锁定父记录并返回版本冲突
- **AND** 恢复资源前不得写入能力、挑战、目标或事件

#### Scenario: 普通聊天在 D1 期间生成

- **WHEN** 用户发送普通、健康或育儿问题
- **THEN** 聊天 provider 请求不包含任何已保存玩具、图书、目标或事件
- **AND** 联网录入 provider 的存在不会使聊天路径读取这些 repository

### Requirement: Future assistant retrieval SHALL require an explicit toy or book intent

D2 MAY 增加明确玩具/图书/阅读/挑战意图下的有界读取，但 SHALL 与 D1 分开交付。每轮最多投影 5 个匹配
条目和有界近期事件，SHALL 保存实际使用版本的加密 turn provenance，并 SHALL 指示模型只总结家长记录、
区分事实与推断。普通对话和健康意图 SHALL NOT 顺带读取。

#### Scenario: 用户询问某个拼图的进度

- **WHEN** D2 已启用且本地意图明确命中具体玩具
- **THEN** 系统只读取该玩具的有界近期事件并记录版本来源
- **AND** 回答不得把完成记录解释为诊断、ASQ 分数或年龄达标证明
