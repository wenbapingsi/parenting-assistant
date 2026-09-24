# 本地真实文字 Alpha 手册

更新日期：2026-09-24

适用范围：单机、单家庭、两位成年成员、受监督的本地文字 Alpha

运行状态：**可用 fresh-only bootstrap、无 Key 启动、本地快速登录、供应商后台、手工宝宝基本资料、
统一资料导入、ASQ-3 原件/可修订草稿/基础本机 OCR/本机 Docling/语义字段建议/独立 Qwen 文档解析、
`child-health-exam/v1` 体检报告预填/加密草稿/确认/历史/最小回答投影、单报告对话、持久对话 Web UI、
本地 AnythingLLM（ARM64 默认）/RAGFlow 私有配置、合成连接测试、只读检索预览与会话知识增强、
前台/后台服务管理和备用 CLI；始终
`productionReady=false`**

## 现在能做什么

这条独立入口会创建 `parenting_alpha_v1` 空数据库和两位成年成员，为严格登录测试给每人生成一份
单次 proof，然后在 `https://127.0.0.1:3444` 提供文字问答。输入先经本地
safety，普通非医疗文字才会发给后台明确选择的 OpenAI、MiniMax、Qwen、GLM 或 Kimi；
回复通过严格结构和本地二次 safety 后，以 PAF2 加密形式存入该成员的私有对话。

当前 Web UI 由同一个 loopback HTTPS 进程在固定地址提供。正常使用 `alpha:web` 时，用户直接选择
“丈夫 / 管理员”或“妻子”建立十分钟短会话，即可管理或查看供应商并测试聊天；不再要求导入 proof。
页面会列出当前成员最近 20 个持久对话，刷新后恢复最近一个；每个新对话固定首轮使用的
provider/model，后续最多携带同一对话、同一 provider/model 的 4 个既有 provider turn。页面把回复
原始来源与 `replayed` 重放状态分开显示，并提供固定赞踩反馈、撤回和单对话删除。服务可以在没有任何
provider Key 时启动；未配置并选择供应商前，新对话发送保持禁用。proof 导入保留在页面高级入口中，
CLI 仍保留为故障排查入口。

页面还提供宝宝基础资料与阶段记录：首次建档填写昵称、出生日期和第一条兴趣/作息阶段；建档后昵称和
出生日期默认只读，只能通过独立“修改基础资料”入口纠正，阶段表单只能维护观察日期、兴趣和作息。
夫妻都能保存或放弃这两类草稿，妻子确认后，后续新问题才会使用昵称、按 UTC 日历计算的月龄、兴趣和
作息备注；妻子也能停用当前资料。停用成功后才新发起的问题不会再读取
该版本，已经开始处理的请求仍保留其原始版本证据。页面显示最近 10 个版本，更早版本仍加密保留到
家庭整体清除；每条回答会标出本轮生成适配器输入是否记录了结构化资料版本。出生日期只在本机用于
计算月龄，不会发送给模型。

同一宝宝资料区还提供“ASQ-3 评测”页签。每次评测都可以附带一份不超过 8 MiB 的 PDF、JPG 或 PNG
原件。用户明确点击“识别、理解并预填”后，可以使用默认的 macOS Vision 在本机生成有界 OCR 文字；
也可以选择本机 Docling，把原件的版面、表格、文字先规范化为 `RawDocument v1`，再进入同一套确定性
ASQ 映射。两条本机路径都只在用户另行逐次同意识别文字外发后，才由当前所选生成模型完成语义匹配。
也可以把一张符合页面限制的 JPG/PNG 或 PDF 原件逐次同意发送给独立
选择的 Qwen3.5-OCR 文档解析器，直接利用表格布局抽取字段。Qwen 解析失败时只回退本机几何感知 OCR，不会
转发另一家云服务或自动调用聊天模型。代码只会把已验证的 ASQ-3 结果
路由到既有草稿表单；模型不能保存、评分或确认，夫妻仍须逐项对照原件。语义分析不可用、失败或结果
无效时，页面保留确定性 OCR 规则建议与手工录入。夫妻都能保存、修订或放弃草稿，只有妻子能确认或
停用；已确认报告按评测日期进入阶段 × 五领域成长矩阵，同一阶段的复测保留为独立报告。原件和结构化
结果由本机后端加密写入专用 Alpha PostgreSQL，不写入浏览器持久存储。新对话可明确选择一份已确认
报告；对话模型只收到阶段、日期和五领域已核对结果，不收到原件、文件名、备注或 OCR 证据。

宝宝资料区另有“健康体检”页签。它注册了独立的 `child-health-exam/v1` Business Schema，可以从一份
不超过 8 MiB 的 PDF、JPG 或 PNG 中临时建议体检日期、体检月龄、身高/身长、体重、头围、出牙数、
报告打印的检查结论和复查日期。可逐次选择本机 Docling 或基础本机 OCR；本机识别后，如果当前模型
可用，页面会另行询问是否允许把有界识别文字发给该模型做近义字段匹配，原件不会因此发给模型。
识别阶段**只在当前页面预填空字段**，重置、刷新、退出或切换账号会丢弃未保存预览。用户逐项对照
原件并明确保存后，夫妻可修订/放弃加密草稿，妻子可确认/停用，页面显示历史与已确认测量记录。未来
仅在健康回答获准开启且本轮属于健康意图时，模型请求才使用最近确认记录的日期、月龄和最小测量值；
普通咨询不读取体检，任何请求都不使用原件、报告结论或复查日期。

阶段 B1 已修复原先的意图阻断：“发育情况、生长、身高体重、头围、出牙”等解释请求进入明确健康
门控，普通咨询不会读取或发送体检。`alpha:web` 现在新增本地专用实验开关并默认开启；只有健康意图
才读取最小体检投影，并在加密 turn 中保存精确版本、在页面显示版本徽标。急症、诊断、处方和剂量
请求仍由本地 safety 拦截，模型回答不得当作诊断或健康结论。

默认启动无需额外配置。页面顶部应显示“实验性健康回答：已开启”。若需要恢复原来的关闭行为，在
启动或重启服务的同一个 shell 设置：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED=false
npm run alpha:web:restart
```

重新删除该变量或设为 `true` 后再重启即可恢复默认开启。该变量只允许 `true|false`，其他值会在读取
私有 bundle 或启动监听前失败；通用 `HEALTH_ANSWERS_ENABLED` 仍保持关闭，不控制这条本地 Alpha。

### 阶段 B2：从统一入口导入 ASQ-3 或体检报告

宝宝资料区顶部现在有“导入资料”。它是 ASQ-3 与健康体检两个已注册 Business Schema 的统一预览
入口，不是新的存储类型。一次点击只让当前选择的解析器提取一次原件；两套 adapter 复用同一份瞬态
证据做类型分类、字段映射与证据整理，识别模型没有数据库写权限。

1. 先在 ASQ-3 区域确认“资料解析方式”：测试期优先用“基础本地 OCR”或已启动的“本地 Docling”；
   只有已完成供应商复核且愿意逐次发送原件时才选 Qwen。统一入口沿用这一个选择，不单独偷偷切换。
2. 在“导入资料”选择一份不超过 8 MiB、文件名/声明类型/文件签名一致的 PDF、JPG/JPEG 或 PNG。
   目标类型保持“自动识别”，点击“解析并匹配 Schema”。本机路径若当前有可用生成模型，还会单独询问
   是否允许模型读取有界识别文字做近义匹配；拒绝后仍使用确定性规则。Qwen 路径会先单独确认原件外发。
3. 检查识别到的资料类型、置信度、schema/storage target 以及每个建议值下方的原文和页码证据。证据
   只用于本轮人工核对，不能把模型建议当作原报告事实。
4. 如果类型为 `unknown`，系统不会选择存储目标或预填。把目标改为“手工：ASQ-3”或“手工：健康
   体检”后重新解析；手工路由只选择 adapter，不代表字段正确。
5. 对可信建议保留“接受”；如果准备在目标表单修改，选“预填后修改”；不可信字段选“拒绝”。点击
   “打开目标表单并预填”只填写目标表单的空字段并保留原件预览，不覆盖已有输入、不勾选“已对照
   原件”、不保存草稿。仍须在目标表单逐项核对并另行保存。
6. 点击“导出本次字段反馈”可下载 `local-document-intake-feedback/v1` JSON，其中包含 schema、建议值、
   最终表单值、接受/修改/拒绝决定和证据，不含原件二进制。反馈只保存在当前页面内存并由用户主动
   下载；服务器不自动收集。退出、切换账号、刷新或关闭页面会清除未保存预览。

真实数据验收至少各跑一份 ASQ-3 与体检报告，并额外用一份无关文档确认自动结果为 `unknown`。验收
重点是“一次提取、正确路由、有原件证据、无自动保存和可手工回退”，不是宣称 OCR 达到生产准确率。

### 阶段 C1/C2：启动 AnythingLLM，预览召回并测试知识增强会话

C1 不自研文档切分、embedding 和索引工作台。默认使用可直接运行在 ARM64 Mac 上的 AnythingLLM
及其内置 LanceDB；已实现的 RAGFlow adapter 继续作为高级选项。C2 在同一 adapter 上增加受控会话
检索：只有通过本地安全、权限和策略门禁、确实需要大模型生成的请求才检索；每轮最多投影 4 个片段，
4 秒超时，单片段最多 1,500 字符、总正文最多 5,000 字符。片段被明确标记为不可信参考材料，不能
覆盖宝宝结构化事实、安全规则或权限，也不能触发写入。WebUI 检索预览仍不持久化；会话只把本地生成
的来源名称和匹配度附注随现有回复加密保存，不单独保存片段正文。

AnythingLLM 与 `alpha:web` 生命周期相互独立。第一次使用执行：

```bash
npm run alpha:anythingllm:up
```

命令使用官方多架构镜像的固定 digest，只发布 `http://127.0.0.1:3001`。首次下载可能较慢；成功后在
该地址完成 AnythingLLM 初始化。正常停止、查看状态、诊断和日志分别使用：

```bash
npm run alpha:anythingllm:down
npm run alpha:anythingllm:status
npm run alpha:anythingllm:doctor
npm run alpha:anythingllm:logs
```

`down` 不删除 `.local/anythingllm` 中的配置和资料。若要清除它们，必须由操作者另行做明确的备份与
删除决定；仓库命令不会自动清理。

建议使用以下测试流程：

1. 打开 `http://127.0.0.1:3001`，完成 AnythingLLM 首次初始化。创建一个专用 Workspace，例如
   `parenting-standards`，只上传公开或明确获授权的儿童健康标准/育儿理论资料。不要上传宝宝体检、
   ASQ、对话、家庭笔记或其他私有资料。会话检索词可能含宝宝信息；优先使用 AnythingLLM 内置本地
   embedding。若另行选择云端 embedding/reranker，必须先确认该服务获准处理这类检索问题。
2. 等待文档完成解析，并把文档加入该 Workspace。在 AnythingLLM 设置中启用 Developer API、生成
   API Key，同时记下浏览器 URL 中的 Workspace Slug；需要的是 slug，不是显示名称。
3. 启动或重启 `alpha:web`，打开 `https://127.0.0.1:3444`，以丈夫/admin 登录并滚动到“知识库 C2”。
   保持“AnythingLLM”，输入 API Key 与 Workspace Slug，确认资料边界后保存。Key 只发送到本机后端
   私有 vault，保存后输入框清空且服务端不回显。
4. 点击“合成连接测试”。它只发送固定合成检索词，不读取聊天或家庭资料；成功只表示 Key 与
   Workspace 可以检索，不表示资料可信或已审核。
5. 在“检索预览”输入公开知识问题，例如“18～24 月龄儿童发育需要关注哪些方面？”。页面显示最多
   6 个文档片段及相似度，可据此在 AnythingLLM 优化文档、chunk 与 embedding。退出、切换账号或
   刷新会清除当前预览。
6. 新建一个对话，询问与已上传公开资料直接相关的问题。模型回答成功时，回复末尾应出现由本地代码
   生成的“参考知识库”，列出本轮实际召回的最多 4 个资料名称和匹配度；刷新页面后该附注仍可回放。
   模型正文里自称的来源不算系统证据，应以这个确定性附注为准。
7. 再用一个明显无关的问题验证“本次未检索到匹配的公共资料”。停止 AnythingLLM 后重试，应在聊天
   模型本身可用的前提下继续得到回答，并显示“本次检索不可用，回答未使用知识库资料”；检索故障不
   会自动切换另一知识引擎。
8. 输入急症、诊断、处方或剂量请求，确认它仍由本地安全规则直接处理，不调用知识引擎，也不显示知识
   来源附注。宝宝体检、ASQ、档案和家庭笔记始终由产品数据库管理，不会同步到 AnythingLLM/RAGFlow。

如需继续测试 RAGFlow，在同一面板切换为“RAGFlow（高级）”，提交 API Key 与 32 位小写十六进制
Dataset ID；adapter 固定连接 `http://127.0.0.1:9380`。应用不会在失败时自动切换引擎，也不会迁移两边
的文档或索引。RAGFlow 官方栈资源较重且当前没有官方 ARM64 镜像，Apple Silicon 不再把它作为默认
本地路径。

若认证失败，检查 Key 是否能访问当前 Workspace/Dataset；若上游错误或超时，先运行 doctor/status
并检查相应引擎。AnythingLLM 和 RAGFlow 都是独立数据系统，现有家庭级删除流程不会清除其中的资料；
因此 C1/C2 只允许上传公开或明确获授权的知识资料，严禁放入家庭私有资料。C2 用确定性回复附注验证
检索价值，但外部引擎中的文档仍不等于产品已审核或版本化的权威知识。C3 需要补本地来源/不可变版本/
审核发布目录、结构化 citation 回查与检索评测，之后才能形成可治理的家庭育儿知识体系。

Qwen 文档解析的代码、API 和页面组合已通过仓库合成图片与 injected transport 验证；2026-09-10 还用
非个人合成/官方公开材料完成了一次公共 endpoint live canary，确认配置的 Key、官方最小 image-only
与 image-plus-text envelope 均可获得 200 响应，并确认可读语义 KIE 键能从合成 ASQ-3 抽取日期和五个
分数。canary 没有读取或发送用户报告，因此不表示真实家庭报告提取质量、数据驻留或生产批准已经端到
端验证。2026-09-11 的第二次 canary 使用无个人信息合成 PDF，验证 Responses `file_data` 加语义 KIE
返回 HTTP 200；完整应用桥接识别为 `asq3_report` 并产生 12/12 候选：20 月、2026-09-10、
`60/50/50/40/40`，以及五个明确的 `Above Cutoff -> on_schedule` 结果；PDF evidence 的 page 全为
`null`。官方只示例 PDF `file_url`，当前参考未列 PDF `file_data`，也没有给出这个 KIE 组合的完整示例，
因此它可能随上游变化而失效。
普通 Qwen 聊天连接测试也不能替代文档解析验证。只有完成下述人工条款复核并在每次原件外发
前确认后，才能把自己的报告用于这项实验性测试。

真实扫描版式测试还暴露过 Qwen 对标题和类型的返回形态差异；文档只记录兼容规则，不记录用户原文或
身份。当前 schema 用实际中文字段说明，要求类型返回精确 `asq3_report` 或 `unknown`、标题逐字返回、
分数只含数字、结果不带分数、缺失值返回 `null`。Responses 的有界 `processed_text` 会作为辅助任务
文本与 KIE scalar evidence 合并；它实际可能只是 fenced KIE JSON，不保证是全文 OCR 或完整转写。代码也能识别跨行或全角连字符的
ASQ-3 汇总标题，并且不依赖 provider 自报类型。标题和类型都不可用时，只有“月龄或评测日期至少一项，
并且至少三个不同能区有可靠逐字段 score evidence”才允许进入 ASQ-3 预览；普通体检、弱结构和异常
evidence 仍显示未知且不会预填。

### 本机 Docling 已接入 ASQ-3 Web 预填

`docling_local` 现在是 ASQ-3“资料解析方式”的第三个选项。丈夫/admin 应先选择“本地
Docling（PDF/图片，实验）”并点击“应用解析方式”；妻子只能查看当前选择。应用选择只更新 owner-only
本地 provider vault，不读取文件、不检查服务、不调用模型，也不改变聊天 provider。真正解析只在用户
随后选择原件并明确点击“识别、理解并预填”时发生。

本机路径是：`PDF/JPG/PNG -> DoclingRawDocumentProvider -> RawDocument v1 -> 瞬态 ASQ bridge ->
确定性字段映射 -> 可选语义近义匹配 -> 空字段预填`。bridge 保留有序块、表格行和 source
element/cell evidence，但没有 repository 权限；preview 不写数据库，也不会自动保存或确认。如果当前
所选生成模型可用于语义匹配，页面会对这一次识别单独询问是否允许发送有界识别文字。取消只跳过该云端
文字分析，Docling 原件始终留在本机，确定性建议仍可使用。

adapter 固定调用 `http://127.0.0.1:5002/v1/convert/file`，发送固定名
`document.pdf|jpg|png`，请求 Docling JSON、中文 `rapidocr`、accurate table mode、placeholder image
export 和 abort-on-error；不发送用户文件名、远程 URL、数据库坐标或 provider 凭证。底层 provider 最多
接受 20 MiB/100 页和 32 MiB 响应，但当前 ASQ 产品入口仍严格限制原件不超过 8 MiB，且扩展名、声明
MIME 和签名必须一致；preview 使用 90 秒请求期限。source 会跨 browser/Node/Docling 进程，但不离开
这台机器。

Docling 未启动、不支持该文件、超限、超时、返回无效结构或 bridge 校验失败时，同一次请求只运行一次
基础本地 macOS Vision OCR，并在页面明确显示 `docling_local -> local_pipeline` 和固定安全原因。它不会
把原件改发 Qwen、阿里云或聊天模型，不重试/修复 Docling；请求被取消时也不会再启动 fallback。基础
本地 OCR 仍失败时只能手工录入。

sidecar 使用仓库固定的 Docling Serve CPU `v1.32.0` image digest
`sha256:576fc2074ac77bcfbf3fe27633aa0dd89b452a170b2cd31689c8751e94d60f7a`，只发布
宿主 `127.0.0.1:5002`，映射到容器内部 `5001`；容器使用专用 bridge，且没有产品/数据库/provider 凭证或宿主报告
目录，root 只读，scratch/cache 在 tmpfs，remote service、外部 plugin、自定义模型和 artifact storage
均关闭。专用 bridge 本身不是 outbound firewall；本机处理依赖这些 remote/plugin/custom 能力关闭、
请求不包含远程 URL，以及操作者不修改固定 Compose。首次 `up` 可能需要联网拉取体积较大的固定镜像；这是显式安装准备，不会在某次报告请求中发生。
容器内缺少离线模型时，startup/canary 会失败，而不是处理报告时联网下载。

从仓库根目录启动 Docker Desktop 后执行：

```bash
npm run alpha:docling:up
```

该命令等待容器 health 与固定 `/ready`，随后把内存生成、无个人信息且不读取磁盘的 PNG 交给真实
provider 转换；只有得到可用严格 RawDocument 后才输出 `sidecar: started` 和无正文结构计数。
2026-09-11 已对 exact digest 实际通过一次：provider version `1.10.0`，2590-byte PNG 产生 1 页、3 个
element/3 个 text element、48 个字符、0 个表格。warm `npm run alpha:docling:canary` 总 wall time 为
5.82 秒（包含 providers TypeScript build）；canary 后一次 Docker stats snapshot 为 CPU 8.89%、内存
1.218 GiB / effective 7.748 GiB、46 PIDs，配置上限为 4 CPU/8 GiB。这些是单机瞬时观测，不是性能
benchmark、容量结论或真实报告质量证据。可在 sidecar 已运行时重复：

```bash
npm run alpha:docling:doctor
npm run alpha:docling:canary
```

`doctor` 只证明探活当时成功；`canary` 才执行合成转换。需要诊断特定版式时，`inspect` 仍只允许使用明确
非个人合成文件，并只输出 schema/provider/version、媒体/字节和页/element/table/cell/文字字符数量：

```bash
npm run alpha:docling:inspect -- /absolute/path/to/synthetic-report.pdf
```

真实家庭报告应从 Web UI 走完整的临时预填与人工核对流程，不要交给 `inspect`。测试结束后执行：

```bash
npm run alpha:docling:down
```

`down` 只移除固定 sidecar container/network；没有宿主报告 volume 可删除。无论合成、真实 ASQ 或
体检走查是否成功，都不能把结果解释为通用资料入库、代表性准确率、生产 OCR 批准或 P2 阶段出口。
体检 Business Schema 已支持人工核对后的原件/字段入库、确认生命周期、描述性测量比较和最近确认
记录的最小回答投影；OCR/Docling/模型建议本身仍不是可信档案，也没有写权限。默认和生产 composition
仍禁止 Docling。

### 上传、核对并维护健康体检报告

1. 按本手册启动 PostgreSQL 和 `alpha:web`。若要测试表格/PDF 的 Docling 路径，先运行
   `npm run alpha:docling:up` 并保持 sidecar 运行；不启动也可以选择基础本机 OCR。
2. 打开 `https://127.0.0.1:3444`，快速登录任一成员，进入“宝宝资料”→“健康体检”。
3. 选择一份扩展名、声明 MIME 与实际签名一致的 PDF/JPG/PNG，且不超过 8 MiB。页面会在本机建立原件
   预览；选择文件本身不会解析或保存。也可以跳过识别并手工填写字段，但首次保存仍必须附原件。
4. 在“体检报告解析”选择“本地 Docling”或“基础本地 OCR”，点击“识别、理解并预填”。若页面询问
   是否允许当前模型理解识别文字：确认会把有界文字发给所选 provider；取消则只运行本机规则。
5. 对照原件逐项检查八类字段。系统只填空字段；重复/冲突/越界/缺少直接证据的值保持空白。页面会显示
   `child_health_exam | unknown`、实际 parser、模型是否使用、未识别字段以及 Docling 是否回退本机 OCR。
6. 修正所有字段后勾选“我已逐项对照原件核对”，再点击“保存草稿”。这一步才会把结构化字段和原件
   加密写入本地 PostgreSQL；识别或模型建议不会自动保存。夫妻任一方都可以编辑或放弃草稿，编辑时
   可保留原件，也可以选择新原件重新核对。
7. 结束当前登录并切换到妻子身份，展开同一报告，再次对照原件后点击“确认报告”。丈夫/admin 无法
   确认或停用。确认后报告进入“已确认测量记录”；同日或不同日期报告都保持独立，不会自动合并。
8. 配置并选择真实 generation provider 后发送一个非医疗问题，确认回答旁没有体检徽标，且系统不会
   读取或发送最近体检。再发送“宝宝现在的发育情况如何”或“小蛮上次体检情况是什么”，默认开启的
   本地健康试验应发送最新已确认记录的体检日期、月龄、身高、体重及可选头围/出牙数，并显示
   “体检 vN 已带入生成请求”。如果没有该徽标，先确认记录不是仅识别预览或草稿，并使用妻子身份执行
   “确认报告”。原件、文件名、报告结论、复查日期、报告 ID 和草稿/停用记录不会进入 provider context；
   因此助手只能说明结构化测量，不能复述完整体检结论。
9. 不再希望后续请求使用该记录时，由妻子点击“停用报告”。记录和原件仍作为历史保留，但不再进入
   测量表或新模型请求。若只是一次测试且不应保留，优先在确认前使用“放弃草稿”；放弃/停用不是物理
   删除，家庭级清除仍按本手册的数据清除边界处理。

提高识别率时，优先在 `local-document-schema-registry.ts` 中评审并增加真实报告常用的资料标题或字段
别名，再补合成回归；解析器只负责 RawDocument/OCR 证据，Business Schema 才负责字段语义、单位和
范围。无法稳定归一化的新字段应升级 schema 版本，不要让模型临时创造字段或存储位置。

快速登录只是受监督本机测试的便利开关：它证明的是“操作者选择了哪个本地身份”，**不证明操作者
持有该成员的 proof**。任何能访问这台机器上服务的人或进程都可能选择两个身份之一，包括丈夫/admin。
它不适合共享主机、LAN、无人值守或生产使用。严格认证测试仍使用一次性 proof；proof 过期或消费后
可按成员离线补发。该 Alpha 没有微信、聊天语音/图片输入、通用文件资料解析、工具/Skills、主动消息、
普通医疗回答或远程访问；ASQ-3 与健康体检是当前两种可保存原件/结构化报告的文件能力，但均要求
人工对照后另行保存。这不等于通用 OCR、通用资料入库、图片问答、自动评分或诊断。两个已注册 schema
之外的文档会归为“未知”，不会自动保存到任何档案。

## 启动前必须由人确认

只有在以下事项都真实完成后才输入家庭文字：

1. 丈夫和妻子都明确同意这次测试，知道自己的当前请求、已确认宝宝资料投影与回复会被所选 provider
   处理，并知道继续一个普通对话时，最多 4 个同一对话、同一 provider/model 的既有 provider turn
   也会发送给该对话绑定的 provider；还要知道点击 ASQ-3 或健康体检的“识别、理解并预填”时，即使
   OCR/Docling 在本地，有界识别文字也只会在逐次确认后发送给当前所选云模型；选择 Docling 时原件会跨 browser/Node/Docling
   进程但留在这台机器；如果选择独立 Qwen3.5-OCR 文档解析，则图片或 PDF 原件
   本身会在另一次逐次确认后发送给 Model Studio；同时知道当前没有备份或生产可用性保证；
2. 本地管理员针对准备使用的每一家 provider，分别核对训练、保留、删除、子处理方、账户/
   Project 与模型配置，并确认其确实允许当前请求及昵称、月龄、兴趣、作息备注这一
   `family_sensitive` 投影；
3. 在 Web UI 保存该 provider 时选择与复核记录一致的 `none` 或 `contractual`，并确认家庭数据
   批准。endpoint 中的 `cn`、`beijing` 或供应商域名只是代码固定的网络坐标，不是数据驻留证明；
4. 接受当前只是产品学习用 Alpha，而非生产、医疗或紧急服务。不要用它作诊断、用药或紧急
   求助决策；运行快速登录时还要确认这是受监督的可信单用户机器，没有不受信任的本机用户或进程。

ASQ-3 或健康体检的保存、修订、确认、停用、放弃或下载本身都不会调用模型。只有明确点击
“识别、理解并预填”才会调用本次选择的识别路径。本机 OCR 或 Docling 后的语义匹配只有在生成模型
可用且操作者确认识别文字披露后才调用一次；取消 Docling 的文字披露不会取消本机确定性映射。
Qwen3.5-OCR 文档解析复用已配置批准的 Qwen 条目，但只有在独立选择
解析器且操作者确认原件披露后才
调用一次。默认本机 Vision 的原件和渲染页不外发；legacy 云 OCR 仍必须另行启动配置、批准和逐次
确认。Docling 的同机进程边界、Qwen 文档解析、legacy 云 OCR 原件披露与生成模型 OCR 文字披露彼此
独立。ASQ-3 只有在新对话中明确选择一份当前已确认报告时，阶段、日期和五领域分数/原报告区间才会
进入对话生成请求；每轮页面会显示是否带入该上下文。健康体检不需要逐对话选择，但只在健康回答已
显式开启且本轮属于健康意图时读取最近一份当前已确认记录的最小测量投影；普通咨询不读取体检。实际
进入生成路径时页面显示精确版本徽标，但不向 provider 发送原件、文件名、结论、复查日期或 ID。如果操作者把
其他报告内容粘贴进聊天框，那段文字仍按普通对话规则发送，应重新核对参与者同意与 provider 处理许可。

后台会使用代码固定的 approval ID；这个坐标、勾选框和连接成功状态都只能证明配置一致，
**不能代替上述人工复核**。

## 1. 准备本地 PostgreSQL 与私有路径

从仓库根目录执行本手册。使用仓库固定的 Node.js 24/npm 11，并确保 `/usr/bin/openssl` 可用。
PostgreSQL 17 必须只在 `127.0.0.1:5432` 可达；bootstrap、版本升级和 proof 补发要求一个仅供离线
管理操作使用的本地 PostgreSQL superuser。

以下两种 PostgreSQL 方式只能选择一种：

- 如果此前的 `npm run local:up` 仍在运行，先用 `npm run local:status` 确认其中的 `postgres` 和
  loopback `gateway` healthy，然后直接复用该 `127.0.0.1:5432`；不要再启动第二个 PostgreSQL。
- 如果 local-durable 没有运行，且没有其他进程占用 `127.0.0.1:5432`，只启动仓库的本地
  PostgreSQL，并等待 healthcheck 完成：

```bash
docker compose -f infra/compose/docker-compose.yml up -d --wait postgres
```

两种方式都使用仓库固定的本地管理员账户；对应的精确 bootstrap DSN 是：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://parenting:parenting-local-only@127.0.0.1:5432/postgres'
```

若改用自己的 PostgreSQL，DSN 仍必须是 `postgresql://`、字面量 `127.0.0.1:5432`、`/postgres`
maintenance database，且不得带 query 或 fragment；用户名必须是小写 PostgreSQL identifier，密码中的
URL 保留字符必须百分号编码。该角色必须是本地 superuser，并具有 `CREATEDB` 和 `CREATEROLE` 属性。

接下来先创建一个新的、专用的 `0700` 私有父目录。把下例中的 macOS 用户名替换为当前用户名；
不要在引号中写 `~`，也不要使用 macOS 上会解析到 `/private/tmp` 的 `/tmp` symlink。`pwd -P` 会把
父目录固定为 bootstrap 接受的 canonical 绝对路径：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT='/Users/<your-macos-user>/.parenting-assistant-alpha-private'
mkdir -m 700 "$PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT"
export PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT="$(cd "$PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT" && pwd -P)"
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT="${PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT}/alpha-secrets"
export PA_LOCAL_REAL_TEXT_ALPHA_PROOF_ROOT="${PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT}/alpha-proofs"
```

`alpha-secrets` 和 `alpha-proofs` 必须互不包含且都尚不存在；bootstrap 会创建它们。父目录必须已经
存在、不是 symlink，也不能通过 symlink 路径到达。不要使用同步盘、仓库目录、备份目录或其他用户
可读目录。

管理员 DSN 只用于 bootstrap、版本升级和 proof 补发，不得写入 `.env`、提交到仓库、截图或转贴到
issue。

## 2. 只初始化一次

```bash
npm run alpha:bootstrap
```

bootstrap 只接受 fresh boundary：目标 `parenting_alpha_v1`、固定的 migrator/issuer/maintenance/runtime
四个 Alpha role 和两个输出目录必须先前都不存在。它若发现其中任意一项已存在就失败，不会 adopt、
overwrite、drop 或把旧 Alpha 当成可升级环境。
它也不会读取、迁移、覆盖或删除现有的 `parenting` 数据库。

成功后，runtime secret 根目录中是加密 keyring、proof/session/request-ID key、TLS certificate/key
和 runtime DSN；proof 根目录中是：

```text
husband.proof
wife.proof
```

两个根目录权限为 `0700`，其中的固定文件权限为 `0400`。命令 stdout 只给出路径和 proof
过期时间，不会输出密码、key 或 proof 内容。proof 在 bootstrap 后 15 分钟过期；它的截止时间只影响
严格登录和 CLI，不影响 Web UI 快速登录。bootstrap 完成后，从当前 shell 清除管理员 DSN：

```bash
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

不要对同一数据库重新运行 bootstrap。

### 从旧版 Alpha 安全升级

如果现有 Alpha 数据库的迁移账本停在 `0003` 到 `0009` 的任一完整前缀，先停止正在运行的 `alpha:web`，然后在仓库
根目录的 Node.js 24 终端中执行：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://parenting:parenting-local-only@127.0.0.1:5432/postgres'
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
npm run alpha:upgrade
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

升级命令只接受固定的 `parenting_alpha_v1` 数据库、Alpha roles/schema 和账本状态。它从现有前缀按
固定顺序补齐到 `0010`；已经恰好停在 `0010` 时，会在完整 runtime 契约校验后安全 no-op。其他前缀、
checksum 漂移或 catalog 漂移都会停止。
`0005` 会为每条既有独立 turn 建立一个来源未知的 legacy singleton，并增加持久对话及其绑定、来源和
反馈字段；它不会伪造旧 turn 的 provider/source 历史。`0006` 会增加宝宝资料生命周期元数据和逐轮
资料版本来源；无法还原原始确认依据的旧退役版本只标为历史版本，不伪造确认人或原因。`0007` 只补充
PostgreSQL conversation 锁定读取所需的最小 ID 列权限和拒绝一切实际写入的 RLS policy。`0008` 增加
加密 ASQ-3 报告、原件和家庭确认生命周期；`0009` 仅开放受版本保护的草稿修订并补齐清除账本；
`0010` 增加不可变逻辑文档类型/schema 标识，使同一受保护存储合同可隔离 ASQ-3 与健康体检记录，并
同步扩展清除/离线证明。当前仍复用 ASQ 命名的物理表，这是后续通用表迁移的技术债务。
ASQ-3 对话绑定及逐轮使用记录保存在加密 turn envelope 中，属于本地 Alpha 应用层约束；它不会把旧记录
伪装成新报告绑定，但当前不宣称数据库级外键或跨进程事务栅栏。命令不会删除或改写既有正文、proof、成员和
家庭记录，也不会输出管理员/runtime DSN、任何口令、secret root 或宝宝资料。它只在升级期间为
migrator 安装随机临时口令，并在成功或失败后再次轮换为另一个未知随机值。

成功后可重新运行 `npm run alpha:doctor` 和 `npm run alpha:web`。这个命令只用于既有数据库升级；全新
安装仍只运行一次 `alpha:bootstrap`，不要在旧数据库上重跑 fresh-only bootstrap。

### 仅在验证严格登录时补发 proof

快速登录不依赖 proof；会话过期或丢失后，回到页面重新选择身份即可。只有需要验证一次性 proof 的
严格登录路径或备用 CLI 时才需要补发。不要重建数据库。保留 `alpha:web` 运行也可以，在另一个位于
仓库根目录的 Node.js 24 终端中重新设置三个离线输入，并只补发需要登录的成员：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://parenting:parenting-local-only@127.0.0.1:5432/postgres'
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
export PA_LOCAL_REAL_TEXT_ALPHA_PROOF_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-proofs'
npm run alpha:proof:reissue -- husband
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

参数只接受 `husband` 或 `wife`。命令复用现有数据库和 signing key，登记一份最长 15 分钟有效的
一次性 proof，并原子替换对应文件；stdout 只显示成员、文件名和过期时间。若该成员仍有一份未消费且
未过期的 proof，命令会拒绝制造第二份有效 bearer；等待旧 proof 过期或先正常登录后再补发。
管理员 DSN 和临时 issuer 凭据不会进入 Web 进程、proof 文件或 runtime secret bundle。

## 3. 启动 loopback HTTPS Alpha

正常 Web UI 启动只需要 bootstrap 输出的 secret root。不要在 shell 或 `.env` 中注入 OpenAI、
MiniMax、Qwen、GLM 或 Kimi 的 Key；登录后由本地管理员在同源后台页面中保存。`alpha:web` 会从
private bundle 读取 runtime DSN，并自动使用与 secret root 相邻的 owner-only provider vault。

OCR 与生成模型分开配置。ASQ-3 语义分析不配置第二套模型；每次请求会固定使用点击时当前选择、已配置
且已批准的生成 provider，不会在处理中跟随后台切换，也不会失败后调用另一家。测试期不设置任何 OCR
变量时，`alpha:web` 默认
`PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER=local`，使用本机 macOS Vision，不需要 Key，且不会自动改用
云服务。也可以显式固定本地模式：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER=local
```

后续只有完成独立的数据处理复核后，才能在启动服务的当前 shell 临时切换阿里云图片 OCR。必须同时
提供专用 AccessKey、允许的杭州 endpoint、已复核的 `none` 或 `contractual` 保留策略，以及家庭数据
批准；不要把真实值写进 `.env.example` 或提交到 Git。切换只在重启后的新识别请求生效，不会回退到
另一个引擎：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_OCR_PROVIDER=aliyun
export ALIBABA_CLOUD_ACCESS_KEY_ID='<专用 AccessKey ID>'
export ALIBABA_CLOUD_ACCESS_KEY_SECRET='<专用 AccessKey Secret>'
export ALIYUN_OCR_ENDPOINT='ocr-api.cn-hangzhou.aliyuncs.com'
export ALIYUN_OCR_RETENTION='none'
export ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA='true'
```

临时凭证场景可另设 `ALIBABA_CLOUD_SECURITY_TOKEN`。当前云模式只接受 JPG/PNG；PDF 不会被渲染后上传，
页面会保留本地预览和手工录入。每次云识别还会再次要求明确确认原件即将离开本机。

如果本次要测试新的 Docling 流程，在另一个仓库根目录终端先启动 Docker Desktop 并运行：

```bash
npm run alpha:docling:up
```

只有命令输出 `sidecar: started` 且带 `canary: synthetic-png-v1` 的无正文计数，才继续使用真实 ASQ
原件。保持该终端对应的 sidecar 运行；它不需要 Key，也不要在 `.env` 中增加 endpoint。宿主固定地址是
`127.0.0.1:5002`（容器内部仍为 `5001`）。若命令失败，先按末尾故障处理修复，或在页面继续选择
基础本地 OCR；不要把 `/ready` 单独成功当成转换已经可用。

正常约定安装会使用
`~/.parenting-assistant-alpha-private/alpha-secrets`；新终端不必重复导出 secret root。若 bootstrap
时选择了其他路径，再显式设置 `PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT`，空值或非 canonical 路径仍会
失败关闭。

```bash
npm run alpha:doctor
```

`alpha:doctor` 是只读预检：它核对 Node.js 24/npm 11、secret root、私有 runtime bundle 的文件和
权限、TLS 证书、固定 runtime 数据库身份及 `127.0.0.1:3444` 端口。它不要求已存在 provider
配置，不会调用 provider，也不会打印 API key、runtime DSN 或 proof。

检查通过后，日常使用推荐启动受管后台 Web UI：

```bash
npm run alpha:web:up
npm run alpha:web:status
```

关闭当前终端不会停止 `alpha:web:up` 启动的服务。常用管理命令为：

```bash
npm run alpha:web:logs
npm run alpha:web:restart
npm run alpha:web:stop
```

`status` 和 `logs` 不读取数据库或 secret bundle；日志最多输出最后 64 KiB/200 行。`stop` 只会在 PID
及命令与记录的 exact Alpha entrypoint 同时匹配时发送正常 `SIGTERM`，不会使用 `SIGKILL`，也不会删除
数据库、bundle 或日志。若 3444 已由原有前台 `alpha:web` 占用，状态会显示“非后台管理”，管理命令
不会自动终止它；先在原终端按 `Ctrl+C`。

需要前台观察启动/退出或排查问题时仍可运行：

```bash
npm run alpha:web
```

这个入口会再次执行同一组检查，从私有 `database-url` 文件直接读取 runtime DSN，并自动固定
`GENERATION_PROVIDER=local_admin`、端口、profile、mock channel、OCR 选择、所有关闭的其他高风险能力，以及显式的
`PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN=true`。快速登录只允许出现在这个 exact
`real_text_alpha_https`、literal-loopback composition；不能被 synthetic、demo、unlistened、durable、
production、LAN 或其他端口复用。入口不会把 bootstrap 管理员 DSN、旧式 provider Key 或
provider-review 环境变量传入服务进程。无需再手工导出 `DATABASE_URL` 或一长串固定开关。高级故障
排查仍可使用原始 `alpha:start`，但正常浏览器测试应使用 `alpha:web:up`；需要前台诊断时使用
`alpha:web`。

启动成功只输出固定地址 `https://127.0.0.1:3444`。服务不允许绑定 LAN 或更换端口。从 IDE 或聊天中的
链接进行顶层页面导航受支持，但地址必须保持为这个不带 query 的精确 `/` 入口；脚本、样式和 API 仍只
接受同源请求。首次打开时浏览器可能提示本地自签名证书；只继续到地址栏严格为该固定 loopback 地址的
页面，不要导入系统级信任或改用其他 hostname。

## 4. 快速登录并配置模型供应商

确认 `alpha:web:status` 显示服务运行后，在浏览器打开 `https://127.0.0.1:3444`，然后：

1. 根据准备测试的成员点击“丈夫 / 管理员”或“妻子”。浏览器只提交严格的 `husband` 或 `wife`
   枚举；服务端映射固定 household/member principal，并先从 PostgreSQL 检查其 active authority。页面
   提交的 UUID、角色、管理员标记或权限不会参与授权；
2. 会话 cookie 是 `HttpOnly`；页面刷新时只要同一 cookie 仍在十分钟有效期内，就会通过同源
   session 恢复接口轮换 CSRF token。过期或结束登录后，回到页面重新选择身份；
3. 首次启动没有已选 provider，对话区会保持禁用。先选择丈夫/admin，由其在
   “配置并选择模型供应商”区完成下面的设置。

这条快捷路径复用 proof 登录后的同一套短会话、secure HttpOnly cookie、CSRF、恢复、退出和业务路由
授权，但不执行 proof 持有验证。loopback TLS、same-origin 和 CSRF 不能证明实际操作者是谁；不要把按钮
选择当作成员认证证据。

需要单独验证严格认证时，展开页面中的 proof 高级入口，选择 bootstrap 或最近一次补发生成的
`husband.proof` 或 `wife.proof`。页面只在内存中读取 proof，并只发送到原有同源 proof 登录接口，不写入
浏览器持久存储，也不发送给 provider。原接口仍执行签名/claims 检查、数据库原子单次消费、过期与重放
拒绝；proof 失败不会自动降级为快速登录。

两位成员都能看到固定 catalog、是否已配置、非秘密 model 和当前选择；页面和接口不会返回完整或部分
API Key。只有丈夫/admin 可以保存、执行合成连接测试或选择 provider。妻子登录时这些控件为只读；
浏览器提交的角色或成员 ID 不参与授权。

| Provider | 固定 endpoint                                                        | 默认 model                | 额外配置                                                     |
| -------- | -------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------ |
| OpenAI   | `https://api.openai.com/v1/responses`                                | `gpt-5.4-mini-2026-03-17` | 无                                                           |
| MiniMax  | `https://api.minimax.cn/v1/chat/completions`                         | `MiniMax-M3`              | 无                                                           |
| Qwen     | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` | `qwen3.7-plus`            | 可选 Beijing Workspace ID；填写后只会使用固定 workspace host |
| GLM      | `https://open.bigmodel.cn/api/paas/v4/chat/completions`              | `glm-5.2`                 | 无                                                           |
| Kimi     | `https://api.moonshot.cn/v1/chat/completions`                        | `kimi-k3`                 | 无                                                           |

文档解析器与上表“当前模型”独立选择：

| 文档解析 Provider | 固定 endpoint                                                | 固定 model                  | 当前媒体/披露边界                                 |
| ----------------- | ------------------------------------------------------------ | --------------------------- | ------------------------------------------------- |
| Local Docling     | host `127.0.0.1:5002` → container `5001`                     | `docling-standard-pipeline` | PDF/JPG/PNG ≤8 MiB；原件留在同一台机器            |
| Qwen Document OCR | 图片用原生接口；PDF 用默认或固定 Beijing workspace Responses | `qwen3.5-ocr`               | 单张 JPG/PNG ≤7 MiB；PDF ≤8 MiB；逐次同意原件外发 |

Docling 不需要 API Key，也不复用任何云 provider 配置；它要求先用 `alpha:docling:up` 启动并通过 pinned
sidecar 合成 canary。Qwen 使用代码固定的 `key_information_extraction` 任务，并复用上表 Qwen 条目中已经保存的 Key、可选 Workspace、
`none`/`contractual` 保留选择与 `approvedForFamilyData` 复核，不新增第二个“解析器批准”勾选。丈夫/admin
仍须在 ASQ-3 表单内、紧邻 OCR 辅助卡片之前的持久“资料解析方式”选择器中显式选择所需解析器；
聊天区已选择 Qwen、保存/批准 Qwen 配置或执行连接测试都不会自动选择 `qwen_ocr`，反过来也不会改变
对话 provider。选择器始终列出基础本地 OCR、本地 Docling 与 Qwen；未配置或未批准时 Qwen 保持可见但不可选，并显示不含秘密的
原因。妻子能看到当前选择与原因，但选择器只读。切换并保存解析方式只是配置，不会触发 OCR、上传
原件、保存报告或消耗某次原件外发同意。当前普通“合成连接测试”只验证 Qwen 聊天合同，
不宣称已验证文档解析；解析器的自动验证使用仓库固定合成图片和 injected transport，绝不会读取当前
选择或已保存的家庭报告。另有一次受监督 live canary 仅使用非个人合成/官方公开材料，不能替代操作者
对自己报告的逐次外发确认，也不能作为生产批准。

对准备使用的 provider 依次执行：

1. 输入完整 API Key；首版使用表内固定 model，以确保结构化输出参数与模型能力匹配。不能配置其他
   model、URL、header、tool、web/file access、streaming 或 fallback；
2. 选择与人工复核一致的 `none` 或 `contractual`，勾选该 provider/account/model 获准处理本次家庭
   数据，然后保存。Key 只随这次同源请求进入本机后端，原子写入 owner-only vault，随后从表单清空；
3. 点击“合成连接测试”。它只向这一家 provider 发送固定合成 fixture，不读取聊天、数据库家庭资料或
   其他成员内容或 OCR 文字。成功只证明 Key、网络与响应契约可用，不证明 family-data 合规或真实报告
   字段匹配质量；
4. 点击“设为当前模型”。保存或连接测试不会自动选择；只有已配置且明确选中的 provider 才能接收
   新的普通文字请求和用户逐次确认后的 ASQ-3/健康体检文字语义分析请求。文档解析器仍须在自己的配置区
   单独选择；它复用已保存的 Qwen 配置与批准。

API Key 不进入 `localStorage`、`sessionStorage`、PostgreSQL family turn 或普通日志。provider vault
会跨服务重启保留；结束浏览器会话不会删除它。更新 Key 时必须重新输入完整新 Key，旧 Key 不会回显。

## 5. 手工录入并确认宝宝基本资料

“基础资料”页签只支持手工表单，不接受 PDF、Word、图片、相机、OCR 或批量上传。这样可以先验证
“资料经家庭确认后确实被助手记住并使用”的最小闭环，不把通用文件提取和 OCR 校对混进同一次测试。
本节后面的 ASQ-3 与健康体检页签是当前两种可保存的文件类型：都把一份报告原件与人工核对字段关联
保存，并可在明确点击后用所选解析路径给出临时预填建议。两者都不会把文件当作基础资料或聊天附件，
也不会由 OCR 或模型自动保存。

首次建档包含下列两组字段；建档后在 Web 和 API 中分开维护：

- 昵称：去除首尾空白后不能为空，最多 64 个 UTF-8 字节；
- 出生日期：有效且不晚于今天的 `YYYY-MM-DD` 日期；
- 阶段记录日期：兴趣和作息被观察到的日期，不能早于出生日期或晚于今天；页面会根据出生日期自动
  显示该记录对应的完成月龄；
- 兴趣：最多 12 项，去除首尾空白后不能重复，每项最多 80 个 UTF-8 字节；
- 作息备注：最多 2000 个 UTF-8 字节，适合填写午睡、阅读或活动习惯，不要填写诊断、用药或紧急
  医疗信息。页面会按 UTF-8 实际字节数校验，中文通常不等同于一个字节。

首次建档使用完整资料合同。已有资料之后，“修改基础资料”只调用
`PUT /pilot/v1/child-profile/identity-draft` 并提交昵称/出生日期；“保存阶段记录草稿”只调用
`PUT /pilot/v1/child-profile/observation-draft` 并提交观察日期/兴趣/作息。服务端从当前版本补齐另一组
字段，任何跨组或未知字段都会在写入前被拒绝。

推荐按下面的顺序走查：

1. 使用丈夫/admin 或妻子身份，在“宝宝基本资料”区填写固定基础资料、阶段记录日期、兴趣和作息，点击
   “保存初始资料草稿”。夫妻都可以保存，
   保存只写入本地加密数据库，不会调用或测试任何 provider；
2. 确认页面显示“待妻子确认”的草稿版本。草稿不会进入回答上下文；如果已有较早的已确认版本，保存
   新草稿也不会在确认前替换它；
3. 不需要这份草稿时，夫妻任一方都可点击“放弃草稿”；这不会停用已有确认版本。否则结束当前登录，
   改用妻子身份进入同一页面，复核草稿后点击“确认并用于后续回答”。只有服务端固定的
   妻子/家庭主理人身份能确认，丈夫/admin 点击或直接调用确认接口都会被拒绝；
4. 确认后检查页面显示的已确认版本，以及按记录日期和当时月龄排列的“兴趣与作息时间线”。昵称和
   出生日期此时应为只读；确需纠正时点击“修改基础资料”，其独立保存不会改变当前阶段记录。需要记录
   新阶段时点击“新建阶段记录”：页面保留只读的昵称和出生日期，把记录日期设为今天并清空兴趣/作息；
   保存阶段记录也不会改变昵称或出生日期。两类修改都必须经过保存草稿和妻子确认，不能直接改写时间线。
   点击“准备资料测试”会按页面当前版本准备一个全新
   对话并预填固定非医疗问题，但不会自动发送或消耗额度；复核后再点击发送。真正发送时会读取服务端
   最新已确认资料，因此另一窗口若在期间完成确认或停用，应以回答旁最终记录的版本为准；
5. 检查回答旁显示“带入宝宝资料 vN”。该标记来自服务端持久化的本轮生成适配器输入，不依赖模型是否
   恰好复述昵称，也不证明外部上游成功接受了请求；provider 调用失败后进入 fallback 时仍会保留已经
   带入适配器的版本；
6. 需要停止后续使用时，切换到妻子身份点击“停用当前资料”。它不会删除版本历史或旧对话；操作成功
   后新建一段对话并发送问题，不应再显示具体资料版本。操作前已经开始处理的请求仍显示其原始版本
   证据。已有对话正文属于独立的成员私有上下文，可能仍含先前问答中的宝宝措辞，因此不要用续聊旧
   对话来验证停用效果。

每个后续新请求都会在数据库权限检查通过后读取最新已确认版本。出生日期仍以 PAF2 加密形式保留在
本地，只用于计算当前完成月龄和阶段记录月龄；发给当前所选 provider 的资料只有昵称、当前月龄、
阶段记录日期、阶段月龄、兴趣和作息备注。模型指令要求：如果阶段月龄明显早于当前月龄，不得把当时
兴趣或作息写成“现在”的事实，应说明记录时间并在必要时询问近期变化。当前切片不会把更早的整条时间
线发送给 provider；跨阶段比较仍需后续增加逐版本来源绑定。版本号、确认人/时间、原始出生日期和任何
未确认草稿都不会进入模型请求。版本号只在本地 turn 上记录，用于解释旧回答。供应商的“合成连接测试”也
始终使用固定合成内容，不读取这份档案。

若两人修改了同一草稿，旧页面的保存、确认、放弃或停用会收到版本冲突。此时重新加载当前状态、复核
内容，再明确操作；系统不会静默覆盖或自动选择某一版本。保存新草稿、确认、放弃与停用都不会调用
provider。

### 上传并维护 ASQ-3 报告

在“宝宝资料”区切换到“ASQ-3 评测”页签。每份记录代表一次独立评测；目前不限制同一问卷阶段只能有
一份报告，也不会覆盖、合并或平均同阶段复测结果。本地 Alpha 每个家庭最多保留 256 份报告；已放弃
草稿和已停用报告仍是可审计历史，因此也计入这个上限。

页面从识别 status 分别读取本机/legacy OCR、文字语义模型和独立文档解析器是否可用、实际执行位置与
哪类内容会离开设备；这里不包含 Key。preview 响应只增加版本、代码路由、净化后的模型/解析器状态和
`fieldMappings`（字段、来源、是否通过原文字面校验、OCR 置信度与页码位置）。临时 evidence ID、模型
自报置信度、OCR 原文、提示词和模型原始响应都不会返回浏览器。

ASQ-3 的持久“资料解析方式”位于该表单内、紧邻 OCR 辅助卡片之前，而不是模型设置区，并直接
反映后台当前选择：丈夫/admin 可在识别前切换，妻子只读查看；基础本地 OCR、本地 Docling 与 Qwen
始终展示，Qwen 不可用时会说明是配置或家庭数据批准未完成。Docling 的“可选择”表示 exact Alpha 已
组合 adapter，不是后台持续探活；开始解析时才验证 sidecar，失败会明确 fallback。切换选择本身不会
识别当前文件或上传任何字节，仍须另行点击“识别、理解并预填”，云路径还须逐次确认原件外发。

文字语义结果会显示为“已完成语义匹配”“模型分析未启用 · 已使用 OCR 规则匹配”“未发送识别文字 · 已
使用 OCR 规则回退”或“模型分析未完成 · 已使用 OCR 规则回退”。独立文档解析另外显示 Docling/Qwen
成功、所选解析器失败后基础本机 OCR 回退或完整手工回退，不把它们混成同一种成功。Docling 回退会
显示“本地 Docling 未完成”和固定服务/超时/结构/文件原因；Qwen 回退会在
`Qwen3.5-OCR 未完成` 后显示认证、限流/额度、超时、请求拒绝、结构无效、配置、文件限制或服务不可用
中的固定原因；未知错误只显示通用安全原因，不会展示供应商原始消息。字段来源会区分 OCR 规则、
文字语义、Docling 文档解析、Qwen 文档解析、规则/模型一致、冲突、未通过校验和未识别。

推荐按下面的顺序走查：

1. 点击“选择 ASQ-3 报告原件”，选择一份不超过 8 MiB 的 PDF、JPG/JPEG 或 PNG。每份记录只能关联
   一个原件；扩展名、声明类型和实际文件签名必须匹配。选择和预览文件都不会触发 OCR、自动评分、
   图片理解或生成模型调用；
2. 先在 ASQ-3 表单内、OCR 辅助卡片之前确认“资料解析方式”，并查看下方的 OCR 引擎与文字语义模型。
   丈夫/admin 测试新流程时选择“本地 Docling（PDF/图片，实验）”并点击“应用解析方式”；页面应显示
   原件留在本机、运行时探活和基础 OCR 回退。确保本轮 `alpha:docling:up` 已经成功。切换后仍须另行
   点击“识别、理解并预填”，因此此时不应出现 OCR 结果或任何原件外发确认。默认
   本机路径会用 macOS Vision 识别图片或在本机以 200 DPI 临时渲染最多 20 页 PDF；原件和渲染页不
   外发。若随后选择文字语义匹配，页面会逐次说明“有界 OCR 文字将发送给当前所选云模型”；取消只会
   保留本机规则结果。Docling 处理的原件不离开这台机器；如果当前所选生成模型可做语义近义匹配，
   页面只会逐次询问是否把有界识别文字发送给它，取消后继续本地规则结果。若独立选择 Qwen3.5-OCR
   文档解析，页面会逐次说明原始报告图片或 PDF 将发送给
   Qwen；仅允许不超过 7 MiB 的单张 JPG/PNG 或不超过 8 MiB 的 PDF。PDF
   使用固定文件名 `asq3-report.pdf` 的 `input_file.file_data` data URL 调用 Responses，并固定
   `store:false`；不会发送用户文件名，也不会创建 OSS、临时公网 URL 或 provider 文件。确认后最多调用一次 Qwen；返回字段仍只是待核对建议；
3. 查看“识别出的资料类型”和“建议存储位置”。当前闭集只有 `ASQ-3 评测报告` 与
   `未能确定资料类型`；只有经过本地校验的 ASQ-3 分类会由代码显示
   `宝宝资料 › ASQ-3 评测 › 报告草稿` 这一逻辑表单目标。模型不能返回或执行数据库表、API 路由或
   保存命令。未知资料不会预填或入库；尤其不要把体检报告被归为未知理解为当前已支持体检资料存储；
4. 查看字段匹配列表和每个候选的来源。规则识别、Docling 文档解析、文字语义匹配、Qwen 文档解析或
   一致结果会分别标识。Docling 候选来自本次 RawDocument 的有序文字/表格 evidence，并保留可用的页码
   与位置；上游没有兼容置信度时保持未知，不会伪造数值。
   文字语义建议必须引用本次 OCR 的有界位置；Qwen 内置 KIE 不提供字段坐标或独立证据引用，只返回
   文档标题、有界辅助 `processed_text` 和按稳定业务语义键提取的原始字段值；这些都只是供应商自证文本，
   不是独立像素证据，`processed_text` 可能只是渲染后的 KIE 文本，不保证全文 OCR，也不能替代字段自己的 evidence。系统逐字段规范化数字、中英文报告区间、日期和月龄并
   执行既有范围/字面校验。Qwen 的 PDF 结果可能把 score 返回为 `60 Above Cutoff` 一类组合值，并在
   result 字段放入 `60 Above Cutoff` 一类组合值。无论组合值出现在同领域 score 还是 result，只有同一
   raw 恰有一个有界数字 token 和一个明确无冲突的区间短语时，才同时恢复 score/result，并把完整 raw
   保留为 provider-attested evidence。多个数字、没有区间、区间冲突或多个带月单位数字时，相应候选
   保持缺失；区间不会根据分数或阈值推算。只有标题中唯一带月单位的数字可补充月龄。缺失、额外或单个坏字段
   只会保持该项为空，不会让同一响应里的其他有效建议
   一起作废。原始字段值仅作为供应商自证 evidence，因为候选与 evidence 都来自 Qwen，这不是对原图
   像素的独立验证。单张图片 evidence 显示 `page=1`；PDF evidence 显示 `page=null`；两者都明确坐标
   不可用，不会伪造框选位置或置信度；用户仍须对照原件。
   Qwen 路径显示的“识别行数”只统计有界辅助 `processed_text`、文档标题和供应商自报字段值的去重语料，
   不代表全文 OCR 覆盖或每个字段已经得到独立像素验证。
   分类时会兼容跨行/全角连字符的 ASQ-3 汇总标题，而不信任 provider type。没有可用标题时，必须至少
   有一个可靠月龄/评测日期和三个不同能区的可靠 score 才能作强结构兜底；普通体检、弱结构、重复同一
   能区或异常 evidence 仍为未知，不会因为出现几个相似数字就预填。
   两类结果都必须通过现有字段校验，不同结果保持待核对，已有手工值不会被覆盖。页面和数据库都不
   保存 OCR 原文、Qwen 证据语料、提示词或模型原始响应；
5. Docling preview 最长等待 90 秒。sidecar 未就绪、文件不支持/超限、超时、RawDocument/bridge 无效
   时，同一次操作只运行一次基础本地 Vision，并显示固定原因和“已自动回退基础本地 OCR”；不会重试
   Docling、把原件改发 Qwen/阿里云/聊天 provider，或在 abort 后启动 fallback。Qwen 文档解析同样最长
   等待 90 秒。失败、超时或输出 envelope/KIE 结构不合格后，同一次操作只会运行
   本机 Vision 与几何表格行重建，并明确显示固定安全原因和“已自动回退本地 OCR”；不会把原件改发
   其他云服务，也不会自动把回退文字发给聊天模型。
   超过 8 MiB 的 PDF、超过 7 MiB 的图片和其他解析器不支持的媒体从一开始就不上传，只走本机
   OCR/手工录入。当前服务不能可靠预检 PDF 页数；这条非 `document_parsing` KIE 路径按官方说明最多
   10 页，若上游因页数拒绝，会净化失败原因并把原 PDF 交给本机 Vision fallback。若启动
   时另行选择 legacy 阿里云 OCR，它仍按原有独立批准和逐次原件披露工作，不能视为 Qwen 的 fallback；
6. 对照原件选择或复核问卷阶段。当前支持 2、4、6、8、9、10、12、14、16、18、20、22、24、27、30、
   33、36、42、48、54、60 月龄；再填写有效且不晚于今天的评测日期；
7. 逐项填写或复核沟通、大运动、精细运动、解决问题、个人-社会五个领域。每个领域都必须有一个 0–60 的
   分数（可以含小数），并按原报告原样选择“符合阶段预期”“监测区”或“低于界值”。可选备注按
   UTF-8 编码后最多 2000 字节；报告区间只接受原件明确打印的文字，OCR 和模型都不得根据分数推算；
8. 完成手工校正后，勾选“我已逐项对照原报告核对……”，再点击“保存报告草稿”。任何 OCR/语义结果、
   表单字段或原件变更都会清除此勾选，必须重新核对。分析完成本身不会写数据库；丈夫/admin 和妻子
   都可在这一步另行保存，成功后阶段报告列表按评测日期从新到旧显示这份“待妻子确认”记录；
9. 草稿可点击“编辑草稿”原位修订；可保留原件，也可选择新原件并与完整结构字段原子替换。保存采用
   当前版本比较，冲突时旧内容保持不变并要求重新载入。已确认报告仍不可修改；有误时由妻子先停用，
   再新建正确记录；
10. 切换到妻子身份，展开草稿、预览原件并核对五领域数据后点击“妻子确认报告”。丈夫/admin 不能确认或
    停用报告。确认成功后，该次评测会进入“能力成长轨迹”；
11. 成长轨迹按评测日期从旧到新，每次评测占一行，每个领域同时显示分数和原报告区间。同一阶段的
    多次复测保留为多行。只有当前“已确认”报告进入矩阵；妻子停用后，该行从矩阵移除，但阶段报告历史
    和原件仍保留。不同阶段使用的题目不同，不要把原始分数折线化或直接解释为连续能力升降、诊断结论；
12. 夫妻在有效会话中都可展开任意报告卡并点击“预览原件”或“下载原件”。预览使用会话内短暂对象 URL，
    关闭、换账号或换原件后立即撤销；下载的是保存时的原文件，不是重新生成的
    汇总报告；草稿、已确认和历史记录的原件都可下载。

若保存、确认、放弃或停用返回版本冲突，先点击“重新载入报告”，再核对当前报告状态后操作。不要用
重复点击绕过冲突。页面列表与矩阵只是家庭复核和纵向观察工具，不替代 ASQ-3 原报告说明、专业评估或
医疗判断。

## 6. 在 Web UI 中测试真实文字

配置并选择 provider 后，在对话框中输入文字，然后：

1. 点击“＋ 新对话”只进入空白状态，不写数据库。此时可以不带报告，或从当前“已确认”列表明确选择
   一份 ASQ-3 报告；草稿和已停用报告不可选。发送第一条完整 turn 时，服务才把对话、固定报告版本与
   首轮一起提交，并固定当时选择的 provider/model；在完整首轮提交前失败或取消不会留下空对话；
2. 继续既有对话时始终使用该对话的固定 provider/model，不受后台“当前模型”后来切换的影响。若原
   绑定配置不再可用，页面会禁止继续；恢复那份精确配置，或明确新建对话使用当前选择，不会自动迁移
   历史或改用另一家；
3. 对可调用 provider 的后续问题，模型输入只包含当前规范化请求、最新已确认宝宝资料投影、对话固定
   的一份 ASQ-3 最小投影（若首轮选择）、仅在健康回答已启用且本轮为合格健康意图时读取的最近已确认
   健康体检最小测量投影（若存在），以及最多
   4 个同一成员、同一对话、同一 provider/model 的既有 `provider` turn，并按时间顺序发送。其他
   对话、配偶内容、不同 provider、`local_safety`、`local_policy`、`provider_fallback`、legacy、反馈、
   标题和内部 ID 都不会进入上下文。ASQ-3 只含阶段、日期与五个已确认分数/区间；健康体检只含日期、
   月龄、身高、体重及可选头围/出牙数。两者均不含原件、文件名、OCR 证据或报告 ID；健康体检的报告
   结论与复查日期也不进入模型；本地安全检查仍发生在 provider 披露之前；
4. 所选 provider 出现鉴权失败、限流、超时或非法输出时，只使用固定本地 fallback，**不会把同一请求
   再发送给另一家 provider**。MiniMax 的 JSON/Schema 格式错误会先在同一总超时内向同一个 MiniMax
   配置自动补发一次格式修复；补发仍失败才进入 fallback，且不会把被拒正文放进修复提示或持久化。
   对于本次新生成的 fallback，页面会显示鉴权、额度/限流、超时、请求被拒、结构化响应无效或本地
   校验不通过等固定诊断，不显示 provider 原始错误或响应正文；
5. 检查每条回复旁的原始来源：`provider` 表示采用真实 provider 回复，`local_safety` 和
   `local_policy` 表示未调用 provider 的本地分流，`provider_fallback` 表示绑定 provider 失败后采用
   固定本地回退。按同一幂等键取回既有结果时，页面另外显示“幂等重放”，但仍保留原始来源；
   `replayed` 是交付状态，不再冒充 `stored_replay` 这一回答来源。
6. 同时检查宝宝资料与 ASQ-3 标记：`带入宝宝资料 vN` 表示该版本的最小投影进入了本轮生成适配器输入；
   `本轮未带入结构化资料` 只用于明确由本地 safety/policy 完成的请求；`未记录资料版本` 和
   `资料使用情况未知` 用于无法从旧 provider/legacy 行无损判断的兼容数据。标记不证明外部上游已成功
   接受请求。报告绑定和“已带入生成请求 / 未带入生成请求”也来自已保存的逐轮证据：本地 safety/policy
   不会冒充使用了报告；一旦上下文已经交给生成适配器，即使随后失败，也会保留“已带入”记录。它是适配器
   调用边界记录，不是远端供应商接收证明。旧 turn 标记不会随后来停用而改变；绑定报告
   后来停用时历史仍可读，但对话不再允许续发，也不会自动换成另一份报告或去掉报告继续。健康体检
   也保存逐 turn 的加密 ID/版本/使用状态；页面只显示“体检 vN 已带入/未带入生成请求”的删减徽标，
   不公开测量值或原件。旧 envelope 的体检来源显示为空，不会根据当前最新记录反推历史。

页面收到 `provider_fallback` 后会保留原输入，但该结果已经按本次请求保存。修正 Key、额度、网络或
模型状态后再次点击发送会创建一个新的请求标识并重新生成；复用旧标识只会读取已经保存的 fallback。

### 对话恢复与 legacy 边界

左侧“我的对话”固定列出当前成员按最近活动时间排序的最多 20 个对话。标题由首个请求的有界前缀在
授权读取时生成，不额外保存标题。只要 HttpOnly session cookie 仍有效，刷新页面会从服务端重新读取
列表并打开最近一个对话；请求、回复、标题和反馈不会写入 `localStorage` 或 `sessionStorage`。列表
读取失败不会被当作“没有历史”。本阶段没有第 21 条之后的翻页、搜索、重命名、置顶、归档、导出、
分享或单条消息删除。

升级到 `0005` 前已经保存的 turn，以及仍走兼容 private-turn 路径写入的 turn，会各自显示为一个
`legacy_unknown` singleton。系统没有足够数据推断它原来使用的 provider/model 或回复来源，因此这类
记录只能查看或整段删除，不能继续、不能反馈，也绝不会进入任何 provider 上下文。

换浏览器/profile、清除 cookie 或会话过期后，快速模式可重新选择身份并重新加载该成员最近 20 个
对话。若上一会话来自严格入口，已消耗的 proof 仍不能再次使用。

### 固定反馈与撤回

每个非 legacy 助手回答都可以选择“👍 有帮助”或“👎 没帮助”。“有帮助”不带原因；“没帮助”可以不选
原因，也只能选择以下一个固定原因：

- 内容不正确（`incorrect`）
- 与问题无关（`not_relevant`）
- 表达不清楚（`unclear`）
- 回答太泛泛（`too_generic`）
- 建议不安全（`unsafe`）
- 其他原因（`other`）

再次选择会替换该回答原来的反馈；“撤回反馈”会把反馈和原因一起清空。这里没有自由文本字段，反馈
不会调用 provider，也不会进入模型上下文、宝宝资料或对话排序。

### 删除当前对话的准确含义

“删除当前对话”需要浏览器再次确认。成功提示只表示当前成员的这一条 conversation row，以及由外键
关联的全部 turn、来源元数据和反馈，已经从**当前活动 Alpha 数据库**中物理删除。legacy singleton
也可以用同一动作删除。删除后页面打开剩余列表中最新的一条；没有剩余对话时回到空白新对话状态。

这个动作不会删除宝宝基础档案、ASQ-3/健康体检报告及原件、provider 配置或 Key、proof/session 文件、配偶的
对话、其他对话或整个家庭，也不等于对 PostgreSQL WAL、存储介质、快照或备份的安全擦除证明。它和丈夫/admin 的家庭
stop-use 是两个独立动作：stop-use 会停止家庭正常使用，但不应被理解为本次单对话删除，也不等于家庭
级 purge 完成。若删除请求失败或结果不确定，页面会保留当前对话并要求刷新确认，不会宣称已经删除。

同一 origin 的 cookie 会在普通浏览器标签页之间共享，所以一个 browser profile 同一时间只能测试一位
成员。切换成员前点击页面中的“结束本次登录”：这只清除浏览器 cookie 和当前页面视图，**不会删除**
已经写入数据库的 turn。确需并行测试两位成员时，必须使用 cookie 相互隔离的独立 browser profile 或
普通/隐私窗口，不能只新开一个普通标签页。

快速模式切换成员不需要补发 proof；退出后选择另一身份即可。两个 proof 仍是 bearer secret，不要
打印、复制到聊天记录、拖入其他网页或与另一人共用。一旦通过严格入口成功换取 session，该 proof 就
不能再用。只有继续验证严格路径或使用 CLI 时才按成员运行 `alpha:proof:reissue`；不要直接对现有 Alpha
重跑 fresh-only bootstrap。

### 备用 CLI

若 Web UI 无法加载，可在第二个终端中设置相同的 secret 根路径和成员 proof 路径，使用原始 CLI
定位问题。CLI 仍走严格 proof 登录，不提供快速登录或供应商后台；首次运行仍须先由丈夫/admin 在
Web UI 配置并选择 provider：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
export PA_LOCAL_REAL_TEXT_ALPHA_PROOF_FILE='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-proofs/husband.proof'
npm run alpha:ask
```

CLI 会互动读取一行文字，因此输入不会进入命令行历史；成功后只在当前终端显示回复。继续
输入下一行即可在同一会话问下一轮，直接回车则关闭客户端。CLI 关闭后会丢失本地会话，不能用同一
proof 重新登录；所以不要为了“先试一下”而消费仍要用于严格认证测试的 proof。

当前 `alpha:ask` 不接入 Web 持久对话工作区，也不提供跨进程对话恢复、历史查看、反馈、单对话删除、
同意撤回或保留状态的操作界面。

## 7. 停止与当前限制

在服务终端按 `Ctrl+C`。这会停止 API 和 provider 新请求，但**不会删除数据库、runtime secret、
proof 文件、provider vault、已保存的宝宝基础档案、ASQ-3/健康体检报告及原件或持久对话**。
如果本轮启动了 Docling，再从仓库根目录运行 `npm run alpha:docling:down` 停止固定 sidecar；它只移除
该 Compose 的容器/网络，不删除任何宿主报告或 Alpha 数据。不要停止占用宿主 `5001` 的无关用户进程。

当前切片已经提供活动数据库中的单对话删除，但尚未实现 OpenSpec 中的自动短保留、同意撤回、家庭级
physical purge、存储介质/WAL/备份擦除证明、readiness record 和受支持的 Alpha teardown。所以：

- 不要把“运行成功”记为真实数据发布门槛完成；
- 不要把单对话删除提示当成全系统数据销毁证明，也不要输入你无法承担在 WAL、快照或备份中继续保留
  的内容；
- ASQ-3 和健康体检的“放弃草稿”和“停用报告”都是停止当前展示/使用的生命周期动作，不是物理删除；报告与原件
  仍留在历史中并可下载，直到后续家庭级清除能力完成；
- 如果决定结束试验，先停止服务，再由可信操作者仅针对专用的 `parenting_alpha_v1`、四个
  `parenting_alpha_*_v1` role、两个 bootstrap 私有目录和相邻 provider vault 执行经复核的手工处置；
  严禁把 `parenting` 或其卷作为目标。

本手册不提供破坏性删除命令；专用、可验证的 teardown/purge 是下一阶段产品工作，不应靠复制
一条泛化 shell 命令来替代。

## 故障时的固定检查顺序

- `alpha:bootstrap` 失败：先检查 PostgreSQL 是否只在 `127.0.0.1:5432` 可达、管理员是否为本地
  superuser、目标 database/roles 是否已存在，以及两个路径是否为全新的绝对 sibling 路径。
- `alpha:upgrade` 失败：确认已经停止 `alpha:web`，管理员 DSN 与 secret root 指向同一次 Alpha，且
  migration ledger 恰好停在 `0003` 到 `0009` 的完整前缀。不要手改账本、跳过 checksum/catalog 检查或
  重跑 fresh-only bootstrap。
- `alpha:doctor` 失败：按输出的固定错误码检查 Node/npm、secret root、PostgreSQL、私有目录权限或
  `3444` 端口；命令不会显示出错的 secret 值，也不要求 provider Key。
- `alpha:web:up` / `alpha:web` 失败：先运行 `alpha:web:status`。若显示非后台管理，回到原前台终端按
  `Ctrl+C`，不要让管理命令误杀它；若显示状态冲突，人工核对 PID/命令，脚本不会强制终止。再运行
  `alpha:doctor`；若 doctor 通过仍启动失败，查看 `alpha:web:logs` 和构建输出，不要绕过 wrapper
  手工拼接一个较宽松的运行环境。
- 首页直接显示 `{"code":"forbidden","message":"Request forbidden"}`：确认打开的是不带 query 的精确
  `https://127.0.0.1:3444/`，然后重新加载。正常浏览器地址栏以及 IDE/聊天链接的顶层导航均受支持；
  iframe、跨站脚本/样式和跨站 API 请求按设计仍会返回 403。
- 快速登录不可用：确认使用 `npm run alpha:web` 而非原始 `alpha:start`，地址严格为
  `https://127.0.0.1:3444`，并确认页面的登录能力探测成功。不要把 quick-login flag 接入其他
  composition 或放宽 host/port；若成员已 revoked 或家庭进入 deleting/stopped，登录按设计失败。
- `alpha:proof:reissue` 失败：它不影响正常快速登录。仅在验证严格入口或 CLI 时，确认成员参数严格为
  `husband` 或 `wife`、三个离线路径/DSN 与本次 bootstrap 一致，并确认该成员没有仍未消费且未过期的
  proof；不要打印 proof 或重跑 bootstrap。
- provider 设置读取或保存失败：保持聊天禁用，确认使用丈夫/admin 会话、同源页面和当前 CSRF，且
  provider vault 是当前 macOS 用户所有的普通文件/目录；不要放宽权限、打印 vault 或复制 Key 排查。
- 宝宝基础资料保存、放弃或停用失败：确认仍在有效会话中、日期没有晚于今天、字段未超限，并重新载入
  页面取得当前 version 后再明确操作；不要用重复提交绕过版本冲突。确认和停用只对妻子身份开放，
  保存、放弃、确认与停用本身都不会调用 provider。
- ASQ-3 报告保存失败：检查原件不超过 8 MiB，且确实为文件名、类型和签名相符的 PDF、JPG/JPEG 或
  PNG；确认阶段、日期、五领域分数与报告区间都已填写，备注未超过 2000 个 UTF-8 字节，并勾选逐项
  核对。不要把改扩展名当作格式转换；OCR 预填不替代人工核对。
- ASQ-3 OCR 不可用：先确认页面显示的有效引擎与所选文件类型。基础本地模式仅在 macOS 上支持 JPG/PNG
  和最多 20 页 PDF，首次调用可能需要较长时间初始化 Vision；失败后仍可完整手工录入，不会自动改用
  云服务。本地 Docling 支持产品限制内的 PDF/JPG/PNG，必须先让 pinned sidecar canary 成功；其失败只
  回退上述 Vision。legacy 阿里云 OCR 模式只支持 JPG/PNG；独立 Qwen 文档解析支持受限 JPG/PNG 和 PDF，
  两者都要求各自的配置/批准和每次确认；不要用改扩展名绕过媒体校验。
- ASQ-3 模型理解不可用：确认丈夫/admin 已保存并明确选择一个 provider，且该配置仍为已批准处理家庭
  数据；重新点击时逐次确认有界 OCR 文字将离开本机。超时、拒绝或结构化结果无效时，页面只采用本次
  已有的确定性 OCR 建议并保留手工值，不会自动换模型或发起修复调用。若资料类型显示“未知”，当前
  不会预填或存储该文件；体检报告应切换到独立“健康体检”页签及其 schema 表单。
- Qwen 文档解析不可用：先在 ASQ-3 表单内、OCR 辅助卡片之前查看仍然可见的 Qwen 选项及其不可用原因；确认使用
  的是不超过 7 MiB 的真实 JPG/JPEG/PNG 或不超过 8 MiB 的真实 PDF，丈夫/admin 已保存并批准有效 Qwen Key（Workspace 可选）、
  在“资料解析方式”中选择 `qwen_ocr`，且本次点击后同意原件外发。保存 Key 不会自动选择，妻
  子看到的是只读状态。超限文件和取消同意都不会上传；页数超过 Qwen 非 `document_parsing` KIE
  上限的 PDF 可能由上游拒绝后回退。若页面显示“Qwen3.5-OCR 未完成 · … · 已自动回退本地 OCR”，请按
  本机 OCR 建议继续核对，不要把它当成 Qwen 成功；页面会同时显示认证、限流/额度、超时、请求拒绝、结构无效、配置、
  文件限制或服务不可用等固定原因。若显示“云端返回内容不符合结构要求”，说明 Key/endpoint 可能已经
  可用，但本次 response envelope 或 `kv_result` 未通过本地合同；它不同于认证失败。单个字段无法
  规范化时只留空该字段，不会拖垮其他有效字段。任何失败都不会改投其他云或自动调用聊天 provider。
- Docling up/doctor/canary 不可用：先确认 Docker Desktop 正常，再运行
  `npm run alpha:docling:up`，不要手工启动另一版本。宿主只应监听 `127.0.0.1:5002`，容器内部仍为
  `5001`；选择 `5002` 是为了避开本机已有的其他 `5001` 服务，不要停止或覆盖那个无关进程。
  `LOCAL_DOCLING_START_FAILED` 表示固定 Compose/镜像/容器 health 启动失败，
  `LOCAL_DOCLING_UNAVAILABLE` 表示宿主 `/ready` 未就绪，`LOCAL_DOCLING_CANARY_FAILED` 表示 health
  成功但内存合成转换未通过。此时不要用真实报告，先查看 sidecar 日志并检查其中是否意外记录正文；
  日志可能含上游诊断，不要未经检查贴到 issue。当前专用 bridge 不是 outbound firewall，不要修改
  fixed Compose 去启用 remote service/plugin/custom model。
- Docling Web 识别回退：先确认丈夫/admin 已在 ASQ-3 表单选择并“应用解析方式”，页面显示的是
  `docling_local`，并让 `npm run alpha:docling:canary` 成功。若页面显示“本地 Docling 未完成 · … · 已自动
  回退基础本地 OCR”，本轮 Docling 并未成功；按固定的服务不可用、超时、文件限制或结构无效原因排查，
  不要把 fallback 当成 Docling 质量结果。服务端不会把原件改发云端，手工字段也不会被覆盖。
- Docling inspect 不可用：它只用于明确非个人合成文件；
  `LOCAL_DOCLING_SOURCE_INVALID` 表示路径、扩展名、文件类型或 20 MiB provider 上限不满足，
  `LOCAL_DOCLING_CONVERSION_FAILED` 表示转换或严格 RawDocument 校验失败。真实报告请从 Web UI 测试，
  不要用 inspect 绕过类型判断、字段预填和人工核对。测试结束运行 `npm run alpha:docling:down`；该命令
  不删除宿主文件。
- ASQ-3 确认、编辑、放弃或停用失败：先“重新载入报告”取得最新状态和版本；只有妻子能确认或停用，夫妻
  任一方都能放弃草稿。原件下载失败时先确认会话仍有效并重新载入列表，不要把退出登录或清空页面当成
  原件已删除。
- 健康体检保存失败：确认体检日期不晚于今天、复查日期不早于体检日期，月龄、身高、体重、可选头围/
  出牙数均在页面范围内，原件不超过 8 MiB 且类型/签名一致，并勾选逐项核对。OCR 成功不等于已保存。
  编辑、确认、放弃或停用出现冲突时先“重新载入体检报告”；只有妻子能确认或停用，夫妻任一方都能
  编辑或放弃草稿。停用后记录仍在历史中，但不会进入测量表或新的模型请求。
- 合成连接测试失败：只核对所选 provider 的账户、model、Qwen workspace（若使用）及网络可达性；
  测试使用完整 Alpha 响应形状，因此“返回内容不符合当前模型的结构化输出契约”也会在这里暴露。
  失败不会自动尝试另一家。若要切换，必须显式选择另一份已经人工复核的配置。
- 对话出现 provider fallback：按页面固定提示处理；认证失败时重新保存 Key/核对模型权限，限流时检查
  额度，超时时稍后重试，结构化响应无效时重新发送或显式切换 provider。页面只显示分类，不包含供应商
  原始错误正文。MiniMax M3 的当前 Chat 路径没有协议级 JSON Schema 保证；服务已固定低随机性、完整
  输出示例和单响应 wrapper 规范化。对可由提示修复的 JSON/Schema 格式错误会在同一 MiniMax、同一
  输入和同一总超时内自动补发一次；被拒正文不会再次发送。第二次仍有缺失/额外字段时会按设计回退，
  不再补发，也不会切换供应商。
- 对话列表或详情读取失败：不要把失败页面当成空历史；使用左侧“刷新”重读。既有对话显示“原会话模型
  当前不可用”时，恢复其固定 provider/model 配置，或新建对话使用当前选择，不要通过切换全局选择来
  推断旧对话已经换模型。
- 单对话删除失败：页面仍保留当前对话时，先刷新列表核对服务端状态再重试；不要把清空页面、退出登录
  或 household stop-use 当成删除成功。
- `alpha:ask` 失败：检查 HTTPS 进程仍在运行、路径为绝对路径、目录权限为 `0700`、文件为
  同一用户所有的单硬链普通文件且权限为 `0400`/`0600`，以及 proof 是否已使用或过期。

公开错误故意只提供固定错误码。排查时不要打印 DSN、API key、proof、家庭文字、provider
请求/响应或密文。
