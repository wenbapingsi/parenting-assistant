# Parenting Assistant

一个面向单家庭、默认私密且安全优先的育儿助手。默认开发入口仍只允许合成数据；
另有一条显式启用的、受监督的本地真实文字 Alpha，只能在两位成年参与者同意并且
操作者自行确认 provider 对该数据的处理许可后用于本机测试。它始终
`productionReady=false`，不包含真实微信外发或生产发布授权。

最新的 product-first 切片已在 `packages/local-alpha-core` 接通“任意非医疗文字 → 本地安全检查 →
获批 `family_sensitive` provider → 严格只读结构化输出 → PAF2 加密私有 turn”的组合级链路。
现已提供 fresh-only 数据库初始化、`127.0.0.1:3444` 同源 HTTPS Web UI、本地身份快速登录、
成员私有持久对话恢复，以及 OpenAI、MiniMax、Qwen、GLM、Kimi 的本地配置、合成连接测试与显式
选择。Web UI 会列出当前成员最近 20 个对话，并在刷新后恢复最新对话；每个新对话在首轮固定当时的
provider/model，后续最多只把同一对话、同一绑定的 4 个既有 provider turn 作为上下文。两份单次
proof 仍保留用于高级严格登录测试；快速模式不证明 proof 持有，只适用于受监督的可信单用户机器。
最新切片还支持夫妻手工保存一个宝宝基本档案草稿，由妻子确认后把昵称、UTC 月龄、带阶段日期/月龄的
兴趣和作息备注用于后续新问题；出生日期和未确认草稿不会发送给模型。首次建档后，昵称/出生日期默认
只读并由独立“修改基础资料”入口维护，兴趣/作息阶段表单只能保存观察日期和阶段内容，两个严格 API
合同都不能夹带修改另一组字段。夫妻可放弃待确认草稿，妻子可停用当前资料；页面把最近 10 个版本按
观察日期显示为兴趣与作息时间线，并可保留基础资料新建当天阶段；
更早版本仍加密保留到家庭整体清除。旧四字段加密资料会按原确认/更新时间兼容读取。每条工作区回答还会
明确显示本次生成适配器输入是否记录了结构化宝宝资料版本，资料更新不会改写旧回答的来源。回复的
原始来源与幂等重放状态分别展示，普通
对话支持固定赞踩原因、撤回反馈和单对话活动数据库行删除；旧 turn 只会成为来源未知、可查看/删除但
不可继续的 legacy singleton。宝宝资料区还提供独立的 ASQ-3 评测页签：每次评测可附带一份不超过
8 MiB 的 PDF、JPG 或 PNG 原件，支持本地预览、草稿修订，以及用户明确点击后由 macOS Vision 给出
OCR 文字，再由当前已选择并批准的生成模型判断 `ASQ-3 / 未知`、匹配非标准评估项名称并给出临时字段
建议。为保留表格行列关系，还可独立选择本机 Docling，把 PDF/JPG/PNG 规范化为含版面与表格的
`RawDocument v1` 后进入同一套规则/语义预填；原件不离开本机，解析失败只回退基础本地 OCR。也可复用
已配置批准的 Qwen 条目，在独立选择文档解析器并逐次
同意原件外发后交给固定的 Qwen3.5-OCR；其选择不跟随聊天模型，失败时只回退本机几何感知 OCR，不会改投另一家
云服务或自动调用聊天模型。代码注册表只会把已验证的 `asq3_report` 路由到既有 ASQ-3 草稿表单；模型不能写数据库，夫妻仍
须对照原件核对阶段、日期、五领域分数和报告区间，识别不会自动保存、评分或确认。
妻子确认后，报告进入按评测日期排列的阶段 × 五领域成长矩阵。同一阶段复测保留为独立报告。新对话
还可绑定一份当前已确认报告，并只把阶段、日期和五领域核对结果带入所选模型的生成请求；原件、文件名、备注
和 OCR 证据不会进入后续对话上下文。智能预填是另一次明确请求：本地 OCR 不外发原件，但其有界识别
文字会在逐次同意后发送给当前所选云模型。OCR 可在启动时显式切换到独立批准的阿里云图片模式；
Qwen 文档解析可接收不超过 7 MiB 的单张图片或不超过 8 MiB 的 PDF；PDF 原始字节通过固定名
`asq3-report.pdf` 的 Responses `input_file.file_data` 直接发送，不发送用户文件名，也不创建 OSS/公网
临时文件。原件外发、OCR 文字
外发和聊天分别是独立授权边界；任何路径都不会跨云供应商自动回退。

宝宝资料区新增独立“健康体检”页签和 `child-health-exam/v1` Business Schema，可把一份不超过
8 MiB 的 PDF/JPG/PNG 经本机 Docling 或本机 OCR 识别为体检日期、月龄、身高/身长、体重、头围、
出牙数、原报告结论和复查日期。字段别名、类型、单位与范围属于版本化 schema；当前所选模型只会在
逐次同意后接收有界识别文字，帮助匹配未登记的近义名称。识别仍只预填空字段，不会自动保存；夫妻
对照原件并勾选核对后，可把原件和结构化字段加密保存为草稿、继续修订或放弃，妻子可确认或停用。
页面保留历史并按体检日期展示已确认测量值。阶段 B1 已把发育、生长测量和出牙解释纳入健康门控；
阶段 B2 后续切片为 `alpha:web` 增加本地专用实验开关，默认开启普通发育/健康回答，可通过
`PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED=false` 在启动时关闭。只有健康意图才读取最近一份
当前已确认记录，并只发送体检日期、月龄、身高、体重及可选头围/出牙数；普通咨询不读取体检。使用的
体检 ID/版本和是否进入生成路径保存在加密 turn envelope 中，WebUI 显示版本徽标；原件、文件名、报告
结论、复查日期、草稿和停用记录仍不会进入对话上下文。急症、诊断、处方和剂量边界继续由本地 safety
拦截。“上次体检”“最近一次健康检查”等历史问法也属于健康意图，会读取最新已确认体检；模型只会
看到上述结构化测量，不能查看或复述原报告结论。这不是医疗服务或生产批准。

MiniMax M3 当前聊天接口没有协议级 JSON Schema 保证。对话适配器仍先执行完整严格校验；仅当
MiniMax 返回可由提示修复的 JSON/Schema 格式错误时，才在同一供应商、同一输入和同一总超时内自动
补发一次格式修复请求。第二次仍不合格就保存固定本地回退，不接收宽松字段，也不会改投其他供应商。

阶段 B2 新增宝宝资料区顶部的“导入资料”统一入口。用户选择一次 PDF/JPG/PNG 后，可复用当前
`local_pipeline`、`docling_local` 或 `qwen_ocr` 解析方式；后端只提取一次原件，再用同一份瞬态证据
同时运行 ASQ-3 与体检 Business Schema adapter，自动选择目标表单并显示逐字段原文/页码证据。自动
分类为 `unknown` 时不写入，可手工指定目标 schema 重试。点击“打开目标表单并预填”只填空字段并
保留原件预览，不勾选人工核对、不自动保存。用户还可逐字段标记接受、修改或拒绝，下载不含原件的
版本化 JSON 反馈样本，用于后续优化 schema alias；反馈不自动上传或持久化。基础资料文件、更多资料
schema、Word、批量上传和通用持久收件箱仍未接入。可执行步骤见
[本地真实文字 Alpha 手册](docs/runbooks/local-real-text-alpha.md)；持久对话边界见
[`add-local-alpha-conversation-workspace`](openspec/changes/add-local-alpha-conversation-workspace/)，完整范围与
仍未实现的自动保留、同意撤回、家庭级 purge 和 readiness 任务见
[`build-local-real-text-alpha`](openspec/changes/build-local-real-text-alpha/)，宝宝档案切片见
[`add-local-child-profile-alpha`](openspec/changes/add-local-child-profile-alpha/)，资料生命周期与逐轮版本
来源见 [`add-local-alpha-child-profile-lifecycle`](openspec/changes/add-local-alpha-child-profile-lifecycle/)。
兴趣/作息的年龄时间线与模型时态边界见
[`add-local-alpha-profile-timeline`](openspec/changes/add-local-alpha-profile-timeline/)。
ASQ-3 草稿修订、预览、OCR 与单报告对话的边界见
[`extend-local-alpha-asq3-guided-workflow`](openspec/changes/extend-local-alpha-asq3-guided-workflow/) 和
[`local-alpha-ocr-selection`](docs/adr/local-alpha-ocr-selection.md)；OCR 后的资料分类、模糊字段匹配和
代码路由见 [`add-local-alpha-semantic-document-prefill`](openspec/changes/add-local-alpha-semantic-document-prefill/)
及 [`local-alpha-semantic-document-prefill`](docs/adr/local-alpha-semantic-document-prefill.md)。独立的
Qwen3.5-OCR 原图解析与本机表格行重建见
[`add-local-alpha-qwen-document-parser`](openspec/changes/add-local-alpha-qwen-document-parser/) 和
[`local-alpha-qwen-document-parser`](docs/adr/local-alpha-qwen-document-parser.md)。这条 Qwen 文档路径
采用可读的业务语义 KIE 字段、逐字段校验与 90 秒解析超时；单个无效字段不会再使其他有效建议整体
作废，云端回退时页面只显示固定安全原因。除 injected transport 合同证据外，2026-09-10 已用非
个人合成/官方公开材料完成一次公共 endpoint canary，确认 Key、请求 envelope 与语义字段提取互操作；
2026-09-11 又以无个人信息合成 PDF 验证 `file_data` 加 KIE 请求返回 HTTP 200；完整应用桥接识别为
`asq3_report` 并产生 12/12 候选：20 月、2026-09-10、`60/50/50/40/40` 和五个明确的
`Above Cutoff -> on_schedule` 结果，PDF evidence page 全为 `null`。当 score 为空而同领域 result 为
`60 Above Cutoff`，或反向出现组合值时，只有同一 raw 恰有一个数字和一个明确区间才会同时恢复两项，
完整 raw 保留为 provider-attested evidence；多数字、无区间或冲突区间拒绝，也不会按阈值推算区间。
真实扫描版式的兼容回归还允许有界 Responses `processed_text` 作为辅助任务文本加入供应商自证语料；它
可能只是 fenced KIE JSON，不保证全文 OCR。实际中文 KIE 字段说明要求数字只含数字、结果不带分数、
缺失返回 `null`，并兼容跨行/全角连字符标题而不依赖 provider 自报类型。标题/类型都不可用时，必须同时有
月龄或日期锚点之一，以及至少三个不同能区的可靠 score evidence 才能作 ASQ-3 强结构兜底；普通体检、
弱结构或异常 evidence 仍为 `unknown`。这些结果只预填空字段，不会自动保存。
官方只示例 PDF `file_url`，当前参考未列 PDF `file_data`，也没有给出这一 KIE 组合的完整示例，因此它只是可能随上游变化而失效的 Alpha
互操作证据。两次 canary 都没有发送用户报告，也不是生产批准。

provider-neutral `RawDocument v1` 与本地 `docling-serve` adapter 现在已接入受监督 Alpha 的 ASQ-3
预填路由：丈夫/admin 可在表单中选择 `docling_local`；一次明确识别把 PDF/JPG/PNG 交给固定
`127.0.0.1:5002` sidecar，随后由 app-internal 瞬态 bridge 把有序文字/表格 evidence 投影到既有
ASQ mapper，并可在逐次同意识别文字外发后由当前所选模型做近义字段匹配。预填仍只覆盖空字段，
不会自动保存；Docling 不可用、超时或输出无效时仅回退一次基础本地 OCR，不会把原件改发 Qwen 或
另一家云服务。sidecar 使用固定 Docling Serve CPU `v1.32.0` 镜像 digest、loopback 发布、专用 bridge、
只读/tmpfs 和无产品凭证的独立 Compose；`alpha:docling:up` 会在启动后强制运行内存合成 PNG canary。
2026-09-11 已在真实 pinned sidecar 上通过该非个人 canary：provider version `1.10.0`，2590-byte PNG
得到 1 页、3 个 element/文字 element、48 个字符和 0 个表格；未记录识别正文。该证据只证明最小 live
互操作，不代表真实报告提取质量。Docling 只是 supervised local Alpha 的显式 OCR 例外，默认和生产
composition 继续禁止。独立 `child-health-exam/v1` 已从临时预览扩展到人工核对后的加密草稿、妻子
确认/停用、历史、测量比较和最近已确认记录的最小回答投影；OCR/模型本身仍无写权限。阶段 B2 在两套
既有生命周期之前增加了一次解析、自动分类、证据核对和反馈导出的统一入口，但仍不是可任意注册类型、
自动入库或批量处理的通用资料管线。基础与产品接线边界见
[`add-local-alpha-docling-raw-document`](openspec/changes/add-local-alpha-docling-raw-document/) 和
[`enable-local-alpha-docling-document-flow`](openspec/changes/enable-local-alpha-docling-document-flow/)，
[`add-local-alpha-health-exam-schema-preview`](openspec/changes/add-local-alpha-health-exam-schema-preview/)，
[`add-local-alpha-health-exam-lifecycle`](openspec/changes/add-local-alpha-health-exam-lifecycle/)，
阶段 B 的意图门控、上下文最小化、turn 来源及统一资料导入路线见
[`build-local-alpha-real-data-loop`](openspec/changes/build-local-alpha-real-data-loop/)，
以及 [`local-alpha-docling-raw-document`](docs/adr/local-alpha-docling-raw-document.md) 和
[`local-alpha-docling-document-flow`](docs/adr/local-alpha-docling-document-flow.md)。

本地运行基线现在保留前台 `alpha:web`，并增加后台
`alpha:web:up/status/restart/stop/logs`。未显式设置 secret root 时会使用已经 bootstrap 的约定路径
`~/.parenting-assistant-alpha-private/alpha-secrets`，但启动前仍执行完整 bundle/权限/数据库契约校验。
PID 与 silent log 只写入 bundle 同级的私有 `.runtime` 目录；非受管 3444 进程或 PID 身份冲突不会被
自动终止。需求与边界见
[`stabilize-local-alpha-operator-baseline`](openspec/changes/stabilize-local-alpha-operator-baseline/)。

## 权威来源

产品行为与验收标准以以下资料为准，代码与其冲突时应修正代码，而不是绕过规范：

1. [`openspec/changes/build-family-parenting-agent-mvp`](openspec/changes/build-family-parenting-agent-mvp/) 中的 proposal、design、specs 和 tasks。
2. [`docs/`](docs/) 中已接受的 ADR、发布门槛、数据保留草案、provider 矩阵、路线图和[实现追踪表](docs/implementation-traceability.md)。

每个功能修改必须在同一次交付中同步维护产品架构（路线图或 ADR）、需求与实现追踪、对应 OpenSpec proposal/design/spec/tasks，以及受影响的运行手册、provider 矩阵或数据策略；这些文档和严格校验未同步完成时，功能不得标记为完成。

`openspec/changes/build-family-parenting-agent-mvp/tasks.md` 是任务追踪来源；只有对应代码、测试和门槛证据齐全后，任务才可视为完成。

## 当前里程碑

当前已有一个可运行的 **M0：离线可信文字闭环（Mock WeChat）**，并在其上完成了 **P1.1：合成数据持久文字闭环**、**P1.2：合成异步恢复/不确定发送处置**、**P1.3：持久合成 HTTP/整服务重启验收 composition** 与 **P1.4：webhook 拒绝审计/确认时限验收** 的代码切片：

```text
签名 Mock 回调
  → 标准化文字事件
  → 入站事件、授权消息和 outbox 幂等记录
  → 安全预检查
  → 身份、家庭范围和成员权限
  → 最小上下文与结构化 AgentDecision
  → 普通记录或家庭主理人审核候选
  → 出站 ledger、有限重试和幂等投递
```

P1.1 另有一条显式测试 composition：签名 Mock 回调在 PostgreSQL 中原子写入消息与 outbox，BullMQ 只接收 ID，事务型 processor 写入固定安全回复、outbound ledger 与 delivery outbox，独立 sender 在发送前重新校验成员、绑定、版本、渠道能力和窗口，再投递到幂等 Mock transport。默认 API/worker 入口在生产 composition 不完整时仍保持 fail-closed。这不是官方微信集成，也不是可处理真实家庭数据的生产系统。

P1.2 在此基础上加入 `0008` service-wide recovery 索引、PostgreSQL 权威的全局 publisher/reconciler、五种可信 BullMQ retained 状态、审计化三段 queue repair、可取消 PostgreSQL transaction，以及 transport/finalization/handler/lock/lease 的有界时序。queue receipt gap 与渠道 `send_uncertain` 严格分离：后者没有官方状态查询或明确未送达证据时绝不自动重发。操作边界见[异步恢复与发送结果不确定处置手册](docs/runbooks/async-recovery-and-uncertain-delivery.md)。

P1.3 新增一个与默认 production 入口分离、仅限 development/loopback/固定合成家庭的 API + worker composition，以及独立存活的 loopback sink。live harness 会走真实 HTTP → PostgreSQL → Redis/BullMQ → conversation/delivery workers → sink，在 PostgreSQL 确认入站后 `SIGKILL` API/worker 并重启，验证恢复后只发送一次；还会模拟“sink 已接受效果但不返回确认”，验证 `send_uncertain` 在 worker 再次重启后仍不盲重发，并扫描子进程日志中的 URL、密钥、身份与正文。

P1.4 在该验收边界内新增 `0009` service-only webhook 安全事件分钟聚合，只记录可信 `channel`/`adapter_id`、固定原因 `INVALID_SIGNATURE`/`REPLAY_WINDOW_EXCEEDED`/`INBOUND_EVENT_CONFLICT`、计数与数据库时间，不保存正文、外部身份、请求头或自由文本。API 只有在独立短事务提交该聚合后才返回原定的 401/409；记录失败或 1 秒超时统一返回固定 503，精确重复回调仍返回 202 且不产生安全事件。API webhook/readiness 现在只依赖 PostgreSQL 与字段保护，不连接或等待 Redis；Redis 仍由 worker 异步链路负责。live harness 还新增只启动 API、不启动 worker 的 5 次预热 + 25 次顺序采样，用 nearest-rank 断言完整 202 响应 p95 小于 1000ms，并验证所有 outbox 保持 `pending`、sink 为 0。2026-08-24 已在本机 Docker PostgreSQL/Redis 上执行完整 `npm run check`，81 个测试文件、854 个测试全部通过且 0 skip，新 live 场景实际执行；在 GitHub CI 获得同一文件的可引用 **0 skip** 结果前，任务 5.2 与 5.8 仍保持未完成。运行边界见[本地持久合成 HTTP 与整服务重启验收手册](docs/runbooks/persistent-synthetic-http-restart.md)。

P1.5 新增一个可保留卷的本地合成开发栈：受 checksum 与 session lock 管理的 migration ledger、幂等且会验证完整父母/宝宝/绑定/canary 的合成 seed、长驻 API/worker、摘要型 Mock channel、固定 ID-only queue namespace，以及非 root Node 24 应用镜像与 Compose overlay。`npm run local:up` 会按 migrate → seed → API/worker/channel 顺序启动，`npm run local:smoke` 以固定合成消息验证首次投递与 callback 重放去重，`local:restart` 保留 PostgreSQL/Redis 状态。本机 Docker 栈已达到 healthy，并通过 smoke、API/worker restart 与再次 smoke；新增 Compose CI job 仍没有 recorded first-green/0-skip 结果。这不是管理中心、production composition 或真实渠道。详见[本地持久合成开发栈手册](docs/runbooks/local-durable-development.md)。

第一阶段生产加固基础新增 `PAF2` 版本化字段 keyring、production-only keyring 配置门槛、transaction-local household scope 和数据库运行角色 baseline preflight。当前第二阶段 expand checkpoint 又以 `0010` 验证两个历史消息/成员复合外键，并为 22 张 tenant 表和 3 张 service/global 表安装 30 条固定 duty、默认拒绝的 RLS policy；已知 household 的消费、失败、治理、入站、确定性回复和 bound delivery 路径也开始在 tenant SQL 前建立 transaction-local scope。`0010` **没有启用/强制 RLS，也没有创建角色或授权**，所以这些 policy 当前不产生隔离效果。外部 role bootstrap、精确 grants、role-separated pools、受限全局 locator/service worker procedure、剩余 repository 迁移、最终 enforce migration、managed KMS、旧密文重加密、fingerprint migration 与真实 non-owner 角色负向测试都仍未完成，因此默认/生产入口继续禁止真实数据。这不是独立 Alpha 数据库的 RLS 状态。

历史 `PA_LOCAL_REAL_TEXT_PILOT` 是独立的 fail-closed 规划 profile，仍只能运行 preflight，不会开启任何数据入口。它建立的 standalone database contract 现由 exact ordered `0001_local_pilot_rls_contract` + `0002_local_pilot_deletion_stop_use` + `0003_local_pilot_purge_restore` + `0004_local_pilot_child_profiles` + `0005_local_pilot_conversations` + `0006_local_pilot_child_profile_lifecycle` + `0007_local_pilot_conversation_row_lock_privilege` + `0008_local_pilot_asq3_reports` + `0009_local_pilot_asq3_guided_workflow` + `0010_local_pilot_structured_document_kinds` 组成：households、members、login proofs、member-private conversations/turns、encrypted child-profile revisions、encrypted ASQ-3/health-exam reports and sources、immutable minimal deletion receipts 与 purge receipts 加 migration ledger，全表 `ENABLE/FORCE RLS`，exact attestation 固定全部 policy/function matrix，以及 migrator/issuer/maintenance/runtime 四套分离 direct 凭据。`0010` 以不可变 `document_type/schema_id` 隔离两种逻辑文档，并扩展 purge/离线证据；Alpha 暂时复用物理表 `local_pilot_asq3_reports`，这是待后续迁移的命名债务，不是对外业务模型。standalone `pilot-migrations/0007` 只补充 conversation 锁定读取所需的最小 ID 列权限和拒绝实际写入的 RLS policy，不是主应用 `migrations/0007`；`0009` 只为 draft→draft 的 ASQ-3 修订增加最小列权限和精确 RLS policy。proof 只保存 keyed JTI fingerprint 与 public claims，并在 household→member authority 锁内保证并发单胜和跨重启防重放。七文件 bundle 包含与 proof/session/PAF2 字节独立的 request-ID key；exact runtime DB bundle 将 canonical DSN 绑定 runtime role 与 host/explicit-port/database，固定 `ssl:false`、session/pool bounds、startup role/catalog attestation 与 one-shot destroy，proof consumption、turns 与 stop-use 只能来自同一 bundle。独立的 `PA_LOCAL_REAL_TEXT_ALPHA` 现在复用该数据库/认证基础，并增加了可执行的 fresh bootstrap、HTTPS launcher 和交互 CLI。历史六个固定 loopback PostgreSQL 17 live 文件通过 18/18，其中原 route→PostgreSQL exact live 文件通过 2/2；删除增强后的七文件 live matrix 另通过 20/20。这里列出的历史 live 数字早于 `0005`，不能作为本阶段真实浏览器 smoke 或新 migration live 验证证据。

本阶段在该未监听 factory 之外新增了一个**只允许固定公开合成语料**的本地 HTTPS candidate。它以参数为零、坐标全部 code-owned 的 `synthetic-https-index` 启动 TLS 1.3 Fastify listener；Host/Origin/Fetch Metadata、`__Host-` session、CSRF、idempotency、两个固定 synthetic principal、唯一 corpus 和固定本地回复均 fail closed。非 allowlist body 会先被 Fastify 有界接收/解析，再在 session、request-ID、reply policy、字段保护和 PostgreSQL 之前拒绝；不得声称进程从未收到这些字节。固定 HTTPS 路由现还包含 `POST /pilot/v1/household/deletion-requests`：由 PostgreSQL 以成员关系权威判定丈夫权限，成功时在同一事务将 household 设为 `deleting`/`stop_use_epoch=1`、撤销夫妻两个 member，并写入不可变、无正文的最小回执。该 authority fence 使未使用 proof、旧 session 和旧 turn 读写都失效；同一 principal-bound request ID 可在 API 重启后持久重放同一回执。

该 candidate 使用独立的 exact three-service/three-network Compose：PostgreSQL 只接入 `data`，`pilot-api` 只接入 `data+app` 且不发布 host port，不挂载任何密钥的专用 `pilot-ingress` 只接入 `app+frontend`，host 上唯一发布为 `127.0.0.1:3443`。最小 Node 24 runtime 镜像和 secret-free ingress relay 镜像分别经过 exact image policy；runtime inventory 为 5 个 direct、74 个 external transitive、5 个 internal workspace 与 1,960 个 regular files，全 `/workspace` 扫描确认 `artifactPaths=0`、`nonruntimeSuffixes=0`、`childProcessArtifactPaths=0`、`childProcessAny=0`，并排除 provider/channel/worker/queue/Redis/OCR/cloud SDK 与 `pg-cloudflare`。目标 Docker 29.7.2 的 secret-mount audit 实测 `/run/secrets` root 为 `0:0/0755`，七个只读 bind 文件为 app `10001:10001/0400`、`nlink=1`；这是一条目标 daemon 契约，不是 portable Docker secret 语义。app 会复制稳定七文件 snapshot 到私有 tmpfs，并在 listen 前清除这些副本，但 source bind mounts 在容器销毁前仍可读，native TLS 与 JavaScript DSN 也不宣称可原位清零或原子轮换。

当前的基线 shell 已通过 config 68/68、`pilot-api` 55 项加 1 个预期 PG-live skip、infra static 26/26、真实 TLS socket、secret-mount audit 和 runtime/ingress 双镜像 policy。2026-08-31 的删除增强前 fresh full synthetic E2E 已执行 bootstrap→TLS 1.3/auth replay→HTTPS→PostgreSQL→RLS/PAF2→network boundary→disclosure scan→exact cleanup。2026-09-01 的增强版 fresh Docker E2E 又实际验证删除是最后一个业务动作、exact API container restart、跨重启 same-ID durable receipt replay、旧 session/proof/turn authority 拒绝、数据库/日志/容器与回执 canary 扫描，并输出 `LOCAL_PILOT_E2E_OK`；两次运行都精确自清理，增强版还确认固定三容器、三网络、synthetic volume、bundle 与专用临时目录均已移除。offline bootstrap marker 已固定 exact ordered `0001` + `0002`，防止旧 volume 被静默接管。Docker Desktop 上发布到 `127.0.0.1` 只证明入口不暴露给 LAN；同机其他 bridge 容器仍可通过 host-gateway 到达 secret-free ingress，但 API 内部地址和 PostgreSQL 仍不可直达。这只是 synthetic stop-use checkpoint，没有 physical purge、backup expiry/restore、家庭 consent、导出流程或保留期批准；它不关闭 `deletion_stop_use` 或任何真实数据 gate。`pilot:preflight` 仍固定 `ready: false`、`runnable: false`、`acceptsFamilyData: false`，14 个 real-data gate 全部 `pending`；该命令只描述历史 `PA_LOCAL_REAL_TEXT_PILOT` profile，既不启用也不禁用独立的 `PA_LOCAL_REAL_TEXT_ALPHA`。边界见[真实数据试点预检手册](docs/runbooks/real-data-pilot-preflight.md)。

本阶段另完成一条**尚未接入任何默认入口**的 synthetic-only 持久生成基础切片。`0011` 增加 household-scoped `generation_runs` / `generation_attempts` / `generation_run_sources`，以加密请求/结果、ID-only outbox、租约 fencing、有界尝试和原子 reply/receipt/finalization 保存生成状态；provider 调用在数据库事务外执行，过期 `calling` 只能进入 `call_uncertain` 并落固定 fallback，不盲目重试。`0011` 与 `0010` 一样只安装 inactive policy，不启用 RLS、不创建 role/grant。

OpenAI Responses 候选 adapter 把可用 snapshot 固定在代码内的 `gpt-5.4-mini-2026-03-17`，使用 strict structured output、`store: false`、无 tools/流式输出、有界请求/响应和可取消超时。调度器和调用 handler 都只接受一条代码审阅过的固定公开合成文本；模型输出先通过严格 `AdvisoryGenerationOutput`，再使用 `healthAnswersEnabled: false` 重跑本地 safety gate 并执行 post-generation validator。`openai-default` / `provider_default` 只是代码内 attestation，**不表示 endpoint、数据驻留区域或保留策略已获批准**；`store: false` 也不等于 Project/Organization 层的零保留控制。

现在另有一个不接数据库、队列、API、默认 worker 或渠道的 test-only cloud-smoke profile。每次 `workflow_dispatch` 只有在受保护 GitHub Environment 中获得人工批准后才形成一笔新的最多 1-call campaign；campaign 固定 `commit/run/GITHUB_RUN_ATTEMPT=1/kill epoch`，证据只保留 fixture/request digest、usage/latency/cost 与本地校验结果。同一 run 的 Actions rerun 必须在 fetch 前拒绝；若需再测，必须重新 dispatch、重新审批一笔可能产生新调用的 campaign。仓库不保存真实 API key，config static readiness 在 development 和 production 都保持 OpenAI model-ready 为 false，且仍没有默认 composition。当前 private repository 尚无可用的 protected main/Environment 审批控制，真实 smoke fail closed；仓库不得公开绕过。这些限制针对 synthetic cloud-smoke 和默认 composition；它们不是独立 `PA_LOCAL_REAL_TEXT_ALPHA` 的启动条件。操作边界见[OpenAI 固定合成语料云端烟测手册](docs/runbooks/openai-synthetic-cloud-smoke.md)。

M0 另提供一个显式启用的本地合成体验台，方便在浏览器中走查已经实现的身份边界、安全分流、普通记录、关键健康审核候选与 Mock 投递。它只绑定 `127.0.0.1`，全部状态在内存中，重置或重启即清空；它不连接真实微信、云服务、PostgreSQL、Redis 或对象存储，也不是管理中心、P1 持久链路或任务 5.8 的验收证据。操作与场景见[本地合成 MVP 体验台手册](docs/runbooks/local-synthetic-mvp-demo.md)。

P1 当前已有以下可独立测试、尚未完成生产接线的基础切片：

- 渠道事件、能力、发送结果和 ID-only queue/outbox 使用 `packages/contracts` 的共享 Zod schema；mock webhook ingress 负责验签、标准化、快速确认和失败前不落库。
- `packages/db` 的 `0003` migration 与 `PgHouseholdGovernanceRepository` 已持久化家庭初始化、邀请、渠道绑定、单次 handoff、短期管理会话、撤权和最小审计；外部身份使用 context-bound 字段保护与 keyed fingerprint。`0003` 只允许空库 bootstrap，不是已有数据的通用升级路径。
- `0004` 与 `PgTextWebhookIngress` 已实现 durable bound/unbound 入站：已绑定身份在同一事务写入私聊消息、入站事件、outbox 和回调 receipt；未绑定身份只写回调 receipt 与加密 onboarding outbound ledger，不创建伪家庭。
- `0002`、`0005`、`0006` 与 outbox repositories 已覆盖事务写入、租约 fencing、发布不确定状态、published-but-unconsumed reconciliation、幂等消费和 durable consumer failure/operator repair 状态。
- `0008`、service maintenance 与 queue repair 已增加无需应用枚举家庭的有界全局 claim/reconciliation、retained failed terminal 语义及 PG intent → Redis exact observation/mutation → PG fenced finalization；repair 审计不保存正文、外部身份或异常原文。
- `0009` 与 `PgChannelWebhookSecurityEventRecorder` 已为非法签名、超出重放窗口和入站冲突提供 service-only 分钟聚合；API 在返回 401/409 前等待独立持久提交，记录失败或 1 秒超时统一返回 503，聚合不接收消息正文或回调身份。
- `0011` 与 `PgGenerationRunRepository` 已实现持久生成 run/attempt/source manifest、加密最小请求/回复、ID-only generation outbox、租约 fencing、安全终态与原子回复/消费 receipt；该 migration 的 3 条 RLS policy 仍然 inactive。
- `0007`、`PgDeterministicReplyWriter`、`PgOutboundDeliveryRepository` 和 `PgOnboardingDeliveryRepository` 已实现可信 adapter route、加密目标、成员/绑定版本快照、`leased → sending` fencing、稳定幂等键、有限重试及 `send_uncertain` 终态；未知发送结果不会盲目重试。
- PostgreSQL transaction 接受 `AbortSignal`；取消中的活动 query 会使连接退出 pool 并释放 transaction lock，COMMIT 仍是线性化点。delivery 默认时序为 10 秒 transport、5 秒 finalization reserve、30 秒 handler、45 秒 Bull lock、60 秒 PG lease，开始 transport 前必须证明两个 deadline 都有足够余量。
- `packages/queue` 已实现按任务类别隔离的 BullMQ 队列、严格 ID-only job、稳定 outbox job ID、有限重试、安全失败摘要和有界关闭；PostgreSQL 仍是消费 receipt 和失败状态的权威来源。
- `@parenting-assistant/worker` 新增 deterministic safety/fallback processor、独立授权 delivery handler 和 service-only 固定模板 onboarding dispatcher；旧的直接投递实现只能从显式 legacy subpath 使用，默认生产入口仍因缺少真实 composition 而拒绝启动。
- `@parenting-assistant/worker` 还提供未组合的 fixed-fixture generation scheduler/handler：事务内只创建 run/outbox，事务外调用 provider，生成后重跑本地 safety 与 post-validator，再于事务内原子落回复和 receipt。
- `@parenting-assistant/worker` 的独立 OpenAI cloud-smoke runner 只用于受保护 GitHub Environment 的单请求 campaign；它不复用 `0011` 数据库状态、不接受自由输入，并只输出正文-free digest/usage/safety evidence。首次 live green 仍待取得。
- API 已对 production webhook 和 household governance 路由实施静态配置、durability 与有界 runtime dependency gate；治理路由要求显式 PostgreSQL durability，并在数据库或字段保护探测失败时于业务服务之前返回固定 503。API webhook/readiness 不把 Redis 作为请求路径依赖；异步发布与消费由 worker 负责。
- `SpeechProvider`、`OcrProvider` 及阿里云 NLS/OCR 候选适配器已经实现 fail-closed、超时、严格输出解析和净化错误测试；本地 Alpha 已组合默认的 macOS Vision 图片/PDF OCR，并保留显式选择、逐次同意的阿里云图片 OCR。测试没有真实云凭证、live 云调用或云端家庭数据审批，默认/生产 API 与 worker 仍未组合媒体能力。
- `OpenAIResponsesGenerationProvider` 候选 adapter 仅对代码固定 snapshot 和 synthetic classification 开放；测试使用 injected fetch 验证 strict schema、超时/取消、大小限制和净化错误，不是真实 OpenAI 或数据驻留验证。
- 本地 compose 声明 PostgreSQL/pgvector、Redis 和私有 S3-compatible object storage，`packages/testkit` 提供语音关键数字、合成报告、知识冲突和多成员私聊语料；这些仅是合成本地开发资产，不是基础设施联通或恢复演练证据。

[PR #4 CI run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811) 已在 commit `48242e8` 上使用 PostgreSQL/pgvector 与 Redis services 通过完整 `npm run check`：53 个测试文件、541 个测试、0 skip。P1.2 runtime recovery 8 项、持久文字闭环 1 项、outbox repair 1 项、PG cancellation 1 项及 queue live 1 项均实际运行。这证明当时的合成故障切片的 service-CI 行为，不证明 production，也不包含后来新增的 P1.3/P1.4 完整 HTTP、整服务 restart、安全事件和 ACK p95 live 场景。2026-08-24 的本机 Docker 完整门禁已进一步执行 81 个测试文件、854 个测试、0 skip，但尚无对应 GitHub CI run。官方微信验证、真实阿里云调用、active RLS/grants/生产数据库角色、完整托管密钥生命周期、production composition、network partition/备份恢复演练或儿科专家签署仍不存在；上述任一缺口都不能由本机或旧 CI 结果推断完成。

当前已覆盖的基础能力包括：

- 严格 Zod v4 边界：opaque UUIDv7、UTC、可见范围、确认状态、错误、分页、共享渠道事件/queue schema、Assist API 和版本化 `AgentDecision`。
- 安全优先编排：危险信号在身份和模型调用前处理，禁止诊断、处方调整和个性化儿童药量计算，依赖失败时保守回退。
- 家庭治理策略：`system_admin`、`family_steward`、`co_guardian`、`caregiver`，未知或已撤销成员默认拒绝，管理员不能越权查看他人私聊。
- 分级确认：普通日常记录可自动生效，关键健康事实、知识冲突、核心原则和重要计划需要家庭主理人审核，紧急安全响应不等待审核。
- 本地可靠性骨架：回调验签与双向重放窗口、持久入站/治理 repositories、transactional outbox/reconciliation、BullMQ ID-only adapter、事务 conversation processor、独立授权 sender 与 service-only onboarding dispatcher。

完整的 Requirement/Scenario 状态见 [`docs/implementation-traceability.md`](docs/implementation-traceability.md)，M0 安全复核及残余风险见 [`docs/security-review-m0.md`](docs/security-review-m0.md)。

## TypeScript monorepo

新的产品实现位于 `apps/` 和 `packages/`：

```text
apps/
  api/              Fastify mock webhook、liveness/readiness、显式 P1.3/P1.4 合成持久入口
  demo/             仅 loopback 的 M0 合成内存产品体验台；不是管理中心
  local-ops/        本地持久 migration/status/seed 与固定合成 smoke CLI
  mock-channel/     loopback 摘要型 Mock 发送 ledger；不保存或返回正文
  worker/           默认安全事务 consumer、显式 P1.3 合成持久入口、fail-closed production readiness
  web/              管理中心占位目录；尚无可运行 Web package

packages/
  contracts/        共享 Zod 合同与 API/Agent/channel 边界
  domain/           家庭授权、邀请/身份/会话治理、私聊边界、审核策略与 CAS 状态机
  safety/           本地安全规则、模板、分类回退、后置校验与审计
  channels/         共享 schema 运行时入口、Mock WeChat、入站 store、出站 ledger
  agent/            受控编排与离线可信文字运行时
  local-alpha-core/ 显式 Alpha 的任意文字 safety/provider/加密持久编排
  providers/        生成/ASR/OCR/文档解析、RawDocument/Docling 端口、mock、云候选与 fail-closed 策略
  config/           类型化配置、功能开关与静态 readiness
  db/               PostgreSQL 治理/入站、字段保护、outbox/recovery/repair、持久回复/发送、generation 状态与 webhook 安全聚合
  queue/            BullMQ ID-only 对话/发送/generation 队列、retained 状态、审计 repair 和 PostgreSQL 事务消费组合
  observability/    隐私安全日志 allowlist
  testkit/          合成测试标识、语音/报告/冲突/私聊语料与 fixture
```

生产目标是 PostgreSQL 持久状态、Redis 协调和私有对象存储；当前 compose 仅供合成数据本地开发。架构决定详见 [`docs/adr/0001-typescript-monorepo-and-prototype-status.md`](docs/adr/0001-typescript-monorepo-and-prototype-status.md)。

## 本地环境

仓库固定使用 Node.js `24.18.0` 和 npm 11：

```bash
nvm use
node --version
npm --version
npm ci
```

期望版本范围也记录在 `.node-version`、`.nvmrc` 和 `package.json#engines`。不要使用 Python 环境安装新的产品依赖。

无需 Docker 或外部凭证即可启动本地 M0 产品功能走查：

```bash
npm run demo
```

随后打开 `http://127.0.0.1:3210`。页面和进程只允许合成内容，**请勿输入任何真实家庭、儿童、身份或医疗资料**。按 `Ctrl+C` 停止；页面重置或进程重启都会清空全部体验状态。该入口强制使用 development、Mock provider/渠道与关闭的普通健康回答，不能用于局域网共享或生产部署。

开发 API/worker 入口仍可分别启动，但默认生产 composition 不完整时会保持 fail-closed：

```bash
npm run dev:api
npm run dev:worker
```

可选的本地 PostgreSQL/pgvector、Redis 和 S3-compatible object storage：

```bash
docker compose -f infra/compose/docker-compose.yml up -d
```

该 compose 使用公开的本地开发凭证，只绑定 loopback；不得加载真实家庭数据。本机已验证容器 healthy、固定 smoke 和 API/worker restart，但这只是合成开发证据，不代表 Compose CI 已首绿，也不代表云部署、备份恢复、真实渠道或 production 安全配置完成。

若要启动可跨重启保留消息与队列状态的合成 API/worker/Mock channel 栈：

```bash
npm run local:up
npm run local:status
npm run local:smoke
```

重启应用进程使用 `npm run local:restart`；停止并保留卷使用 `npm run local:down`。这个入口没有
持久 Web UI，也不接受自由 smoke 文本；不要把它与上面的内存体验台或 production 部署混为一谈。
完整操作、安全边界和故障处置见[本地持久合成开发栈手册](docs/runbooks/local-durable-development.md)。

需要进行本机受监督的真实文字测试时，先执行独立的 `alpha:bootstrap`。首次或故障诊断可用
`alpha:doctor` → `alpha:web` 前台启动；日常使用推荐 `alpha:web:up`，并通过
`alpha:web:status/restart/stop/logs` 管理后台进程。未设置
`PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT` 时会采用约定私有路径
`~/.parenting-assistant-alpha-private/alpha-secrets`；显式设置仍可覆盖且必须通过同一精确校验。
`alpha:ask` 只作为备用 CLI。它使用独立的
`parenting_alpha_v1` 空数据库，不会读写开发用
`parenting` 数据库。`alpha:web` 不再要求启动前设置模型 API Key；打开固定 loopback 页面后可直接
选择丈夫/admin 或妻子身份，丈夫账号可保存、测试并选择 OpenAI、MiniMax、Qwen、GLM 或 Kimi，妻子
账号可查看非秘密状态。夫妻都可手工保存或放弃宝宝基本档案草稿，妻子确认后才会用于后续回答，也可
停用当前确认版本；页面提供最近 10 个版本和“准备资料测试”入口。该入口会准备全新对话，避免把旧
对话正文误认为当前结构化资料；“基础资料”页签不支持 PDF、图片或 OCR。独立的“ASQ-3 评测”页签
是当前唯一可持久化文件类型：每份报告可保存一份 PDF、JPG 或 PNG 原件和人工核对的结构化结果，支持预览、
草稿原位修订、默认本地 OCR 加所选模型的语义分类/字段匹配、同阶段复测、妻子确认/停用、原件下载和
已确认报告成长矩阵；
本地 Alpha 每个家庭最多保留 256 份报告（包括已放弃或停用的历史）。OCR 不自动保存、判断报告区间
或确认；语义模型也只返回建议，代码只允许路由到既有 ASQ-3 草稿表单。选择基础本地 OCR 或
`docling_local` 时原件仍留在本机；Docling 会先保留版面/表格证据，失败时回退基础本地 OCR。
但点击智能识别并逐次同意后，有界 OCR 文字会发送给当前所选云模型；云 OCR 必须另行选择/批准且只接受
图片。也可复用已批准的 Qwen 配置、独立选择 `qwen_ocr`，在每次原件外发确认后让 Qwen3.5-OCR
直接解析一张不超过产品保守 7 MiB 上限的 JPG/PNG，或一份不超过现有 8 MiB 报告上限的 PDF；失败请求只回退本机 OCR/手工录入，不会
调用第二家云供应商或自动调用聊天模型。ASQ-3 的持久解析方式选择器位于表单内、紧邻 OCR 辅助卡片之前：
丈夫/admin 可在基础本地 OCR、本地 Docling 和 Qwen 之间切换，妻子只读查看；三个选项始终可见，
不可用的解析方式会显示原因。切换解析器
或保存 Qwen 配置本身不会开始 OCR、上传原件或自动选中 Qwen。Qwen KIE 会按稳定语义字段逐项
规范化和校验，缺失/额外/坏字段不会拖垮其他候选；失败回退时仅显示认证、限流、超时、结构无效等
白名单原因，所有候选仍需对照原件核对且不会自动保存。当前 Web UI 会恢复当前成员最近
20 个持久对话。另一个“健康体检”页签允许用本机 Docling 或本机 OCR 对受限 PDF/JPG/PNG 做
`child-health-exam/v1` 识别；可逐次同意当前模型对有界文字做近义匹配，但原件不发给聊天模型。
它只预填当前页面空字段；人工核对后可加密保存草稿、修订或放弃，由妻子确认/停用，并显示历史和
已确认测量表。阶段 B1 后，体检只在健康回答开启且本轮为健康意图时读取，普通咨询不读取体检；
`alpha:web` 的本地实验开关现默认开启，也可在启动环境显式设为 `false`。精确体检版本会写入加密
turn envelope 并在回答旁显示。任何模型输出都只是本地实验结果，不作为诊断或健康结论。
新对话可固定零或一份已确认
ASQ-3 报告，首轮固定
provider/model，后续不会因后台选择变化而改用另一家，只会发送最多 4 个同对话、同绑定的既有
provider turn。每条回答显示本轮是否向 provider 提供了宝宝资料及其版本。页面还支持固定赞踩反馈与
撤回，以及只删除当前成员的一整个对话。快速登录只是本机
产品测试便利入口，任何能访问本机服务的人或进程都可能选择丈夫/admin；它不是生产认证。发送真实
文字前仍必须完成参与者同意和所选 provider 对当前问题、已确认宝宝资料、明确绑定的 ASQ-3 最小投影及该有界历史上下文的处理许可
确认。
具体环境值、命令、快速登录边界与一次性 proof 高级入口见
[本地真实文字 Alpha 手册](docs/runbooks/local-real-text-alpha.md)。

测试本地 Docling 前先启动 Docker Desktop，再运行 `npm run alpha:docling:up`。它只操作仓库固定的
`parenting-assistant-local-docling-v1` Compose，等待 `/ready` 后还必须通过内存生成的非个人 PNG
转换，才会输出无正文的结构数量并报告启动成功。2026-09-11 的实际 pinned run 已得到
`providerVersion=1.10.0`、2590-byte PNG、1 页/3 elements/3 text elements/48 chars/0 tables。保持
sidecar 运行后再启动 `alpha:web`，由丈夫/admin
在 ASQ-3 表单选择“本地 Docling（PDF/图片，实验）”并点击“应用解析方式”。`doctor` 只探活，`canary`
可重复合成转换，`down` 停止 sidecar。上述 canary 只证明该固定版本和最小合成输入的 live 互操作；
真实 ASQ 报告尚未走查，即使后续成功，也不代表体检报告支持、生产 OCR 批准或代表性准确率。

P1.3/P1.4 持久合成验收不是浏览器体验入口。它要求先构建，再由 live test 自动创建隔离 schema/queue namespace、运行 API-only ACK 场景或启动 API/worker/sink、执行 `SIGKILL`/重启、检查安全聚合、p95、`send_uncertain` 和清理；不要手工把 persistent synthetic 入口接到现有数据。完整命令与证据口径见[验收手册](docs/runbooks/persistent-synthetic-http-restart.md)。

真实 OpenAI 固定合成语料 smoke 只能在 private repository 的完整 branch/Environment 保护留证后，从受保护的手工 GitHub Actions workflow 发起；本地直接执行
`npm run smoke:openai`、普通 PR/push CI 或 Actions rerun 都不形成有效授权或验收证据。每次新的
Environment 人工审批都可能产生一笔新的调用，且必须保持 `GITHUB_RUN_ATTEMPT=1`。详见
[云端烟测手册](docs/runbooks/openai-synthetic-cloud-smoke.md)。

## 验证命令

提交前运行完整检查：

```bash
npm run check
```

它依次执行仓库敏感文件与跨层边界检查、TypeScript project-reference 检查、ESLint、构建与 Vitest，以及 OpenSpec strict validation。也可以单独运行：

```bash
npm run check:repository
npm run check:docling
npm run typecheck
npm run lint
npm test
npm run format:check
npm run openspec:validate
npm run golden:report --workspace @parenting-assistant/safety
```

测试通过只证明合成/mock 边界内的行为，不替代官方渠道 smoke test、真实数据库恢复演练或儿科专家验收。

常规测试使用合成数据、mock/injected transport、fake Redis client 或 SQL mock。只有显式提供 `PA_DB_MIGRATION_TEST_URL` 和 `PA_REDIS_TEST_URL` 才会运行对应 live PostgreSQL/Redis 套件；没有这些变量的普通通过结果不得写成真实基础设施证据。P1.3/P1.4 验收还会从 `dist` 启动子进程；`npm run test:persistent-synthetic` 会先构建再运行。2026-08-24 本机 Docker 完整门禁已做到 854/854、0 skip；这仍不是可引用的 GitHub CI 证据，也不关闭任务 5.2 或 5.8。

`npm run release:check` 是单独的真实家庭发布门槛；当前会因为儿科黄金集仍为 `pending` 而有意失败，不能用日常 CI 通过替代。

## 默认关闭的高风险能力

以下能力在默认/生产 composition 中保持关闭；受监督的本地 Alpha 只例外开放手册所述的
任意非医疗文字生成，以及 ASQ-3 专用 OCR/语义/独立文档解析辅助预填与健康体检临时预览。本地
Docling 只在 exact loopback Alpha 的 ASQ-3 和健康体检预览路由中显式可选，不进入默认/生产或通用
资料流程：

- 真实微信外发
- 任意输入或真实家庭数据的大模型生成
- 确定性安全分流和边界提示之外的普通健康回答
- 主动消息与提醒
- 语音和 ASR
- 通用 OCR/资料入库（本地 Alpha 仅开放 ASQ-3 与 `child-health-exam/v1` 的显式识别和人工核对后保存；默认 OCR 在本机；语义匹配可逐次同意发送
  有界 OCR 文字；独立选择的 Qwen3.5-OCR 只在逐次同意后接收一张受限 JPG/PNG 或 PDF 原件；
  Docling 可在本机把受限 PDF/JPG/PNG 转为 RawDocument 并辅助两种已注册 schema 的预填，但不表示
  通用资料或体检报告入库已开放）
- 权威网络检索

不得通过修改环境默认值、伪造 verification 状态或使用非官方个人微信自动化来绕过门槛。具体规则见 [`docs/release-gates.md`](docs/release-gates.md)。

## 默认/生产真实家庭数据的外部阻塞

在以下事项全部有责任人、日期和可复核证据前，默认/生产入口只能使用合成数据。
独立本地 Alpha 不关闭这些生产门槛，只能在它自身手册的参与者同意和 provider 复核边界内运行。

1. **真实微信**：确认官方账号/应用类型、权限、签名/加密、回复窗口、媒体限制和回执，并完成官方合成 smoke test。
2. **外部供应商**：OpenAI Responses 与阿里云 NLS/OCR/Qwen 文档解析候选代码使用 injected transport 测试，但仍须为生成、Embedding、ASR、OCR、文档解析和网络检索批准真实部署区域、数据保留、超时与失败行为；当前 OpenAI 的 `openai-default/provider_default` 仅是 synthetic-only 代码 attestation。隔离的 OpenAI live-key profile 当前被缺失的 private-repository GitHub 保护控制阻断；必须保持 private，通过 Enterprise Cloud 完整保护或另行评审的外部批准机制后才可运行。它不是默认 composition 或真实数据审批，不得直接给现有产品路径填入真实密钥或家庭数据。
3. **家庭保留策略**：家庭确认各类数据的保留时间、删除期限、备份轮转和导出范围。
4. **儿科安全审核**：指定合格审核人，建立黄金用例和发布阈值，所有紧急与禁止药量场景通过。
5. **生产数据与异步链路**：在 `0010` inactive policy matrix 之上完成 RLS `ENABLE/FORCE`、grants、外部角色 bootstrap 与 role-separated pools，把剩余 repositories 迁移到 scoped transaction，并为全局 locator/service-wide worker 建立最小投影 capability；接入 managed KMS 并完成重加密/fingerprint migration，建立默认 production composition，并通过真实 non-owner 跨家庭、PostgreSQL/Redis 重启、网络分区、发送结果不确定与 operator repair 演练。

当前状态分别记录在：

- [`docs/adr/wechat-adapter-selection.md`](docs/adr/wechat-adapter-selection.md)
- [`docs/provider-matrix.md`](docs/provider-matrix.md)
- [`docs/data-retention-policy.md`](docs/data-retention-policy.md)
- [`docs/release-gates.md`](docs/release-gates.md)

## 旧 Python 原型

根目录的 `app/`、`main.py`、`tests/`、`requirements.txt` 和 JSON `data/` 属于收到项目时的历史 FastAPI 原型，仅作历史归档；它不作为新实现的架构、合同、业务行为或测试预期来源。它缺少生产所需的认证、家庭范围、安全控制面、可靠持久化和异步消息 ledger：

- 不得部署或对外暴露；
- 不得写入真实家庭数据；
- 新功能不得继续在该原型上扩展；
- 是否移动或删除只作为独立归档决策处理，不影响新架构的实现进度。

所有新的产品开发都应进入 TypeScript monorepo。
