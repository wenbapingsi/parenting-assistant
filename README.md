# Parenting Assistant

一个面向单家庭、默认私密且安全优先的育儿助手。默认开发入口仍只允许合成数据；
另有一条显式启用的、受监督的本地真实文字 Alpha，只能在两位成年参与者同意并且
操作者自行确认 provider 对该数据的处理许可后用于本机测试。它始终
`productionReady=false`。

当前整版预发布的范围、`0018` 升级方式、验证证据与尚未关闭的人工验收见
[`v0.2.0-alpha.2 预发布说明`](docs/releases/v0.2.0-alpha.2.md)。

最新的 product-first 切片已在 `packages/local-alpha-core` 接通“允许的普通文字（包括仅限受监督本地
Alpha、受安全策略约束的普通发育/健康问题）→ 本地安全检查 →
获批 `family_sensitive` provider → 严格只读结构化输出 → PAF2 加密私有 turn”的组合级链路。
现已提供 fresh-only 数据库初始化、`127.0.0.1:3444` 同源 HTTPS Web UI、本地身份快速登录、
成员私有持久对话恢复，以及 MiniMax、Qwen、GLM、Kimi 的本地配置、合成连接测试与显式选择；OpenAI
可保存、显示和选择，但选择不代表可调用。Web UI 会列出当前成员最近 20 个对话，并在刷新后恢复最新对话；每个新对话在首轮固定当时的
provider/model，后续最多只把同一对话、同一绑定的 4 个既有 provider turn 作为上下文。两份单次
proof 仍保留用于高级严格登录测试；快速模式不证明 proof 持有，只适用于受监督的可信单用户机器。
OpenAI 可保存并显示配置，但 Alpha.2 的本地合成连接测试和家庭资料调用均保持 fail closed；独立的
protected cloud smoke 不是该测试按钮，当前也未开放。管理端尚不能记录获批 concrete region、凭据版本及
`openai-responses` transport identity 安全映射，页面“已配置”不得解释为“可调用”。
主监护人可填写或修改宝宝昵称、出生日期。首次建档只把这两项写入加密的 identity-only
v3 revision。主监护人和辅助监护人均可复核当前草稿并确认，也可停用已确认版本。
确认后，后续新问题只使用昵称与按出生日期计算的 UTC 月龄，出生日期本身和未确认草稿不会发送给模型。
Web 把稳定的昵称/出生日期放在独立“基础资料”模块，把观察日期/兴趣/作息放在独立
`#/child/journal`“成长日志”模块；两者默认查询并通过显式动作进入编辑或新增。成长日志只能在基础资料
确认后独立创建，不再创建或改写 profile revision。页面仍从最近 10 个旧版资料版本中选择当前确认或带
明确历史确认来源的观察，形成旧版只读阶段记录兼容区；迁移前无法区分草稿的 `legacy_superseded`
版本不会作为事实展示。兼容区只折叠连续相同内容，不删除历史；历史月龄统一按当前确认生日重算。
E1.1B1 另为新记录增加独立加密成长日志：每条记录拥有自己的 UUID、乐观版本、观察日期和
`active | archived` 生命周期，活动成员均可新增或编辑，主监护人可归档和恢复，两位监护人可显式永久删除；日志 CRUD 不再创建宝宝
基础资料 revision。原生日志支持状态/日期筛选和稳定分页，旧 profile 观察不被 SQL 解密迁移，只在单独
只读兼容区展示；缺少明确确认来源的旧 revision 不会被冒充为已确认事实。E1.3 又把原生日志接入明确的
只读会话问题：“上次”最多选择一条，“最近/变化”最多五条活动记录，并按兴趣、作息或综合范围过滤。
只有命中该门禁时，观察日期、兴趣与作息的最小投影才会进入当前生成适配器；旧 profile 的阶段兴趣/
作息不会同时发送。每轮精确 journal ID/version/date、回答时兴趣条数、是否有作息以及实际披露状态都保存在
加密 turn envelope 中，WebUI 可显示中文来源并打开精确当前记录。无匹配或读取故障由本机回答且不调用
模型/知识库；更新、归档或删除后的无主题追问不会偷偷换用新版本或相似记录。
路由自动加载不会覆盖 conflict、dirty 或内存暂存资料，刷新/关闭与主动退出会先提示，会话自然过期仍清理；
更早版本仍加密保留到家庭整体清除。旧四字段加密资料会按原确认/更新时间兼容读取。每条工作区回答还会
明确显示本次生成适配器输入是否记录了结构化宝宝资料版本，资料更新不会改写旧回答的来源。回复的
原始来源与幂等重放状态分别展示，普通
对话支持固定赞踩原因、撤回反馈和单对话活动数据库行删除；旧 turn 只会成为来源未知、可查看/删除但
不可继续的 legacy singleton。宝宝资料区还提供独立的 ASQ-3 评测页签：每次评测可附带一份不超过
8 MiB 的 PDF、JPG 或 PNG 原件，支持本地预览、草稿修订，以及用户明确点击后由显式启用的开发机 macOS Vision 给出
OCR 文字，再由当前已选择并批准的生成模型判断 `ASQ-3 / 未知`、匹配非标准评估项名称并给出临时字段
建议。为保留表格行列关系，还可独立选择本机 Docling，把 PDF/JPG/PNG 规范化为含版面与表格的
`RawDocument v1` 后进入同一套规则/语义预填；原件留在本机。解析失败时，已启用 Vision 的开发机可回退一次，其余环境可继续手填。也可复用
已配置批准的 Qwen 条目，在独立选择文档解析器并逐次
同意原件外发后交给固定的 Qwen3.5-OCR；其选择不跟随聊天模型，失败时仅在已启用 Vision 的开发机上回退本机几何感知 OCR，不会改投另一家
云服务或自动调用聊天模型。代码注册表只会把已验证的 `asq3_report` 路由到既有 ASQ-3 草稿表单；模型不能写数据库，录入人仍
须对照原件核对阶段、日期、五领域分数和报告区间，识别不会自动保存、评分或确认。
任一监护人确认后，报告进入按评测日期排列的阶段 × 五领域成长矩阵。同一阶段复测保留为独立报告。新对话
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
逐次同意后接收有界识别文字，帮助匹配未登记的近义名称。识别只预填空字段。家庭成员
对照原件并勾选核对后，可保存原件和草稿并继续修订。两位监护人均可确认或停用，主监护人可丢弃已保存的共享草稿。
页面保留历史并按体检日期展示已确认测量值；主监护人也可对误传、重复或错误宝宝、且尚未进入已确认修正链的
单份草稿/已确认/历史体检执行带当前版本和二次确认的“永久删除”，使结构化字段与加密原件一起退出活动
数据库、测量表、原件访问和未来最近体检选择。已进入确认修正链的任一版本禁止单行永久删除，当前阶段
也不会通过删除新版本自动恢复旧事实。该结果不等于 WAL、快照、备份或既有下载已经擦除。阶段 B1 已把发育、生长测量和出牙解释纳入健康门控；
阶段 B2 后续切片为 `alpha:web` 增加本地专用实验开关，默认开启普通发育/健康回答，可通过
`PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED=false` 在启动时关闭。只有健康意图才读取最近一份
当前有效的已确认记录，并只发送体检日期、月龄、身高、体重及可选头围/出牙数；普通咨询不读取体检。使用的
体检 ID/版本和是否进入生成路径保存在加密 turn envelope 中，WebUI 显示版本徽标；原件、文件名、报告
结论、复查日期、草稿和停用记录仍不会进入对话上下文。急症、诊断、处方和剂量边界继续由本地 safety
拦截。“上次体检”“最近一次健康检查”等历史问法也属于健康意图，会读取最新当前有效的已确认体检；模型只会
看到上述结构化测量，不能查看或复述原报告结论。这不是医疗服务或生产批准。

E1.1A 已完成独立单份体检报告的活动库永久删除；E1.1B1 已让新成长日志与稳定身份 revision 独立持久化
和维护，E1.3 已为明确日志问题增加有界会话读取和逐 turn 来源。E1.4 首个切片又把首次基础资料迁到
identity-only v3 envelope，并让 ASQ-3、体检和知识资料默认先显示已保存列表、再由显式动作进入导入。
E1.5 为 ASQ-3 与体检增加不可变修正版：家庭成员可从当前已确认报告提交至少一个字段或原件变化来创建
correction draft。监护人可沿用原件，照护者须提供新原件。服务端按新报告坐标加密；完全未变的创建/更新直接
拒绝，不保存空修正版。草稿仍可沿用既有 PATCH 修改字段或替换原件。监护人确认前必须核对服务端生成的
类型化前后差异；确认事务只把 parent 切为非 current（其 confirmed status、version、内容和时间戳不变），
再把 child 转为唯一 current confirmed。历史版本和旧 turn 的精确来源不改写；趋势、最近体检与新会话
只使用 current，也不会把旧绑定自动跳到 successor。已确认修正链禁止单行永久删除。旧 profile 观察仍是
只读兼容资料。

E1.7A / UI-B2 又把 E1.4 只存在于浏览器内存的待处理摘要升级为服务端权威的持久审核收件箱。首批只覆盖
基础资料、ASQ-3、健康体检和知识资料，任务行只保存 opaque 来源引用、精确版本、受控动作/角色、
`open | closed` 与逐成员已读所需的最小状态，不复制昵称、标题、报告字段、OCR/RawDocument、原件、
文件名、provider 输出或 AnythingLLM 坐标。`#/overview` 通过
`GET /pilot/v1/review-inbox?limit=50` 恢复 open 项；单项 `read` 只改变当前账号的展示状态，不确认、
发布、清理、修复或关闭业务对象。真正处理仍进入原业务模块，由来源域重新校验权限、版本和人工核对。
超过 50 项时工作台按不透明 `nextCursor` 显示“加载更多”，后续页失败会保留已经加载的事项，页面也不会
把“已加载数量”冒充总数。
任一已加载页报告来源不完整后，后续页成功也保留这份不确定性，直到从第一页显式刷新，避免遗漏旧游标
之前出现的新任务。收件箱“去处理/查看”强制目标模块重新读取来源真值；基础资料有未保存输入时仍须
先确认是否覆盖。
每次 GET 在来源读取前先领取数据库内家庭 generation lease，只有当前 generation 可提交对账；被后续
请求取代的旧请求不能覆盖较新投影，响应必须把全部来源标记不完整，不能宣称权威零项。
任一来源读取失败会显示“当前列表不是完整最新状态，缺失来源不按 0 计算”；该来源上次仍 open 的最小
引用可以保留而不会被误关，点击后仍以来源域当前读取为准。查看、刷新和已读均不调用模型、OCR、
Docling 或知识引擎，也不提供批量确认。

MiniMax M3 当前聊天接口没有协议级 JSON Schema 保证。对话适配器仍先执行完整严格校验；仅当
MiniMax 返回可由提示修复的 JSON/Schema 格式错误时，才在同一供应商、同一输入和同一总超时内自动
补发一次格式修复请求。第二次仍不合格就保存固定本地回退，不接收宽松字段，也不会改投其他供应商。

阶段 B2 新增宝宝资料区顶部的“导入资料”统一入口。用户选择一次 PDF/JPG/PNG 后，可复用当前
`local_pipeline`、`docling_local` 或 `qwen_ocr` 解析方式；后端只提取一次原件，再用同一份瞬态证据
同时运行 ASQ-3 与体检 Business Schema adapter，自动选择目标表单并显示逐字段原文/页码证据。自动
分类为 `unknown` 时不写入，可手工指定目标 schema 重试。点击“打开目标表单并预填”只填空字段并
保留原件预览，不勾选人工核对、不自动保存。用户还可逐字段标记接受、修改或拒绝，下载不含原件的
版本化 JSON 反馈样本，用于后续优化 schema alias；反馈不自动上传或持久化。基础资料文件、更多资料
schema、Word、批量上传和通用文档处理收件箱仍未接入；E1.7A 的持久审核收件箱只索引四个既有来源域
已经形成的业务待办，不接收文件或运行后台解析。可执行步骤见
[本地真实文字 Alpha 手册](docs/runbooks/local-real-text-alpha.md)；持久对话边界见
[`add-local-alpha-conversation-workspace`](openspec/changes/add-local-alpha-conversation-workspace/)，完整范围与
仍未实现的自动保留、同意撤回、家庭级 purge 和 readiness 任务见
[`build-local-real-text-alpha`](openspec/changes/build-local-real-text-alpha/)，宝宝档案切片见
[`add-local-child-profile-alpha`](openspec/changes/add-local-child-profile-alpha/)，资料生命周期与逐轮版本
来源见 [`add-local-alpha-child-profile-lifecycle`](openspec/changes/add-local-alpha-child-profile-lifecycle/)。
兴趣/作息的年龄时间线与模型时态边界见
[`add-local-alpha-profile-timeline`](openspec/changes/add-local-alpha-profile-timeline/)，原生日志的独立维护与
会话来源边界分别见
[`persist-local-alpha-independent-growth-journal`](openspec/changes/persist-local-alpha-independent-growth-journal/) 和
[`enable-local-alpha-growth-journal-conversation-context`](openspec/changes/enable-local-alpha-growth-journal-conversation-context/)；
identity-only 首次建档、资料模块列表优先和工作台即时汇总见
[`complete-local-alpha-trusted-record-maintenance`](openspec/changes/complete-local-alpha-trusted-record-maintenance/)；
四来源最小持久审核收件箱、单项已读与部分失败边界见
[`persist-local-alpha-review-inbox`](openspec/changes/persist-local-alpha-review-inbox/)；
ASQ-3/体检不可变修正版、差异复核、current-only 选择与历史来源边界见
[`add-local-alpha-structured-report-correction-lineage`](openspec/changes/add-local-alpha-structured-report-correction-lineage/)；
受管知识资料的删除、撤回、外部清理、同步检查与重建边界见
[`maintain-local-alpha-knowledge-source-lifecycle`](openspec/changes/maintain-local-alpha-knowledge-source-lifecycle/)。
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
不会自动保存；Docling 不可用、超时或输出无效时仅在已启用 Vision 的开发机上回退一次基础本地 OCR，不会把原件改发 Qwen 或
另一家云服务。sidecar 使用固定 Docling Serve CPU `v1.32.0` 镜像 digest、loopback 发布、专用 bridge、
只读/tmpfs 和无产品凭证的独立 Compose；`alpha:docling:up` 会在启动后强制运行内存合成 PNG canary。
2026-09-11 已在真实 pinned sidecar 上通过该非个人 canary：provider version `1.10.0`，2590-byte PNG
得到 1 页、3 个 element/文字 element、48 个字符和 0 个表格；未记录识别正文。该证据只证明最小 live
互操作，不代表真实报告提取质量。Docling 只是 supervised local Alpha 的显式 OCR 例外，默认和生产
composition 继续禁止。独立 `child-health-exam/v1` 已从临时预览扩展到人工核对后的加密草稿、监护人
确认/停用、历史、测量比较和最近已确认记录的最小回答投影；OCR/模型本身仍无写权限。阶段 B2 在两套
既有生命周期之前增加了一次解析、自动分类、证据核对和反馈导出的统一入口，但仍不是可任意注册类型、
自动入库或批量处理的通用资料管线。基础与产品接线边界见
[`add-local-alpha-docling-raw-document`](openspec/changes/add-local-alpha-docling-raw-document/) 和
[`enable-local-alpha-docling-document-flow`](openspec/changes/enable-local-alpha-docling-document-flow/)，
[`add-local-alpha-health-exam-schema-preview`](openspec/changes/add-local-alpha-health-exam-schema-preview/)，
[`add-local-alpha-health-exam-lifecycle`](openspec/changes/add-local-alpha-health-exam-lifecycle/)，
[`complete-local-alpha-health-exam-deletion`](openspec/changes/complete-local-alpha-health-exam-deletion/)，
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

本次架构收敛以本地 Alpha 为唯一产品后端，微信旧栈的范围和找回方式见 [ADR-0003](docs/adr/0003-single-stack-ios-and-admin.md)。
历史 `PA_LOCAL_REAL_TEXT_PILOT` 是独立的 fail-closed 规划 profile，仍只能运行 preflight，不会开启任何数据入口。它建立的 standalone database contract 现由 exact ordered `0001_local_pilot_rls_contract` + `0002_local_pilot_deletion_stop_use` + `0003_local_pilot_purge_restore` + `0004_local_pilot_child_profiles` + `0005_local_pilot_conversations` + `0006_local_pilot_child_profile_lifecycle` + `0007_local_pilot_conversation_row_lock_privilege` + `0008_local_pilot_asq3_reports` + `0009_local_pilot_asq3_guided_workflow` + `0010_local_pilot_structured_document_kinds` + `0011_local_pilot_asq3_report_deletion` + `0012_local_pilot_child_toys_and_books` + `0013_local_pilot_child_resource_owner_privileges` + `0014_local_pilot_health_exam_deletion` + `0015_local_pilot_presentation_failure_code` + `0016_local_pilot_child_growth_journals` + `0017_local_pilot_structured_document_lineage` + `0018_local_pilot_review_work_items` 组成：households、members、login proofs、member-private conversations/turns、encrypted child-profile revisions、encrypted ASQ-3/health-exam reports and sources、七张独立的 encrypted toy/book 领域关系、immutable minimal deletion receipts 与 purge receipts 加 migration ledger，全表 `ENABLE/FORCE RLS`，exact attestation 固定全部 policy/function matrix，以及 migrator/issuer/maintenance/runtime 四套分离 direct 凭据。`0010` 以不可变 `document_type/schema_id` 隔离两种逻辑文档，并扩展 purge/离线证据；`0011` 增加妻子显式单份 ASQ-3 删除权限；`0012` 增加玩具/图书独立领域、容量/索引与 purge/offline 证据；`0013` 恢复成长资源外键完整性检查所需的最小 owner ACL；`0014` 增加妻子显式单份体检删除 policy 并保持 ASQ/体检逻辑类型隔离；`0015` 为会话 turn 增加固定的回答呈现失败码；`0016` 增加独立加密成长日志、夫妻共享维护的 FORCE RLS、精确 purge 以及离线备份/恢复证据覆盖；`0017` 增加两类结构化报告的不可变修正链、保留版本单调编号与每链唯一当前版；`0018` 增加四来源最小审核 item 与逐成员 read marker，并纳入 FORCE RLS、家庭 stop-use/purge、离线证据和 exact attestation，不复制资料正文、OCR、原件或远端知识坐标。Alpha 暂时复用物理表 `local_pilot_asq3_reports`，这是待后续迁移的命名债务，不是对外业务模型。standalone `pilot-migrations/0007` 只补充 conversation 锁定读取所需的最小 ID 列权限和拒绝实际写入的 RLS policy，不是主应用 `migrations/0007`；`0009` 只为 draft→draft 的 ASQ-3 修订增加最小列权限和精确 RLS policy。proof 只保存 keyed JTI fingerprint 与 public claims，并在 household→member authority 锁内保证并发单胜和跨重启防重放。七文件 bundle 包含与 proof/session/PAF2 字节独立的 request-ID key；exact runtime DB bundle 将 canonical DSN 绑定 runtime role 与 host/explicit-port/database，固定 `ssl:false`、session/pool bounds、startup role/catalog attestation 与 one-shot destroy，proof consumption、turns 与 stop-use 只能来自同一 bundle。独立的 `PA_LOCAL_REAL_TEXT_ALPHA` 现在复用该数据库/认证基础，并增加了可执行的 fresh bootstrap、HTTPS launcher 和交互 CLI。历史六个固定 loopback PostgreSQL 17 live 文件通过 18/18，其中原 route→PostgreSQL exact live 文件通过 2/2；删除增强后的七文件 live matrix 另通过 20/20。这里列出的历史 live 数字早于 `0005`，不能作为本阶段真实浏览器 smoke 或新 migration live 验证证据。

受监督本地 Alpha 在该共享序列上继续应用 exact ordered successor
`0017_local_pilot_structured_document_lineage`：它为 ASQ-3/体检增加不可变修正链和每链唯一 current
已确认版，将每个既有报告各自回填为独立 root，不根据内容猜测关系，并禁止已确认链节点单行删除。
E1.7A 再增加 exact ordered successor `0018_local_pilot_review_work_items`：它只持久化四来源的最小审核
item 与逐成员 read marker，纳入家庭 RLS、stop-use/purge 和 exact migration attestation；它不解密、
复制或迁移任何来源正文、OCR、原件或知识引擎坐标。

`0019_local_pilot_member_authority` 为已有成员登记家庭角色和独立的系统管理员标志。`0020_local_pilot_report_authority` 将体检和 ASQ-3 的原件读取、沿用及生命周期操作接入持久角色。`0021_local_pilot_growth_authority` 为成长日志、玩具、图书和日常事件区分编辑、归档、停用和删除权限。升级至 0022 后，管理员可在 Web“系统设置 → 家庭成员与权限”管理既有成员、发起主监护人交接和查阅授权记录。现任主监护人在自己的会话确认指定接任人。0023 为既有家庭成员绑定独立账号，保留原有资料及私聊归属；0024 可为待领取成员[离线签发或撤回领取码](docs/runbooks/managed-postgres-migrations.md#已有成员的账号领取码)。网页领取和多设备登录见 [ADR-0005](docs/adr/0005-accounts-devices-and-authentication.md)。升级步骤见[本地 Alpha 手册](docs/runbooks/local-real-text-alpha.md)。 0025 支持在 [localhost 网页领取账号并通过通行密钥登录](docs/runbooks/local-real-text-alpha.md#网页领取与通行密钥登录)。

本阶段在该未监听 factory 之外新增了一个**只允许固定公开合成语料**的本地 HTTPS candidate。它以参数为零、坐标全部 code-owned 的 `synthetic-https-index` 启动 TLS 1.3 Fastify listener；Host/Origin/Fetch Metadata、`__Host-` session、CSRF、idempotency、两个固定 synthetic principal、唯一 corpus 和固定本地回复均 fail closed。非 allowlist body 会先被 Fastify 有界接收/解析，再在 session、request-ID、reply policy、字段保护和 PostgreSQL 之前拒绝；不得声称进程从未收到这些字节。固定 HTTPS 路由现还包含 `POST /pilot/v1/household/deletion-requests`：由 PostgreSQL 以成员关系权威判定丈夫权限，成功时在同一事务将 household 设为 `deleting`/`stop_use_epoch=1`、撤销夫妻两个 member，并写入不可变、无正文的最小回执。该 authority fence 使未使用 proof、旧 session 和旧 turn 读写都失效；同一 principal-bound request ID 可在 API 重启后持久重放同一回执。

该 candidate 使用独立的 exact three-service/three-network Compose：PostgreSQL 只接入 `data`，`pilot-api` 只接入 `data+app` 且不发布 host port，不挂载任何密钥的专用 `pilot-ingress` 只接入 `app+frontend`，host 上唯一发布为 `127.0.0.1:3443`。最小 Node 24 runtime 镜像和 secret-free ingress relay 镜像分别经过 exact image policy；runtime inventory 为 5 个 direct、74 个 external transitive、5 个 internal workspace 与 1,960 个 regular files，全 `/workspace` 扫描确认 `artifactPaths=0`、`nonruntimeSuffixes=0`、`childProcessArtifactPaths=0`、`childProcessAny=0`，并排除 provider/channel/worker/queue/Redis/OCR/cloud SDK 与 `pg-cloudflare`。目标 Docker 29.7.2 的 secret-mount audit 实测 `/run/secrets` root 为 `0:0/0755`，七个只读 bind 文件为 app `10001:10001/0400`、`nlink=1`；这是一条目标 daemon 契约，不是 portable Docker secret 语义。app 会复制稳定七文件 snapshot 到私有 tmpfs，并在 listen 前清除这些副本，但 source bind mounts 在容器销毁前仍可读，native TLS 与 JavaScript DSN 也不宣称可原位清零或原子轮换。

当前的基线 shell 已通过 config 68/68、`pilot-api` 55 项加 1 个预期 PG-live skip、infra static 26/26、真实 TLS socket、secret-mount audit 和 runtime/ingress 双镜像 policy。2026-08-31 的删除增强前 fresh full synthetic E2E 已执行 bootstrap→TLS 1.3/auth replay→HTTPS→PostgreSQL→RLS/PAF2→network boundary→disclosure scan→exact cleanup。2026-09-01 的增强版 fresh Docker E2E 又实际验证删除是最后一个业务动作、exact API container restart、跨重启 same-ID durable receipt replay、旧 session/proof/turn authority 拒绝、数据库/日志/容器与回执 canary 扫描，并输出 `LOCAL_PILOT_E2E_OK`；两次运行都精确自清理，增强版还确认固定三容器、三网络、synthetic volume、bundle 与专用临时目录均已移除。offline bootstrap marker 已固定 exact ordered `0001` + `0002`，防止旧 volume 被静默接管。Docker Desktop 上发布到 `127.0.0.1` 只证明入口不暴露给 LAN；同机其他 bridge 容器仍可通过 host-gateway 到达 secret-free ingress，但 API 内部地址和 PostgreSQL 仍不可直达。这只是 synthetic stop-use checkpoint，没有 physical purge、backup expiry/restore、家庭 consent、导出流程或保留期批准；它不关闭 `deletion_stop_use` 或任何真实数据 gate。`pilot:preflight` 仍固定 `ready: false`、`runnable: false`、`acceptsFamilyData: false`，14 个 real-data gate 全部 `pending`；该命令只描述历史 `PA_LOCAL_REAL_TEXT_PILOT` profile，既不启用也不禁用独立的 `PA_LOCAL_REAL_TEXT_ALPHA`。边界见[真实数据试点预检手册](docs/runbooks/real-data-pilot-preflight.md)。

当前已覆盖的基础能力包括：

- 严格 Zod v4 边界：opaque UUIDv7、UTC、可见范围、确认状态、错误、分页、共享渠道事件/queue schema、Assist API 和版本化 `AgentDecision`。
- 安全优先编排：危险信号在身份和模型调用前处理，禁止诊断、处方调整和个性化儿童药量计算，依赖失败时保守回退。
- 家庭治理策略：`system_admin`、`family_steward`、`co_guardian`、`caregiver`，未知或已撤销成员默认拒绝，管理员不能越权查看他人私聊。
- 分级确认：普通日常记录可自动生效，关键健康事实、知识冲突、核心原则和重要计划需要家庭主理人审核，紧急安全响应不等待审核。

完整的 Requirement/Scenario 状态见 [`docs/implementation-traceability.md`](docs/implementation-traceability.md)，M0 安全复核及残余风险见 [`docs/security-review-m0.md`](docs/security-review-m0.md)。

## TypeScript monorepo

新的产品实现位于 `apps/` 和 `packages/`：

```text
apps/
  pilot-api/        家庭 API、本地 HTTPS 入口和网页管理界面
  local-ops/        只读的 pilot:preflight 预检命令
  worker/           独立的 PostgreSQL 后台任务进程，按已登记的任务类型领取
  web/              管理中心占位目录；尚无可运行 Web package

packages/
  contracts/        共享 Zod 合同与 API/Agent/channel 边界
  domain/           家庭授权、邀请/身份/会话治理、私聊边界、审核策略与 CAS 状态机
  safety/           本地安全规则、模板、分类回退、后置校验与审计
  agent/            安全策略和受控编排
  local-alpha-core/ 显式 Alpha 的任意文字 safety/provider/加密持久编排
  providers/        生成/ASR/OCR/文档解析、RawDocument/Docling 端口、mock、云候选与 fail-closed 策略
  config/           类型化配置、功能开关与静态 readiness
  db/               pilot 数据库迁移、家庭数据访问、事务与字段加密
  observability/    隐私安全日志 allowlist
  testkit/          合成测试标识、语音/报告/冲突/私聊语料与 fixture
```

首次接入后台任务或安排 A → B 换机时，先核对 worker 的专用登录、处理器及停写截止点。[后台任务配置](docs/runbooks/managed-postgres-migrations.md#后台任务账号与进程)

## 本地环境

仓库固定使用 Node.js `24.18.0` 和 npm 11：

```bash
nvm use
node --version
npm --version
npm ci --no-audit
```

期望版本范围也记录在 `.node-version`、`.nvmrc` 和 `package.json#engines`。不要使用 Python 环境安装新的产品依赖。

首次建立全新的本地真实文字测试环境时，使用独立的 `alpha:bootstrap`。已有环境沿用原有数据库和私有配置。故障诊断可用
`alpha:doctor` → `alpha:web` 前台启动；日常使用推荐 `alpha:web:up`，并通过
`alpha:web:status/restart/stop/logs` 管理后台进程。未设置
`PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT` 时会采用约定私有路径
`~/.parenting-assistant-alpha-private/alpha-secrets`；显式设置仍可覆盖且必须通过同一精确校验。
`alpha:ask` 只作为备用 CLI。它使用独立的
`parenting_alpha_v1` 空数据库，不会读写开发用
`parenting` 数据库。`alpha:web` 不再要求启动前设置模型 API Key；打开固定 loopback 页面后可直接
选择丈夫或妻子身份。具有当前系统管理员职责的账号可管理全部 catalog 条目；MiniMax、Qwen、GLM、Kimi 可在完成审批后
测试和调用，OpenAI 虽可保存、显示和选择，但本地测试与家庭资料调用均失败关闭。妻子账号可查看非秘密
状态。主监护人可保存或放弃只含昵称/出生日期的宝宝基本档案草稿。两位监护人均可确认草稿或停用当前版本。确认后的资料才会
用于后续回答。首次保存会直接形成加密的 identity-only v3 revision，不要求先写
成长日志。页面提供最近 10 个版本和“准备资料测试”入口。该入口会准备全新对话，避免把旧
对话正文误认为当前结构化资料；“基础资料”页签不支持 PDF、图片或 OCR。独立的“ASQ-3 评测”页签
默认先显示已保存报告，通过“导入 / 新增报告”才打开录入表单；每份报告可保存一份 PDF、JPG 或 PNG
原件和人工核对的结构化结果，支持预览、
草稿原位修订、已配置的文件解析器与已授权模型的语义分类/字段匹配、同阶段复测、监护人确认/停用、原件下载和
已确认报告成长矩阵；
本地 Alpha 每个家庭最多保留 256 份报告（包括已放弃或停用的历史）。OCR 不自动保存、判断报告区间
或确认；语义模型也只返回建议，代码只允许路由到既有 ASQ-3 草稿表单。选择基础本地 OCR 或
`docling_local` 时原件仍留在本机；Docling 会先保留版面/表格证据，失败时仅在已启用 Vision 的开发机上回退基础本地 OCR。
但点击智能识别并逐次同意后，有界 OCR 文字会发送给当前所选云模型；云 OCR 必须另行选择/批准且只接受
图片。也可复用已批准的 Qwen 配置、独立选择 `qwen_ocr`，在每次原件外发确认后让 Qwen3.5-OCR
直接解析一张不超过产品保守 7 MiB 上限的 JPG/PNG，或一份不超过现有 8 MiB 报告上限的 PDF；失败请求只回退本机 OCR/手工录入，不会
调用第二家云供应商或自动调用聊天模型。ASQ-3 的持久解析方式选择器位于表单内、紧邻 OCR 辅助卡片之前：
丈夫/admin 可在基础本地 OCR、本地 Docling 和 Qwen 之间切换，妻子只读查看；三个选项始终可见，
不可用的解析方式会显示原因。切换解析器
或保存 Qwen 配置本身不会开始 OCR、上传原件或自动选中 Qwen。Qwen KIE 会按稳定语义字段逐项
规范化和校验，缺失/额外/坏字段不会拖垮其他候选；失败回退时仅显示认证、限流、超时、结构无效等
白名单原因，所有候选仍需对照原件核对且不会自动保存。当前 Web UI 会恢复当前成员最近
20 个持久对话。另一个“健康体检”页签同样默认显示已保存报告，显式进入导入视图后才允许用本机
Docling 或本机 OCR 对受限 PDF/JPG/PNG 做
`child-health-exam/v1` 识别；可逐次同意当前模型对有界文字做近义匹配，但原件不发给聊天模型。
它只预填当前页面空字段；人工核对后可加密保存草稿、由成员修订、主监护人丢弃，由任一监护人确认或停用，并显示历史和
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

知识库阶段 C3.1 已在同一 WebUI 增加产品管理的公开资料目录。该模块默认先显示目录，显式进入
“上传 / 新增资料”后，丈夫/admin 才可上传不超过 8 MiB 的
PDF、Markdown 或纯文本，填写稳定资料标识、版本、发布机构等元数据，先形成本机不可变草稿，再逐份
确认发布到当前 AnythingLLM Workspace；同一资料的新版本会把旧版本标记为已替代。首次发布先做本地
revision 与 Workspace 只读预检，再在任何远端写入前保存 `publish_pending` fence；从此 catalog v2 的
`governanceEnabled` 永久保持开启。即使撤回最后一份当前资料，预览和新会话也只返回
“没有当前可用受管资料”，不会退回采用 AnythingLLM 中的手工或未知文档；既有 turn 保存的来源不改写。
这里严禁上传宝宝报告、档案、对话或家庭笔记；本机原件目录与 AnythingLLM 索引有独立保留周期。
C3.1B / E1.6 已允许管理员按 exact revision 永久删除从未开始发布的普通草稿，并仅在相同内容对象没有其他版本
引用时回收原件；已发布或已替代版本必须先变为“已撤回”并立即停止用于新回答，再按精确映射从原
Workspace 脱离、从 AnythingLLM 全局永久删除并复查。外部步骤失败时记录保持
`cleanup_pending` / `cleanup_failed`，可安全重试且不得谎报已经完全删除。当前已发布版本还可检查同步并
从哈希校验通过的本机原件重建索引。发布/重建结果未知时可复用唯一受管候选恢复且不会重复挂载；删除仍
只接受 exact identity。多个候选、同名但映射不符、手工文档或未知文档都失败关闭而不猜删；活动发布、
检索或清理绑定存在时也禁止静默切换引擎或 Workspace。
管理员可执行这些 mutation，妻子账号只可查看目录和下载仍保留的原件。该能力不等于备份、WAL、快照
或既有下载已经清除，也不包含 RAGFlow 生命周期、页码/表号级 citation、标准数值计算器或后台任务队列。
固定 ARM64 AnythingLLM 镜像上的 publish→retrieve→check→rebuild→withdraw→retry 真实 attended canary
仍未完成，因此不能把 C3.1B 宣称为端到端验收完成。
上传表单可在保存前自动识别标题、稳定标识、类型、版本、发布机构、文号和日期：PDF 使用本机
Docling，Markdown/TXT 本机读取；可选模型辅助只接收有界提取文字。所有建议只填空字段且必须人工
核对，不会自动创建草稿或发布。登录后的工作台已改为读取服务端持久“审核收件箱”：首批对账基础资料、
ASQ-3、体检和知识资料四个来源，只返回当前账号可见的 open 最小任务引用。收件箱不复制业务内容，
来源域仍是唯一真值；单项标记已读不等于处理完成。任一来源读取失败时，工作台保留可用列表及该来源
此前的 open 投影，并显示“当前列表不是完整最新状态，缺失来源不按 0 计算”，不会把未知状态冒充为 0；
查看收件箱不会启动 provider、OCR 或 AnythingLLM。

D1.1 / D1.2 已在独立一级入口“成长资源”中增加“玩具库”和“图书库”；宝宝档案不再重复展示这两个入口。玩具和其能力关联/挑战/玩耍事件，与图书具体
版本/阅读目标/阅读事件使用独立数据模型和 API。家长可纯手工维护，也可主动选择 Qwen `qwen-plus`、免 Key 的
Open Library 或单独配置 Key 的 Google Books 获取候选；来源、差异和能力证据必须先人工确认才会保存，
不会静默换供应商。Qwen catalog 复用已配置的百炼 Key/Workspace/保留选择，但不跟随聊天模型选择；
它逐项隔离无效候选并执行可信字段投影，只保留有有效来源的字段，绝不补造来源。
D2.1 又增加四类明确的玩具/图书进度意图：每轮最多读取 5 个已保存资源和 5 条事件，普通咨询、健康
问题和 catalog 建议保持零读取。资源 ID/事件 ID 不进入 generation provider；回答下的本地来源面板只
显示类型、名称、版本、事件数/日期范围和实际披露状态。来源快照随 turn 加密保存并可重放，家庭资源不
上传 AnythingLLM；带资源来源的旧 turn 也不进入后续 provider 历史。库存查询补丁再增加
`toy_inventory | book_inventory | mixed_inventory`：像“小蛮有哪些书和玩具”这样的明确问题会读取当前
家庭最多 5 个活动档案，即使它们还没有玩耍/阅读事件；已归档档案仍排除。库存只表示家庭已保存/持有，
不表示宝宝玩过、读过、理解或掌握。该清单由本机代码确定性生成 `local_policy` 回答，来源标记为
`not_disclosed`，不会调用 generation provider、catalog、联网搜索、知识引擎或任何写接口。D2.2 在
详情页增加逐 turn 的“让助手分析”：精确选择一个 active 版本后，才有界读取玩具能力/挑战或图书阅读/
理解目标，并由代码基于
最多 5 条采用事件计算首末日期、阶段变化、实际信号和证据缺口。成功回复后选择自动清空；来源可以在
当前账号下打开资源详情并高亮仍存在的采用事件，不显示内部 ID，也不会自动写回或判断“已掌握”。D1.3
现在先完成 D1.3A 照片辅助录入：玩具或图书编辑器可选择一至三张 JPEG/PNG，在逐次同意后交给固定的
Qwen 视觉模型，只提取带照片序号、可见文字/视觉推断和置信度的名称、型号、条码、书名或 ISBN 等检索
锚点。推荐主路径是确认锚点后显式进入既有 catalog 查询，由带完整字段来源的联网候选补齐产品或书目
资料；照片线索和联网候选都只填空字段。视觉请求开启固定高分辨率图片模式；单张封面、裁剪封面或数字
封面截图中清晰可见的书名本身就是有效检索锚点，不需要先识别 ISBN、作者、出版社或具体版次。系统按
严格校验后是否仍有候选派生信息不足状态，并兼容旧上游“声称不足但实际返回有效候选”的矛盾响应。
文件名不进入 API，图片的 EXIF/GPS 与 JPEG/PNG 文本/应用元数据在外发前移除；照片、
识别候选和原始响应不持久化，也不进入 AnythingLLM，它不会自动保存档案。D1.3B
加密本机主图/相册与 D1.3C 实时扫描、批量/重复提醒和导出仍未实现。当前完成的是实现与模拟合同验证，
真实照片（包括仅有清晰标题的中文图书封面）、中国玩具/中文童书、真实上游及 D2.1/D2.2
真实回答的 attended 验收、生产数据批准均未完成。详细合同见
[`add-local-alpha-child-resource-library`](openspec/changes/add-local-alpha-child-resource-library/) 和
[D1.3A 照片辅助录入](openspec/changes/add-local-alpha-resource-photo-intake/)、
[D2.1 助手上下文](openspec/changes/enable-local-alpha-child-resource-conversation-context/)、
[已保存玩具/图书库存查询](openspec/changes/add-local-alpha-child-resource-inventory-query/) 以及
[D2.2 精确分析](openspec/changes/enable-local-alpha-targeted-child-resource-analysis/) 与
[玩具与图书需求](docs/child-resource-library-requirements.md)。

第一批实物持有管理进一步把每一本实体书/每一件实体玩具保持为独立记录：`held | sold | gifted` 与
`active | archived` 正交，购买金额采用不经过浮点数的规范字符串；家庭可跨状态搜索、按持有状态筛选，
并在等价 ISBN、条码或品牌加完整型号的强重复提示后明确选择“仍然新增”。preflight/create 复用同一
幂等 attempt，打开旧记录不丢当前草稿，新记录不继承旧资源的事件/目标/挑战。现有 v1 密文继续可读，
新写入使用 v2，旧客户端编辑时保留新字段；本批不新增 SQL migration。规格见
[`add-local-alpha-child-resource-holdings`](openspec/changes/add-local-alpha-child-resource-holdings/)。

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

## 开发客户端时查阅 API

客户端可按方法和路径查找请求与返回字段。运行下方生成命令即可得到 `openapi/openapi.json` 和 `openapi/client.d.ts`。也可以在对应提交的 GitHub Actions 运行页下载 `versioned-api-contract`。

客户端在设备上识别报告后，可把文字及版面提交给 `POST /v1/documents/client-ocr-preview`，预览 ASQ-3 或体检字段。服务端默认接受客户端 OCR。需要从 Web 上传原件做识别时，可配置 Docling 或获批的云解析器，也可在 macOS 开发机显式启用 Vision。[合成请求示例](docs/runbooks/local-real-text-alpha.md#用客户端-ocr-结果预览报告)

下面的类型对应 `GET /v1/auth/session` 成功返回的 JSON 对象。

```ts
import type { paths } from './openapi/client.js';

type CurrentSession =
  paths['/v1/auth/session']['get']['responses'][200]['content']['application/json'];
```

查阅 ASQ-3、体检报告或宝宝档案时，多个操作的成功响应可能引用同一个业务结构。沿 `$ref` 到本文档的 `components.schemas` 即可查看完整字段和必填项。TypeScript 中既可以像上例一样从路径取得类型，也可以从生成的 `components` 类型中按同名结构取用。

新增一类共享结构时，让相关路由使用同一个 schema 常量，再把它的稳定名称登记到 [业务结构清单](scripts/openapi-business-schemas.mjs)。此后字段只需在原常量中维护。

修改路由或请求、响应结构后，在仓库根目录用 Node 24.18.0 运行以下命令。

```bash
npm run openapi:generate
npm run check:openapi
```

将两份文件的 SHA-256 摘要 [openapi/manifest.json](openapi/manifest.json) 与路由改动一起提交。检查命令会重新生成并核对两份内容与已提交摘要，也会核对本机已经生成的文件。生成过程无需启动服务、连接数据库或配置模型密钥。每项操作的 `x-runtime-profiles` 标明运行模式，`x-configured-web` 标明配置域名的 Web 部署是否注册该路由。`x-required-features` 是所需组件，其中 `admin` 指供应商管理组件；用户是否有权访问由服务端单独判断。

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

常规测试使用合成数据和模拟供应商。PostgreSQL 集成套件使用 `PA_DB_MIGRATION_TEST_URL` 指定的专用测试数据库，CI 提供 pgvector 服务。

`npm run release:check` 是单独的真实家庭发布门槛；当前会因为儿科黄金集仍为 `pending` 而有意失败，不能用日常 CI 通过替代。

## 默认关闭的高风险能力

以下能力在默认/生产 composition 中保持关闭；受监督的本地 Alpha 只例外开放手册所述的普通文字、
普通发育/健康实验回答，以及 ASQ-3 和健康体检的识别、人工核对与加密保存。本地
Docling 只在 exact loopback Alpha 的 ASQ-3 和健康体检预览路由中显式可选，不进入默认/生产或通用
资料流程：

- 任意输入或真实家庭数据的大模型生成
- 确定性安全分流和边界提示之外的普通健康回答
- 主动消息与提醒
- 语音和 ASR
- 通用 OCR/资料入库（本地 Alpha 仅开放 ASQ-3 与 `child-health-exam/v1` 的显式识别和人工核对后保存；默认接受客户端识别结果；语义匹配可逐次同意发送
  有界 OCR 文字；独立选择的 Qwen3.5-OCR 只在逐次同意后接收一张受限 JPG/PNG 或 PDF 原件；
  Docling 可在本机把受限 PDF/JPG/PNG 转为 RawDocument 并辅助两种已注册 schema 的预填；本地 Alpha
  已支持 `child-health-exam/v1` 人工核对后加密保存，但不表示通用资料入库或默认/生产体检入库已开放）
- 权威网络检索

发布门槛见 [发布检查说明](docs/release-gates.md)。

## 默认/生产真实家庭数据的外部阻塞

在以下事项全部有责任人、日期和可复核证据前，默认/生产入口只能使用合成数据。
独立本地 Alpha 不关闭这些生产门槛，只能在它自身手册的参与者同意和 provider 复核边界内运行。

1. **外部供应商**需复核实际部署区域、数据保留、超时与失败行为。
2. **家庭保留策略**需确认各类数据的保留时间、删除期限、备份轮转和导出范围。
3. **儿科安全审核**需有合格审核人和经过验收的黄金用例。
4. **云端运行**需验证认证、数据库角色、密钥管理和备份恢复。

当前状态分别记录在：

- [ADR-0003 单栈后端](docs/adr/0003-single-stack-ios-and-admin.md)
- [`docs/provider-matrix.md`](docs/provider-matrix.md)
- [`docs/data-retention-policy.md`](docs/data-retention-policy.md)
- [`docs/release-gates.md`](docs/release-gates.md)

## 旧 Python 原型

历史 FastAPI 原型已归档至 [legacy/python-prototype](legacy/python-prototype/)，仅供查阅。

所有新的产品开发都应进入 TypeScript monorepo。
