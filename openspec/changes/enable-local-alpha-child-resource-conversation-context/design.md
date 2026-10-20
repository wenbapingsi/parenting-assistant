## Context

D1 把玩具与图书拆成两个独立 bounded context，并刻意让聊天保持零读取。D2.1 只打通活动玩具/图书
identity 与按日期玩耍/阅读事件的只读问答路径；联网 catalog 仍只负责录入候选，AnythingLLM 仍只保存
公开知识。D1 已保存的能力关联、挑战和阅读/理解目标在本阶段不读取、不投影，留给后续独立设计。
成长事件不是临床量表，模型不得根据出现次数或阶段名称自动推导“掌握”、年龄达标或诊断。

## Goals and non-goals

D2.1 的目标是让明确的玩具进度、图书阅读、图书理解或二者混合进度问题获得有界家庭事实，并让用户在
即时回答和历史回放中核对本轮实际读取了哪些档案版本和事件。确定性趋势计算、逐句 citation、详情深链、
自动写回和主动建议留给后续阶段。

## Component boundaries and message flow

1. 会话入口完成 session、活动 authority、请求 schema 和本地安全门禁。
2. 本地意图分类只产生 `toy_progress | book_reading | book_comprehension | mixed_progress` 或不触发。
   普通咨询和健康意图不得为了“可能有帮助”而读取资源库。
3. child-resource context selector 通过独立只读 ports 查询当前家庭，最多选择五个资源；每轮跨所有来源最多
   投影五条近期事件。它不调用 catalog provider、知识引擎或 generation provider。
4. selector 只把活动资源 identity 与本轮选中的按日期玩耍/阅读事件映射成独立结构化 context；不读取
   能力关联、挑战或阅读/理解目标。档案/事件内部 ID 只用于本地持久 provenance，不进入 generation
   provider；catalog URL、完整档案和未采用记录不进入模型。事件中已选择的有界家长观察可以进入。
5. Agent 把该 context 与宝宝资料、ASQ、体检、公开知识和历史对话保持为不同字段，并增加事实约束。
6. generation 尝试后，会话服务在同一 turn 保存回答与 `childResourceContext`；API 只公开来源面板所需的
   删减投影。
7. WebUI 从服务端 provenance 确定性渲染徽标与来源面板。模型正文中的自报来源不构成产品来源证据。

## Intent and selection semantics

- `toy_progress` 只查询活动玩具 identity 和玩耍事件；
- `book_reading` 只查询活动图书 identity 和阅读事件；
- `book_comprehension` 可以读取阅读事件中的人工理解信号，但不读取目标或推断未记录信号；
- `mixed_progress` 才允许同时投影玩具和图书；
- 不触发资源意图时 context 为 `null`，而不是执行一次全库搜索；
- 明确意图但无匹配记录保存 `no_match`，repository/selector 不可用保存 `unavailable`，两者不得伪装成
  “系统没有这类资料”。

选择必须是确定性、有序和有上限的。资源总数最多五个，事件总数最多五条；发生日期优先于录入日期，
相同日期沿用 repository 的稳定顺序。`retrieved` 必须至少包含一个来源，`no_match | unavailable` 不得
携带来源。D2.1 selector 只返回 `active` 资源，不读取已归档资源、未确认 catalog 候选、能力关联、
挑战或目标，也不把联网能力标签当作宝宝表现。

## Turn provenance data model

加密 turn envelope 增加可空 `childResourceContext`：

- `intent`：四种资源意图之一；
- `status`：`retrieved | no_match | unavailable`；
- `usedForGeneration`：最小 context 是否到达 generation adapter 调用边界；
- `sources`：最多五项，每项保存 `kind`、资源 ID、资源版本、有界显示名快照，以及本轮实际采用事件的
  ID、版本和发生日期；全部来源合计最多五条事件。

显示名快照属于成员私有家庭数据，必须随 request envelope 使用 PAF2 保护。它用于资源后续改名、归档或
删除后的历史来源显示；UI 不公开 ID。旧 envelope 解码为 `childResourceContext=null`，不得读取当前资源
库反推或补写历史。即时响应、精确幂等重放、刷新和重启必须返回同一 provenance。

`usedForGeneration=true` 表示 context 已交给 generation adapter，不证明远端供应商已接收或回答采用了
它。`provider_fallback` 仍可保留 true，但 UI 必须说明回退回答没有采用该资料。普通本地 safety/policy
turn 的 context 为 null；`no_match | unavailable` 是状态型 `local_policy` 例外，会保存非空 context、
`usedForGeneration=false` 和空 sources，但不调用 knowledge 或 generation provider。

## API and WebUI

workspace turn 响应增加必有、可空的严格 `childResourceContext`。公开投影保留 intent、status、删减后的
披露状态、显示名、资源类型/版本、事件数量和日期；不得返回家庭备注、玩法正文、理解正文、外部 URL 或
provider 查询词。

回答 meta 增加“家庭记录 · 玩具 N / 图书 N”徽标，回答正文下方增加原生 `<details>` 来源面板。面板逐项
显示资源类型、保存时名称、档案版本、采用事件数和日期范围，并区分“已带入生成请求”和“已检索但本地
回退未采用”。`no_match` 和 `unavailable` 也要显示确定性状态。动态文字只能通过 `textContent` 渲染，
不得发起图片或外链请求。D2.1 不增加手工选择器，详情跳转后置。

## Lifecycle, deletion and context reuse

资源归档保留既有历史来源，但当前 D2.1 selector 固定只读取 `active` 资源，已归档资源不会进入新的
context。资源永久删除会移除资源、目标和事件活动行，但不会自动删除已经独立保存的成员私有对话正文
与来源快照；删除确认和保留政策必须说明这一点。

成功删除后，该资源不得进入任何新 child-resource projection。既有 provenance 引用缺失资源的 provider
turn 也不得再次作为后续 generation 历史上下文发送；实现可以在历史选择时把该 turn 标为 context-
ineligible，不能仅依赖“本轮重新检索为空”。用户若还要从活动库删除旧回答和来源快照，必须另行删除
对应成员私有对话。家庭 stop-use/purge 继续覆盖资源行、turn 和 provenance。

## Security and privacy

- 只读 selector 必须使用当前服务端 principal，拒绝浏览器提交 household/member/resource 坐标；
- 最大五资源/五事件、字符串/日期/版本和总 envelope 大小均须在 API 与 repository 边界复验；
- 家庭资源永远不发送给 AnythingLLM/RAGFlow；公开知识不能覆盖家庭事件事实；
- 只有已获当前 generation provider 家庭数据批准的受监督 Alpha 才能披露最小投影；
- 请求、上下文、名称、ID、事件、模型输入和上游错误不得进入日志；
- 登出、过期、账号切换和迟到响应必须清除或丢弃已渲染来源。

## Failure handling and observability

本地安全与普通策略路径不读取资源。明确资源意图的 selector 无匹配时固定返回状态型 `local_policy`，
保存/显示 `no_match` 且 knowledge/provider 调用数为零；selector 失败同样固定返回状态型 `local_policy`，
保存/显示 `unavailable`，不得把故障说成没有记录，也不调用 knowledge/provider。只有 `retrieved` 才进入
generation；其 generation 失败沿用固定 provider fallback，不调用另一供应商，并保留真实披露 provenance。
日志只允许 intent、状态、来源/事件数量、耗时区间和固定错误码，不记录名称、ID、日期或正文。

## Deployment and migration strategy

本变更不新增明文资源索引，也不把资源同步到外部服务。若 turn provenance 复用加密 request envelope，
迁移必须保持旧 v1/v2/v3 envelope lossless 读取、扩展最大字节门禁，并同步更新 migration receipt、离线
archive/quarantine/restore、purge、数据库 attestation 和本地升级检查。升级不重写旧 turn 或资源。

## Alternatives

### 把来源附注拼进模型回答正文

拒绝。模型正文不能证明实际 repository 读取，且无法可靠支持严格校验、删除后的上下文筛选和历史 UI。

### 把玩具/图书同步到 AnythingLLM

拒绝。外部知识引擎只承载公开或获授权参考资料，不是家庭事实源，也没有当前资源生命周期权限模型。

### 每轮把全部资源和事件发送给模型

拒绝。它扩大隐私披露、token 成本和误匹配风险，也使普通问题意外读取家庭行为记录。

### 删除资源时自动删除所有相关对话

暂不采用。对话是成员私有的独立历史，可能同时包含其他问题；D2.1 选择阻止相关旧 turn 再进入模型
上下文，并把历史副本与删除当前对话的动作分别说明。
