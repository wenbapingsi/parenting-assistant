# 本地 Alpha.2 真实数据验收与质量实验室手册

状态：**UI-C1 已实现并通过 Node 24 完整门禁与登录后只读 snapshot smoke；所有 attended 行仍待完成**

适用范围：单家庭、双成人、单机 loopback 的受监督本地 Alpha

对应变更：`openspec/changes/add-local-alpha-quality-lab/`

## 目标与边界

本手册用于确认真实资料或真实供应商操作在产品中的完整行为，并在 UI-C1 已接入的操作范围内用
`#/lab` 辅助定位失败阶段。它不是生产验收、医疗准确性证明、供应商合规批准或自动化测试报告。

质量实验室只读：查看单次运行或上下文不得重放请求、执行 provider 业务操作或应用候选，也不得保存、
确认、发布、归档或删除正式资料。快照仅可向固定 loopback AnythingLLM `/api/ping` 与 Docling `/ready`
发出无凭据 readiness GET，不携带用户内容，也不执行生成、OCR/解析或检索。正式动作仍在 ASQ-3、体检、
成长资源、知识资料和 AI 助手各自模块中显式执行。

第一切片只有两种诊断来源：

1. 当前页面内存中最新 30 条单次运行记录，刷新、退出、会话失效或切换账号即清除；
2. 当前成员一条已保存会话的删减运行投影，来自既有加密 turn provenance，不是新的 trace 数据库。

服务端通过 `sourceRecord=existing_encrypted_turn` 明确第二类来源，通过
`diagnosticProjectionStored=false` 明确只是不保存新的投影；已有加密 turn 仍按原保留规则存在。旧 turn 未
保存知识 trace 时只能显示“未记录”，运行详情不会为了补齐它触发一次新检索。

它不会保存或显示提问、回答、报告正文、宝宝/资源名称、文件名、OCR 文本、RAG query/chunk、provider
原响应、API Key 或 endpoint。当前页面内运行记录只覆盖质量快照、手工本地组件刷新、供应商合成连接
测试和知识检索预览；已保存会话另由精确坐标生成只读投影。OCR/Docling 文档预览、照片识别和玩具/图书
目录查询尚未接入实验室的逐操作记录，也没有跨重启的 OCR/Docling/目录/RAG 通用运行历史；这些操作的
当前结果必须以各自业务页为准。

诊断中的 `provider` / `provider_fallback`、`providerPath` / `externalProviderSelected` 只表示选择或进入过
供应商路径，不能证明远端已经收到请求；`remoteReceiptProven=false` 也不得被改写成成功送达。诊断
`schemaVersion` 只版本化返回投影；旧 turn 未保存真实 generation contract/version 时必须显示“未记录”。
文档 `local_pipeline` 也不是整条链路“绝不外发”的证明：原件 OCR/Docling 可以在本机完成，但后续只有
在另一次逐次同意后，有限 evidence 才能交给语义模型；`rawSourceLeavesDevice` 只描述前者，
`semanticAnalysisRequiresSeparateConsent=true` 保留后者的独立同意，两次处理必须分别核对。

AnythingLLM 快照同样只观察固定 loopback 连接器：`connectionScope=fixed_loopback` 表示本机连接范围，
`downstreamDisclosure=not_observed` 表示诊断没有观察到它配置的下游 embedding/LLM 是否接收内容。
configured/ready 不能被写成“知识资料不会离开设备”，也不能替代 AnythingLLM 自身的供应商配置审查。

## 验收前准备

1. 只在家庭两位成人均知情且同意的受监督本机执行；不要通过屏幕共享、工单或聊天工具传播真实正文。
2. 使用项目要求的 Node.js 24，确认当前 commit 和工作区；不要在验收表里记录私有路径或凭据。
3. 在仓库根目录运行 `npm run alpha:stack:doctor`，分别确认 Web、AnythingLLM 和 Docling 的实际状态。
   “ready”只表示依赖可达，不能替代下面任一业务行。
4. 访问 `https://127.0.0.1:3444/#/lab`。记录 UI 显示的诊断 schema、所选 provider/model/parser 和知识
   引擎 configured 状态及“快照检查时间”，但不要记录 Key、Workspace、可配置 endpoint 或容器信息。
   固定组件卡可显示代码内置 loopback 地址，但 snapshot API 本身不返回 endpoint。每次进入
   该入口都会重新读取质量快照并用同一结果渲染三项组件卡片；不会自动再调用旧组件状态接口。原“刷新
   组件状态”按钮仍是需要操作者显式点击的独立检查。
   模型或知识引擎的 `configured` 只表示配置存在，不是连接测试结果。当前 OpenAI 管理端尚未采集获批
   concrete region，家庭资料路径保持 fail closed；不要用已保存/已选择状态代替真实可调用证据。
5. 为会发生删除/撤回的知识生命周期行创建可丢弃的合成公开资料和独立版本；不得用家庭唯一真实资料
   做破坏性 canary。

## 可共享证据格式

每次只追加一行以下内容；`场景备注` 必须是非敏感结论，不得粘贴输入、输出或原件截图。

| 字段           | 允许值/示例                                                 |
| -------------- | ----------------------------------------------------------- |
| 场景 ID        | `DOC-01`                                                    |
| commit/build   | Git commit；不含本机用户名或路径                            |
| 本地日期       | `YYYY-MM-DD`                                                |
| fixture 类别   | `真实 ASQ-3`、`合成公开知识资料`，不写标题/文件名/宝宝信息  |
| provider/model | 实际显示的标识；未知写“未提供”                              |
| schema/version | 诊断/业务 schema 版本；未知写“未提供”                       |
| 结果           | `pass` / `fail` / `blocked`                                 |
| 耗时档         | `<5s`、`5–30s`、`30–120s`、`>120s`                          |
| 失败阶段       | 配置/准备/HTTP/provider/解析/上下文/检索/输出合同/展示/未知 |
| 场景备注       | 只写采取下一步所需的非敏感结论                              |

禁止进入 Git、PR、issue、终端粘贴或共享截图的内容包括：宝宝事实、昵称、问题/回答、报告值/正文、资源名称、
文件名、OCR/RawDocument、知识 chunk、请求/响应 body、API Key、proof/session、DSN 和 upstream ID。

## UI-C1 只读诊断走查

- [ ] `LAB-01` 登录后打开 `#/lab`，确认快照只显示固定依赖 readiness、当前 provider/model/parser 以及知识
      引擎是否 configured；只允许上述两个固定无凭据 GET，不显示 endpoint、Workspace、Key、容器或上游
      正文，不执行业务 operation；这里的 endpoint 禁止项是 snapshot payload 与任意可配置地址，既有组件卡
      只可从前端固定映射显示代码内置 loopback 地址。AnythingLLM 行显示 fixed-loopback 与“下游外发未观测”，
      不显示“不外发”。
      核对页面显示本次 `checkedAt`，且自动进入只产生一轮质量快照请求，不重复请求 legacy runtime status。
- [ ] `LAB-01A` 核对 parser 两列语义：local 为“配置可用/不依赖独立运行服务”；Docling 配置可用且运行时
      与本次固定 probe 的 ready/unavailable 一致；Qwen 配置可用性来自已保存配置而云端运行时为“未观测”。
      任一状态都不能写成真实文档解析或准确率已经通过。
- [ ] `LAB-02` 完成一次支持的页面操作，确认形成一条有开始/结束、结果和耗时的瞬态记录；未知字段明确为
      “未提供/不可用”，选择详情不会触发重放或写入。页面内记录显示“页面操作耗时”，保存会话投影的
      latency 显示“模型调用耗时”，两者都不证明远端已经收到请求。
- [ ] `LAB-03` 用当前成员一条已保存会话的精确 request 坐标检查上下文；只出现类别状态、有限数量和必要
      版本坐标，不出现提问、回答、名称、报告字段、备注或 OCR/RAG/provider 正文。provider/model 应来自
      会话不可变绑定；有匹配 turn metadata 时只额外显示“模型版本”和调用指标，不出现“适配器版本”。
- [ ] `LAB-03A` 核对 diagnostic schema 与真实 generation/business contract/version 分栏；未持久化值显示
      “未记录”。provider/fallback 不显示为“远端已接收”，local pipeline 不掩盖另行同意的语义外发。
- [ ] `LAB-03B` 分别检查一次 provider 失败和一次 local policy/safety 回答：失败 turn 即使没有 provider
      metadata 仍显示会话绑定的 provider/model；本地回答显示“跳过模型调用”且不暗示进入 provider 路径。
- [ ] `LAB-04` 分别使用畸形、当前成员不存在和另一成员的坐标，确认外部行为统一为未找到，不能枚举。
- [ ] `LAB-05` 在详情请求 pending 时切换账号，再分别退出、会话失效和刷新；旧列表/选择被清空，迟到响应
      不污染新账号，正式资料和 provider 均无变化。

## Alpha.2 attended 真实数据矩阵

### 文档与结构化资料

- [ ] `DOC-01` 导入一份真实 ASQ-3，核对分类、阶段、日期、五领域候选、evidence 和只填空字段行为；人工
      核对后才保存，随后完成既有夫妻确认流程。
- [ ] `DOC-02` 导入一份真实健康体检，核对分类、日期/月龄、测量值和结论候选；人工核对后才保存和确认。
- [ ] `DOC-03` 上传一份无关文档，确认结果保持 `unknown`，没有自动路由或半成品正式资料。
- [ ] `DOC-04` 分别制造解析取消、超时和结构无效；以文档业务页为当前权威，确认表单/原件按既有规则
      保留，且错误状态不额外回显 provider 原响应或超出既有授权对照区域的正文。UI-C1 尚不为这些解析操作生成实验室终态，不能把缺少记录
      解释为没有执行或执行成功。

### 受管知识资料

- [ ] `KNOW-01` 用可丢弃公开 fixture 完成 save → publish → retrieve，并在新会话确认只使用 current
      published 白名单和删减来源。
- [ ] `KNOW-02` 对 current 运行 sync check；制造 exact 远端缺失后从已校验本机原件 rebuild，确认没有
      创建新业务版本。
- [ ] `KNOW-03` withdraw fixture，确认它立即退出新检索；注入一次清理失败并在重启后 retry，最终只删除
      exact managed identity。
- [ ] `KNOW-04` 撤回最后一份 current 后确认治理仍开启，AnythingLLM 手工/未知文档不会重新进入回答。

### 玩具、图书与成长事件

- [ ] `RES-01` 用一组玩具照片只提取检索锚点，显式联网补全并人工选择候选后保存；照片步骤不得单独填满
      成长/安全字段或自动保存。
- [ ] `RES-02` 用一张可读中文封面识别书名，显式选择目录 provider、人工核对联网候选后保存具体版本。
- [ ] `RES-03` 分别新增一条玩耍和阅读事件，再询问最近进度；回答必须读取已采用事件并显示可核对来源，
      不能仅凭次数推断“掌握”。
- [ ] `RES-04` 覆盖目录无候选、取消、超时和结构无效；以成长资源业务页为当前权威，确认按钮恢复、草稿
      保留且无自动 provider fallback。UI-C1 尚不记录照片识别或目录查询终态，不能要求实验室与页面对账。

### 身份、恢复与审核收件箱

- [ ] `OPS-01` 丈夫和妻子分别登录、切换并回到同一深链；私有会话/瞬态候选/实验室记录不跨账号保留。
- [ ] `OPS-02` 用两个账号检查同一审核事项的已读隔离和来源重载；任一来源失败时不得显示权威零项。
- [ ] `OPS-03` 刷新 ASQ、体检、成长资源、知识和 `#/lab` 深链，确认正式资料可从服务端恢复而瞬态诊断
      清空。
- [ ] `OPS-04` 执行一次完整 `alpha:stack:restart`，确认数据库资料、知识目录和审核收件箱恢复；不把
      readiness 当作业务质量通过。

### 模型输出与本地回退

- [ ] `MODEL-01` 使用当前已批准的真实模型完成一次正常、有来源的宝宝资料或成长资源回答。
- [ ] `MODEL-02` 通过受控 fixture/transport 制造结构输出无效，确认公开错误或合资格的有据本地短答符合
      当前场景策略，实验室阶段为输出合同而非伪造 provider 成功。
- [ ] `MODEL-03` 制造 timeout/明确 unavailable，确认页面释放 busy、保留原输入，且只有既有允许场景进入
      本地回退。
- [ ] `MODEL-04` 取消请求，确认不触发本地有据回退、不保存伪成功回复，迟到结果不覆盖当前状态。

## 失败定位顺序

1. 先看正式业务页的用户可操作状态，确认失败发生在保存前还是保存后。
2. 再看实验室快照，确认所选 provider/model/parser/knowledge 状态；不得为补齐字段而再次调用服务。
3. 如果该操作属于 UI-C1 已接入范围，再选择本次页面内运行记录，核对耗时、外发类别、结果和错误阶段；
   OCR/Docling、照片识别和目录查询仍以原业务页终态为准。
4. 只有已有保存会话时才用其精确 request 坐标检查上下文；404 不得改用相似时间/文本猜测另一条 turn。
5. 仍无法定位时，只提交场景 ID、commit、错误码/阶段和非敏感复现步骤。需要检查真实正文时由有权家庭
   成员在原业务模块本机查看，不复制到诊断记录。

## Alpha.2 真实数据验收出口（不属于 UI-C1 工程预发布的完成声明）

只有同时满足以下条件，才可把 `v0.2.0-alpha.2` 描述为“真实数据验收与质量工作台检查点”。仅以
“UI-C1 质量实验室工程检查点”发布 prerelease 时，必须逐项披露这些行仍未完成，且不得使用前述描述：

- UI-C1 focused/full 自动化与 OpenSpec strict 门禁通过；
- 上述核心 attended 矩阵逐行留有脱敏证据，阻断性 P0/P1 缺陷为零；
- 账号切换、刷新和完整服务重启不丢正式资料，不跨账号残留瞬态数据；
- 已知缺陷、未执行行和 provider/地区/保留限制在发布说明中逐项披露；
- 仍明确 `productionReady=false`，不运行或绕过 production-family `release:check` 的未关闭门槛。

## 后续阶段（当前未实现）

### UI-C2：真实浏览器 E2E

使用隔离合成 fixture 覆盖登录、切换账号、深链刷新、表单保存、超时恢复、对话、审核收件箱和旧请求
污染。当前关于取消、迟到响应和零写入的 Web 证据是静态脚本/合同测试，不是真实浏览器 E2E；选型、
依赖与 CI 运行边界需独立评审，本手册的人工勾选也不能替代它。

### UI-C3：版本化质量评测集

使用非个人、授权清晰的固定 fixture 计算文档分类准确率、字段预填准确率、evidence 覆盖率、知识检索命中
质量和模型结构化输出失败率。先建立可重复 baseline，再以实测数据设置阈值；当前不预设或宣称准确率。
