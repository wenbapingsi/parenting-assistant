# 本地真实文字 Alpha 手册

更新日期：2026-11-29

适用范围：单机、单家庭、两位成年成员、受监督的本地文字 Alpha

运行状态：**可用 fresh-only bootstrap、无 Key 启动、本地快速登录、供应商后台、identity-only 宝宝基本资料、
统一资料导入、ASQ-3 原件/可修订草稿/不可变修正版/差异复核/基础本机 OCR/本机 Docling/语义字段建议/独立 Qwen 文档解析、
`child-health-exam/v1` 体检报告预填/加密草稿/确认/修正版/历史/受限单报告永久删除/current-only 最小回答投影、单报告对话、持久对话 Web UI、
四来源最小持久审核收件箱与逐成员单项已读、
本地 AnythingLLM（ARM64 默认）/RAGFlow 私有配置、合成连接测试、只读检索预览与会话知识增强、
统一 Node.js 24 测试栈启停、WebUI 组件就绪状态、前台/后台服务管理和备用 CLI；始终
`productionReady=false`**

## 在同一台服务器上重新部署 Web

适用于已经保存供应商设置的单家庭 Web 安装，使用 Node 24.18.0、`local_admin`，运行进程可访问原有数据库、密钥组、凭据及原件存储。首次安装仍按原流程在 Web 配置供应商并上传资料。

1. 在旧实例上用原账号确认已保存的报告可下载、供应商配置可用。给运维 shell 显式设置该实例的 `PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT`，沿用相同的域名、数据库与存储配置。保持旧 Web 运行也能登记。
2. 在这套已核实的环境运行下列命令。把输出的一整行作为 `PA_REDEPLOYMENT_BINDING` 保存在独立于应用工作目录的私有部署配置中。这是本机部署的核对值，登记时应保留原来的运行目录与数据。

   ```sh
   npm run --silent web:redeployment -- capture
   ```

3. 停止旧 Web，替换程序，挂回原有数据并加载上述配置。在进程管理器中用以下命令启动替代实例。它要求显式提供原来的绑定；仅在核对完成后监听 HTTPS。

   ```sh
   npm run --silent web:redeployment -- start-existing
   ```

4. 通过原来的 HTTPS 域名用通行密钥登录，打开原来的报告并下载原件。管理员可在供应商页面运行已授权的连接测试；再保存一条新记录并重新打开。同机验收使用合成凭据与模拟供应商。

| 启动诊断                                                                     | 检查内容                                                                                           |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `PA_REDEPLOYMENT_BINDING_REQUIRED` 或 `PA_REDEPLOYMENT_BINDING_MISMATCH`     | 从原部署配置取回完整登记值。                                                                       |
| `PA_REDEPLOYMENT_DATABASE_MISMATCH`                                          | 核对数据库、业务模式、原家庭记录和运行账号。相同库名可以指向另一套数据。                           |
| `PA_REDEPLOYMENT_KEYS_MISMATCH`                                              | 挂回原私有密钥材料，包括历史解密密钥。                                                             |
| `PA_REDEPLOYMENT_AUTH_MISMATCH`                                              | 检查原有 HTTPS 公网域名、通行密钥 RP ID、登录方式及签名密钥。                                      |
| `PA_REDEPLOYMENT_ORIGINALS_MISMATCH`                                         | 核对报告原件存储模式、挂载及对象命名空间。                                                         |
| `PA_REDEPLOYMENT_PROVIDERS_MISMATCH` 或 `PA_REDEPLOYMENT_KNOWLEDGE_MISMATCH` | 核对原凭据目录和文件、知识目录及对象子目录；使用 PostgreSQL 知识目录时核对目录标识和私有读取服务。 |

运维入口会先检查私有密钥目录、TLS 与数据库连接。如果这些配置无法加载，先按对应的启动错误恢复配置。缺少存储或凭据时先恢复原绑定，再重试。日常录入和修改使用原挂载继续工作。计划更换持久卷或轮换部署密钥时，先独立核验新旧数据和原件可读，再在可信配置中更新登记值。直接在报错的替代实例上重新登记会失去原来的比较依据。此检查验证部署所连接的存储；单个文件的完整性仍由下载、备份与恢复校验负责。计划搬到新服务器时，请使用[跨服务器搬迁步骤](planned-cloud-host-transfer.md)。

已配置报告直传服务时，可以在 WebUI 的 ASQ-3 或体检录入页上传一份文件并离开页面，稍后回来核对候选、保存草稿。[测试步骤与后台服务配置](report-upload-intake.md)

## 最短启动路径

默认本机入口的操作如下。需要用指定的 HTTPS 域名测试时，请先阅读[配置家庭网页域名](#配置家庭网页域名)，确认两位成员的领取或找回方式。

在仓库根目录启动 Docker Desktop 后，执行：

```bash
npm run alpha:stack:up
```

命令固定使用项目已安装的 Node.js 24.18.0，依次确保 AnythingLLM、Docling 和受管理 Alpha Web
就绪，最后输出三个固定本机地址。首次拉取镜像或加载 Docling 模型可能较慢；命令不会改用云 OCR，
也不会自动完成 AnythingLLM 的首次管理员、Workspace、API Key 和公开知识资料配置。打开
`https://127.0.0.1:3444` 并登录后，“本地测试环境”会显示三项实时状态：Alpha Web 是核心服务，
AnythingLLM 和 Docling 是可选能力；后两项不可用不会阻止不依赖它们的基础对话与手工资料维护。

统一状态、严格诊断、重启和停止分别使用：

```bash
npm run alpha:stack:status
npm run alpha:stack:doctor
npm run alpha:stack:restart
npm run alpha:stack:stop
```

`status` 即使发现不可用组件也会完整列出三项；`doctor` 只有三项全部 ready 才成功。`restart` 幂等确保
两个可选依赖运行，只重启受管理 Alpha Web。`stop` 按 Alpha Web → Docling → AnythingLLM 顺序逐项
尝试；某项失败不会跳过后续停止，但命令会返回非零。停止不会删除 Alpha 数据库、AnythingLLM
`.local/anythingllm` 资料、provider vault、私有 runtime bundle 或日志。

如果启动返回 `ALPHA_TLS_CERTIFICATE_INVALID`，说明固定 `127.0.0.1` 本地 HTTPS 证书已过期或不足
一小时有效期。确认 Alpha Web 已停止后运行：

```bash
npm run alpha:tls:renew
npm run alpha:stack:up
```

续签命令只在证书不足七天有效期时生成新的 365 天 loopback certificate/key；它不需要管理员数据库
DSN，不改变数据库、proof、PAF2/session/request key、provider vault 或家庭资料。生成或替换验证失败时
会恢复旧 pair。浏览器可能再次要求确认新的本地自签名证书。

端点 ready 只证明组件可达，不代表真实资料识别质量、模型 Key、知识内容或阶段验收已经通过。C2.5
退出仍需人工完成以下矩阵并记录结果：

1. 一份真实 ASQ-3：正确路由、逐项证据可核对、人工修正后保存/确认、会话能读取明确绑定版本。
2. 一份真实健康体检：正确路由、关键测量值可核对、保存/确认后普通发育问题能读取最新最小投影。
3. 一份无关 PDF/图片：自动分类保持 `unknown`，不自动预填或保存到任一业务 Schema。
4. 一份公开或获授权知识资料：AnythingLLM 预览可召回，新对话显示确定性“参考知识库”来源，刷新后
   仍可回放；停止知识引擎后聊天继续并明确显示检索不可用。

## 现在能做什么

这条独立入口会创建 `parenting_alpha_v1` 空数据库和两位成年成员，为严格登录测试给每人生成一份
单次 proof，然后在 `https://127.0.0.1:3444` 提供文字问答。输入先经本地
safety，普通非医疗文字才会发给后台明确选择且完成审批的 MiniMax、Qwen、GLM 或 Kimi；OpenAI 在
Alpha.2 中保持失败关闭，不会收到家庭资料。回复通过严格结构和本地二次 safety 后，以 PAF2 加密形式
存入该成员的私有对话。

当前 Web UI 由同一个 loopback HTTPS 进程在固定地址提供。正常使用 `alpha:web` 时，用户直接选择
“以丈夫身份进入”或“以妻子身份进入”建立十分钟短会话，即可管理或查看供应商并测试聊天；不再要求导入 proof。
页面会列出当前成员最近 20 个持久对话，刷新后恢复最近一个；每个新对话固定首轮使用的
provider/model，后续最多携带同一对话、同一 provider/model 的 4 个既有 provider turn。页面把回复
原始来源与 `replayed` 重放状态分开显示，并提供固定赞踩反馈、撤回和单对话删除。服务可以在没有任何
provider Key 时启动；未配置并选择供应商前，新对话发送保持禁用。proof 导入保留在页面高级入口中，
CLI 仍保留为故障排查入口。

页面把宝宝稳定身份与阶段记录分为两个模块：`#/child/basic`“基础资料”维护昵称/出生日期，
`#/child/journal`“成长日志”维护带观察日期的兴趣/作息。空家庭首次保存基础资料时会立即形成只含昵称与
出生日期的加密 identity-only v3 revision，并由任一监护人确认；不再暂存在页面内存，也不要求先提交第一条
成长日志。资料确认后，所有新成长日志使用独立加密记录：主监护人、辅助监护人和照护者都能新增、编辑，两位监护人都可删除。归档和恢复由主监护人执行。页面默认列出活动日志，可按状态、起止日期筛选并稳定分页；
最近 10 个旧 profile observations 中，只有当前确认或带明确历史确认来源的记录会在“旧版阶段记录
（只读）”兼容区展示；无法区分旧草稿的 `legacy_superseded` 不会作为事实展示。主监护人可纠正昵称和生日，两位监护人均可停用已确认的基础资料。
E1.3 只在明确询问兴趣、偏好、作息、睡眠或成长日志历史时读取原生日志：“上次”最多一条，
“最近/变化”最多五条活动记录；普通咨询、写操作、健康/发育判断、ASQ/体检、玩具/图书和推荐问题保持
零读取。命中后模型只接收观察日期、兴趣与作息，旧 profile 的阶段兴趣/作息不会同时发送。逐 turn 的
精确 journal ID/version/date 和有界显示摘要加密保存；无匹配或读取故障不调用模型/知识库。出生日期只在
本机用于校验日志日期和计算月龄，不会发送给模型。

登录后的“工作台”会从服务端读取持久“审核收件箱”。它首批只对账基础资料、ASQ-3、体检和知识资料，
每页最多返回当前账号可见的 50 个 open 项；存在更多项时使用“加载更多”，后续页失败不会清掉已经显示
的事项，数量也只标成“已加载”。任务只显示固定业务类型和动作，不复制昵称、标题、报告字段、
原件、文件名、OCR 或 AnythingLLM 坐标。单项“标记已读”只影响当前账号的展示，任务仍需回到原业务
模块处理，来源域才是内容、权限和完成状态的权威。部分来源读取失败时页面会显示“当前列表不是完整最新
状态，缺失来源不按 0 计算”；失败来源此前仍 open 的引用不会被误关，点击后以来源当前状态为准。刷新、
查看和已读都不会调用模型、OCR、Docling 或知识引擎，也没有批量确认。
ASQ-3、健康体检和知识资料模块仍默认先显示已保存列表，只有显式进入“导入 / 新增”或“上传 / 新增”
视图后才显示文件和录入表单。

`#/lab` 的 UI-C1 首个质量切片、脱敏证据格式和 Alpha.2 真实数据矩阵单独维护在
[本地 Alpha.2 真实数据验收与质量实验室手册](local-alpha-quality-lab-attended.md)。该入口的页面内运行
记录刷新即清除；一条已保存会话只能按当前成员 exact request 坐标读取删减诊断投影。快照允许对固定
loopback AnythingLLM/Docling 做无凭据 readiness GET，但运行详情不探测，二者均不得执行生成、解析、
检索或正式资料 mutation。AnythingLLM configured/ready 只证明固定本机连接器可达；页面必须显示下游
embedding/LLM 外发“未观测”，不能声称资料不会离开设备。浏览器 E2E 与版本化质量评测仍是后续阶段，
不能从 UI-C1 自动化提前推断。UI-C1 的页面内逐操作记录当前仅覆盖质量快照、手工组件刷新、供应商合成
连接测试和知识检索预览；OCR/Docling 文档预览、照片识别与目录查询的终态仍以各自业务页为准。每次进入
实验室都会刷新并显示快照检查时间，组件卡片复用同一快照，不会自动重复调用旧组件状态接口；旧刷新按钮
仍是显式动作。会话 provider/model 来自不可变会话绑定，匹配的 turn metadata 只补充模型版本和模型调用
指标；本地 policy/safety 回答显示为跳过模型调用。解析器的配置可用性与运行时 readiness 分开：本机
pipeline 不需要独立 runtime，Docling 取本次固定 probe，Qwen 云运行时保持“未观测”。

同一宝宝资料区还提供“ASQ-3 评测”页签。每次评测都可以附带一份不超过 8 MiB 的 PDF、JPG 或 PNG
原件。用户明确点击“识别、理解并预填”后，可以使用开发机显式开启的 macOS Vision 在本机生成有界 OCR 文字；
也可以选择本机 Docling，把原件的版面、表格、文字先规范化为 `RawDocument v1`，再进入同一套确定性
ASQ 映射。两条本机路径都只在用户另行逐次同意识别文字外发后，才由当前所选生成模型完成语义匹配。
也可以把一张符合页面限制的 JPG/PNG 或 PDF 原件逐次同意发送给独立
选择的 Qwen3.5-OCR 文档解析器，直接利用表格布局抽取字段。Qwen 解析失败时仅在开发机已启用 Vision 的条件下回退本机几何感知 OCR，不会
转发另一家云服务或自动调用聊天模型。代码只会把已验证的 ASQ-3 结果
路由到既有草稿表单；模型不能保存、评分或确认，录入人仍须逐项对照原件。语义分析不可用、失败或结果
无效时，页面保留确定性 OCR 规则建议与手工录入。家庭成员均可保存和修订草稿，主监护人可丢弃已保存的草稿。任一监护人均可确认或停用；已确认报告按评测日期进入阶段 × 五领域成长矩阵，同一阶段的复测保留为独立报告。原件和结构化
结果由本机后端加密写入专用 Alpha PostgreSQL，不写入浏览器持久存储。新对话可明确选择一份已确认
报告；对话模型只收到阶段、日期和五领域已核对结果，不收到原件、文件名、备注或 OCR 证据。

宝宝资料区另有“健康体检”页签。它注册了独立的 `child-health-exam/v1` Business Schema，可以从一份
不超过 8 MiB 的 PDF、JPG 或 PNG 中临时建议体检日期、体检月龄、身高/身长、体重、头围、出牙数、
报告打印的检查结论和复查日期。可逐次选择本机 Docling 或基础本机 OCR；本机识别后，如果当前模型
可用，页面会另行询问是否允许把有界识别文字发给该模型做近义字段匹配，原件不会因此发给模型。
识别阶段**只在当前页面预填空字段**，重置、刷新、退出或切换账号会丢弃未保存预览。用户逐项对照
原件并明确保存后，成员可编辑已存草稿，主监护人可丢弃草稿，两位监护人都可确认或停用报告，页面显示历史与已确认测量记录。未来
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

### 阶段 C1/C2/C3.1/C3.1B：发布、维护受管知识资料并测试知识增强会话

C1 不自研文档切分、embedding 和索引工作台。默认使用可直接运行在 ARM64 Mac 上的 AnythingLLM
及其内置 LanceDB；已实现的 RAGFlow adapter 继续作为高级选项。C2 在同一 adapter 上增加受控会话
检索：只有通过本地安全、权限和策略门禁、确实需要大模型生成的请求才检索；每轮最多投影 4 个片段，
4 秒超时，单片段最多 1,500 字符、总正文最多 5,000 字符。片段被明确标记为不可信参考材料，不能
覆盖宝宝结构化事实、安全规则或权限，也不能触发写入。WebUI 检索预览仍不持久化；会话只把本地生成
的来源名称和匹配度附注随现有回复加密保存，不单独保存片段正文。

C3.1 在产品侧增加公开知识资料目录。PDF、Markdown 或纯文本原件先作为不可变草稿保存在 Alpha 私有
目录；只有丈夫/admin 逐份确认后，才会通过 AnythingLLM 官方上传 API 加入当前 Workspace。同一
`sourceKey` 的新版本发布成功后，旧发布版本保留但标记为 `superseded`。首份受管资料发布后，检索
预览和会话只采用目录中当前 `published` 版本，AnythingLLM UI 中手工上传的资料和已替代版本都会被
过滤。C3.1B 把目录从 v1 原子升级为 v2：既有 published/superseded 映射会直接开启治理；首次发布后
首次发布在本地 revision 与 Workspace 只读预检通过后、任何远端写入前保存 `publish_pending` fence 并让
`governanceEnabled` 永久保持；即使撤回最后一份 current，新预览与新会话也只返回零个受管候选，
不会退回采用 AnythingLLM 手工/未知文档。既有 turn
保存的来源不追溯改写。这个白名单不等于页码/表号级 citation，也不等于数值计算器；这些属于 C3.2。

AnythingLLM 与 `alpha:web` 仍是数据和 lifecycle 相互独立的组件；统一 stack 命令只是按顺序调用各自
既有入口。需要单独准备或排查 AnythingLLM 时执行：

```bash
npm run alpha:anythingllm:up
```

命令使用官方多架构镜像的固定 digest，默认发布到 `http://127.0.0.1:3001`。首次下载可能较慢；成功后在
该地址完成 AnythingLLM 初始化。正常停止、查看状态、诊断和日志分别使用：

```bash
npm run alpha:anythingllm:down
npm run alpha:anythingllm:status
npm run alpha:anythingllm:doctor
npm run alpha:anythingllm:logs
```

`down` 不删除 `.local/anythingllm` 中的配置和资料。若要清除它们，必须由操作者另行做明确的备份与
删除决定；仓库命令不会自动清理。

默认使用可维护的文件目录。已经把参考资料导入 PostgreSQL 的测试环境，可以通过同一页面核对版本、原件和会话引用。[切换知识目录的测试步骤](knowledge-catalog-transfer.md#在测试-web-切换读取来源)

建议使用以下测试流程：

1. 打开本部署的 AnythingLLM 地址（默认 `http://127.0.0.1:3001`），完成 AnythingLLM 首次初始化并创建一个专用 Workspace，例如
   `parenting-standards`。在设置中启用 Developer API、生成 API Key，同时记下浏览器 URL 中的
   Workspace Slug；需要的是 slug，不是显示名称。受管资料应从 Alpha WebUI 上传，不再建议先在
   AnythingLLM UI 手工上传。会话检索词可能含宝宝信息；优先使用本地 embedding。若另行选择云端
   embedding/reranker，必须先确认该服务获准处理这类检索问题。
2. 启动或重启 `alpha:web`，打开 `https://127.0.0.1:3444`，以丈夫/admin 登录并滚动到“知识库 C2”。
   保持“AnythingLLM”，输入 API Key 与 Workspace Slug，确认资料边界后保存。Key 只发送到本机后端
   私有 vault，保存后输入框清空且服务端不回显。若只是修正当前引擎的 Slug，可把 Key 留空后保存，
   后端会保留原 Key；切换引擎时仍必须输入新 Key。
3. 点击“合成连接测试”。它只发送固定合成检索词，不读取聊天或家庭资料；成功只表示 Key 与
   Workspace 可以检索，不表示资料可信或已审核。
4. 进入“知识资料目录 C3.1”时先确认默认显示已保存资料列表，再显式点击“上传 / 新增资料”。选择公开
   或明确获授权的 PDF、Markdown 或纯文本原件，填写稳定资料标识、
   类型、标题、版本和发布机构。勾选公开资料确认后，页面会自动尝试识别并只预填当前空字段；也可
   点击“识别并预填资料信息”重试。PDF 元数据默认只由本机 Docling 解析前 4 页并关闭表格结构模型，
   完整原件仍会在另一次保存/发布动作中使用；Markdown/TXT 在本机读取。只有另行
   勾选模型辅助后，最多 160 条、30,000 字符的有界提取文字才会发送给当前模型，原件不会因此发送给
   模型。PDF 的 Docling 解析最长 90 秒，可选模型分析最长 25 秒，整个服务端操作最长 125 秒，页面在
   155 秒兜底；这条文档长任务不会再被普通 API 的 30 秒期限提前取消。必须对照原件检查建议值。测试
   《7 岁以下儿童生长标准》时，建议把资料标识设为
   `ws-t-423`，文号设为 `WS/T 423—2022`，并填写官方来源 URL。勾选“只包含公开/获授权资料”后保存
   草稿。确认页面显示“待审核”，且 AnythingLLM 尚未收到该原件。
5. 在对应草稿卡片点击“审核并发布到 AnythingLLM”，再次确认。成功后状态应为“已发布”，页面应
   显示发布目录白名单已启用。若同一 `sourceKey` 再发布一个不同版本，旧版本应变为“已替代”。发布
   Workspace 只读预检失败时草稿仍是普通草稿，可修正目标或删除；预检通过后页面可能显示“发布结果待
   确认”，该记录不可删除或切换目标，只能按固定身份安全重试。重试先复用与该产品版本唯一匹配的现有
   受管文档；已挂载时不会再次更新 embeddings，未挂载时才挂载，避免重复向量化。
6. 在“检索预览”输入公开知识问题，例如“20 月龄女童身高应参考哪个年龄组和表格？”。页面显示最多
   6 个已发布资料片段及相似度；手工上传但未纳入目录的文档不得再出现。退出、切换账号或刷新会清除
   当前预览。
7. 新建一个对话，询问与已发布公开资料直接相关的问题。模型回答成功时，回复末尾应出现由本地代码
   生成的“参考知识库”，列出本轮实际召回的最多 4 个资料名称和匹配度；刷新页面后该附注仍可回放。
   模型正文里自称的来源不算系统证据，应以这个确定性附注为准。
8. 再用一个明显无关的问题验证“本次未检索到匹配的公共资料”。停止 AnythingLLM 后重试，应在聊天
   模型本身可用的前提下继续得到回答，并显示“本次检索不可用，回答未使用知识库资料”；检索故障不
   会自动切换另一知识引擎。
9. 输入急症、诊断、处方或剂量请求，确认它仍由本地安全规则直接处理，不调用知识引擎，也不显示知识
   来源附注。宝宝体检、ASQ、档案和家庭笔记始终由产品数据库管理，不会同步到 AnythingLLM/RAGFlow。

如需继续测试 RAGFlow，在同一面板切换为“RAGFlow（高级）”，提交 API Key 与 32 位小写十六进制
Dataset ID；适配器默认连接 `http://127.0.0.1:9380`。C3.1 草稿仍可保存，但产品侧发布只支持
AnythingLLM；RAGFlow 文档仍需在其自身系统管理。应用不会在失败时自动切换引擎，也不会迁移两边的
文档或索引。RAGFlow 官方栈资源较重且当前没有官方 ARM64 镜像，Apple Silicon 不再把它作为默认路径。

若认证失败，检查 Key 是否能访问当前 Workspace/Dataset；若上游错误或超时，先运行 doctor/status
并检查相应引擎。AnythingLLM 和 RAGFlow 都是独立数据系统，现有家庭级删除流程不会清除其中的资料；
因此 C1/C2/C3.1 只允许上传公开或明确获授权的知识资料，严禁放入家庭私有资料。C3.1 已补本机来源/
不可变版本/审核发布目录、AnythingLLM 映射和当前发布版本白名单；C3.1B 再补管理员控制的草稿删除、
发布版撤回与精确外部清理、同步检查和当前版重建。它不会清理无法唯一映射的手工文档、历史孤儿、备份、
快照、既有下载或 RAGFlow，也没有后台自动对账队列。C3.2 仍需补页码/表号级 citation 回查、标准数值的
确定性计算和检索评测，之后才能把模型回答中的具体结论视为可复核的知识应用。

若发布提示“发布目标不可用”，先在 AnythingLLM 的浏览器 URL 或 Developer API 中复制真实
Workspace Slug；不要填写工作区显示名称。回到“知识库 C2”，保持当前引擎、Key 留空，只修改 Slug 并
保存，然后执行“合成连接测试”。通过后重新点击发布即可；即使上一次已经完成文档解析，系统也会复用
精确匹配的受管文档并只补做 Workspace 挂载。若检测到多个同版本候选，系统失败关闭，需要先在
AnythingLLM 人工核对，而不会猜测或删除文档。

若发布已成功但旧服务的检索预览提示“供应商返回无效响应”，执行 `npm run alpha:web:restart` 后刷新；
当前 adapter 已兼容固定 AnythingLLM 在有效 title 旁返回空 `chunkSource` 的响应，但仍拒绝完全没有文档
身份的候选。

若保存草稿提示“相同资料标识和版本已经存在”，先查看下方目录卡片：同一个 `sourceKey +
versionLabel` 是不可变版本的唯一键，已存在的待审核、已发布或已替代版本都无需再次保存。上传同一资料的
新版时保留资料标识，例如 `ws-t-423`，只把版本改为新版本年份或正式版本号；不要为了绕过重复校验随意
创建新的资料标识。

#### C3.1B 生命周期 UI 验收与失败恢复

该流程包含永久删除，**不要拿现有真实且唯一的知识资料做破坏性 canary**。请新建一份不含家庭信息的
合成资料和至少一个合成新版本，专门用于 publish→retrieve→check→rebuild→withdraw→retry 验收。不要
依赖备份来“试试看”；目录清理和 AnythingLLM 清理都不等于备份、快照、WAL 或既有下载已擦除。

1. 用丈夫/admin 登录。保存合成 draft 后点击“下载原件”核对内容，再点击“永久删除草稿”。确认删除只
   需要 exact revision 和字面确认，AnythingLLM 没有新增/删除请求；同一 `sourceKey + versionLabel`
   可以重新录入。若两个版本引用同一内容对象，先删一个后另一份仍应可下载，最后引用删除后才回收对象。
2. 重新创建并发布合成版本。切换妻子账号，确认能查看目录和下载仍保留的原件，但不能发布、删除、撤回、
   重试、检查或重建；不要把隐藏按钮当权限证据，服务端请求也必须拒绝这些 mutation。
3. 切回管理员，对 current published 点击“检查同步”。正常结果显示“AnythingLLM 同步正常”。如果精确
   远端文档缺失，应显示“外部文档缺失，可重建索引”；点击“重建索引”前再次确认目标，系统只可从大小
   与 SHA-256 均通过的本机原件复用唯一受管文档或重新上传，不得创建产品新版本或修改来源元数据。
4. 对合成 published/superseded 点击“撤回并清理”。本机必须先落为“已撤回”，从此新预览和新会话不能
   再采用它；随后才按保存的 exact Workspace/location/name/title 脱离、全局删除并复查。撤回 current
   不会自动复活旧 superseded。
5. 为失败恢复测试，可在**合成资料**清理前暂时停止 AnythingLLM 或使测试凭据不可用，让记录进入
   `cleanup_pending` / `cleanup_failed`。此时资料已经停止用于回答，但页面不得宣称外部副本已完全删除。
   恢复同一个 AnythingLLM 与原 Workspace 后刷新，点击“重试外部清理”；重试只使用持久化 exact mapping，
   严格复查为 already absent 也可幂等完成。
6. 如果同步检查显示“外部文档映射有歧义”，或看到同名但 title/location 不匹配，停止操作并到
   AnythingLLM 人工核对。产品不会猜选、批量删除、清理手工文档或改写映射。`unavailable` 表示当前无法
   确认，不等于远端已删除；先恢复服务/凭据再重新检查。
7. 撤回最后一份 current 合成资料后，再放一份 AnythingLLM UI 手工文档并执行预览/新会话，确认仍是零
   个受管候选而不是回退 legacy。打开旧对话，确认其已保存来源仍按历史显示，不会改成 successor 或消失。

截至当前，代码、模拟 provider 与自动化合同已经覆盖这些状态，但固定 ARM64 AnythingLLM 镜像上的完整
阶段 3.5 attended canary **尚未执行**。完成上述真实固定镜像流程并记录结果之前，不得把 C3.1B 标为
端到端验收完成，也不得用个人/家庭唯一资料补做这一证据。

若“识别并预填资料信息”在约 30 秒时显示“请求已取消”，说明运行的仍是修复前服务，请执行
`npm run alpha:stack:restart` 后刷新页面。修复后的真正总期限超时会明确显示“资料信息识别超过 125 秒”；
当前大 PDF 已使用前 4 页快速通道；如果它仍超时，可先取消模型辅助重试，或手工填写。若标题/文号不在
前 4 页，相应字段会保持为空，不会创建草稿或改变现有表单。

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

适配器使用部署指定的地址及固定路径 `/v1/convert/file`，默认完整地址为 `http://127.0.0.1:5002/v1/convert/file`，发送固定名
`document.pdf|jpg|png`，请求 Docling JSON、中文 `rapidocr`、accurate table mode、placeholder image
export 和 abort-on-error；不发送用户文件名、远程 URL、数据库坐标或 provider 凭证。底层 provider 最多
接受 20 MiB/100 页和 32 MiB 响应，但当前 ASQ 产品入口仍严格限制原件不超过 8 MiB，且扩展名、声明
MIME 和签名必须一致；preview 使用 90 秒请求期限。source 会跨 browser/Node/Docling 进程，但不离开
这台机器。

Docling 未启动、不支持该文件、超限、超时、返回无效结构或 bridge 校验失败时，如果开发机已启用 Vision，同一次请求可回退一次
基础本地 macOS Vision OCR，并在页面明确显示 `docling_local -> local_pipeline` 和固定安全原因。它不会
把原件改发 Qwen、阿里云或聊天模型，不重试/修复 Docling；请求被取消时也不会再启动 fallback。未启用 Vision 或回退仍失败时，可继续手工录入。

sidecar 使用仓库固定的 Docling Serve CPU `v1.32.0` image digest
`sha256:576fc2074ac77bcfbf3fe27633aa0dd89b452a170b2cd31689c8751e94d60f7a`，默认发布到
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
2. 打开 `https://127.0.0.1:3444`，快速登录任一成员，进入“宝宝资料”→“健康体检”。页面应默认显示
   已保存报告与测量记录；显式点击“导入 / 新增报告”后才显示上传和录入表单。
3. 在导入视图选择一份扩展名、声明 MIME 与实际签名一致的 PDF/JPG/PNG，且不超过 8 MiB。页面会在本机建立原件
   预览；选择文件本身不会解析或保存。也可以跳过识别并手工填写字段，但首次保存仍必须附原件。
4. 在“体检报告解析”选择“本地 Docling”或“基础本地 OCR”，点击“识别、理解并预填”。若页面询问
   是否允许当前模型理解识别文字：确认会把有界文字发给所选 provider；取消则只运行本机规则。
5. 对照原件逐项检查八类字段。系统只填空字段；重复/冲突/越界/缺少直接证据的值保持空白。页面会显示
   `child_health_exam | unknown`、实际 parser、模型是否使用、未识别字段以及 Docling 是否回退本机 OCR。
6. 修正所有字段后勾选“我已逐项对照原件核对”，再点击“保存草稿”。这一步才会把结构化字段和原件
   加密写入本地 PostgreSQL；识别或模型建议不会自动保存。成员均可编辑草稿，主监护人可放弃已保存的草稿。编辑时
   可保留原件，也可以选择新原件重新核对。
7. 切换到另一位监护人，展开同一报告，再次对照原件后点击“确认报告”。确认后报告进入“已确认测量记录”；同日或不同日期报告都保持独立，不会自动合并。
8. 配置并选择真实 generation provider 后发送一个非医疗问题，确认回答旁没有体检徽标，且系统不会
   读取或发送最近体检。再发送“宝宝现在的发育情况如何”或“小蛮上次体检情况是什么”，默认开启的
   本地健康试验应发送最新当前有效的已确认记录的体检日期、月龄、身高、体重及可选头围/出牙数，并显示
   “体检 vN 已带入生成请求”。如果没有该徽标，先确认记录不是仅识别预览或草稿，并使用监护人身份执行
   “确认报告”。原件、文件名、报告结论、复查日期、报告 ID 和草稿/停用记录不会进入 provider context；
   因此助手只能说明结构化测量，不能复述完整体检结论。
9. 不再希望后续请求使用该记录但仍需保留历史时，由任一监护人点击“停用报告”。记录和原件仍作为历史保留，
   但不再进入测量表或新模型请求。若只是不需要继续编辑的未确认草稿，主监护人可使用“放弃草稿”；
   放弃与停用都不是物理删除。
10. 若确认某一份未进入已确认修正链的独立报告是误传、重复或错误宝宝的记录，用主监护人账号在对应卡片
    点击“永久删除”。浏览器会再次
    说明结构化字段和原件都会删除且无法恢复；确认后才发送当前版本与字面永久删除确认。丈夫账号没有
    该权限。尚未链接修正链的草稿、已确认和已停用记录都可删除；陈旧版本会冲突，必须重新载入并再次
    核对目标。已确认 predecessor/successor 链上的任一行及有活动 correction draft 的 parent 都禁止单行
    永久删除；当前没有整链删除，也不会通过删除当前版使旧 predecessor 恢复为事实。成功后
    记录立即退出历史、测量表、原件读取和后续最新体检选择。该动作只删除活动 PostgreSQL 中的一行及
    其加密原件，不证明 WAL、快照、备份、既有下载/导出、旧对话来源或整个家庭已经清除，也不会调用
    AnythingLLM。家庭级清除仍按本手册的数据清除边界处理。

提高识别率时，优先在 `local-document-schema-registry.ts` 中评审并增加真实报告常用的资料标题或字段
别名，再补合成回归；解析器只负责 RawDocument/OCR 证据，Business Schema 才负责字段语义、单位和
范围。无法稳定归一化的新字段应升级 schema 版本，不要让模型临时创造字段或存储位置。

E1.1A 补齐了体检独立单报告删除；E1.1B1 又为新成长日志增加了独立表、生命周期和 Web 维护闭环；E1.3
增加了明确只读意图下的会话检索、加密逐轮来源和中文来源面板。旧 profile observation 不做 SQL 解密
迁移，仍是只读兼容时间线。E1.4 首个切片已完成 identity-only 首次建档、三个资料模块列表优先和工作台
即时待处理汇总；E1.7A / UI-B2 已用四来源最小持久审核收件箱替代该浏览器摘要。E1.5 已为 ASQ-3 与
体检增加不可变修正版链：只从当前有效的已确认版创建新草稿，
由服务端生成类型化差异，任一监护人核对后原子切换 current；历史版本和旧回答的精确来源继续保留，而趋势、
最近体检与新会话只使用 current。旧观察人工迁移、通用文档处理/任务分派与修正整链删除仍属于后续独立
migration/spec。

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
调用一次。开发机 Vision 处理的原件和渲染页不外发；legacy 云 OCR 仍必须另行启动配置、批准和逐次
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

托管 PostgreSQL 的首次安装使用单独的[平台交接和迁移手册](managed-postgres-migrations.md)。本机 Alpha 继续使用本节的安装与升级流程。

已有 Alpha 安装继续使用原 PostgreSQL 实例、原端口和数据卷。此前如通过旧 Compose 提供数据库，保留原项目：单独运行 PostgreSQL 使用 `parenting-assistant-local`，经 gateway 访问则使用 `parenting-assistant-local-durable`。可用 `docker compose ls` 或 `docker ps -a` 只读核对；需要查阅原配置和运维命令时，可在独立目录检出 `pre-unification`（见 [ADR-0003](../adr/0003-single-stack-ios-and-admin.md)）。切换代码版本无需重建数据库或启动第二个 PostgreSQL。

全新安装可以使用独立的本机 PostgreSQL 17。先用 `pg_isready -h 127.0.0.1 -p 5432` 检查监听状态。离线管理员 DSN 必须使用 `postgresql://`、字面量 `127.0.0.1:5432` 和 `/postgres` maintenance database，且不得带 query 或 fragment。用户名必须是小写 PostgreSQL identifier，密码中的 URL 保留字符必须百分号编码。该角色必须是本地 superuser，并具有 `CREATEDB` 和 `CREATEROLE` 属性。下例的用户名和密码需替换为本机 PostgreSQL 的实际值。

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://<admin>:<encoded-password>@127.0.0.1:5432/postgres'
```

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

### 字段密钥组的保管与回退

本地启动继续从原有七文件目录读取 `paf2-keyring.json`。本次升级无需改动 `.env`、后台供应商设置或数据库。请分别妥善保管数据库备份和与之配套的原密钥组，包括历史加密密钥、指纹密钥及其标识。数据库备份本身无法恢复这些密钥。

模拟 KMS 仅供合成测试通过代码注入，日常启动使用文件来源。两种来源之间回退的前提是拥有相同的完整密钥组，这样切换期间新写入的字段也能用原文件读取。如果缺失密钥或旧资料校验失败，应暂停切换并核对配套备份，避免生成新密钥覆盖原件。[字段加密设计](../adr/0006-field-key-provider.md)

### 原件存储的当前范围

体检与 ASQ-3 默认在 PostgreSQL 保存新原件。读取已登记的本地对象时，配置 `PA_REPORT_BLOB_READ_ROOT`、`PA_REPORT_BLOB_BACKEND_ID` 和 `PA_REPORT_BLOB_NAMESPACE_ID`。只有这三项时，新增原件继续写数据库。缺失或损坏的已登记版本会导致相应的原件读取失败。

在隔离环境中测试对象写入时，先启动独立写服务，再给 Web 配置 `PA_REPORT_BLOB_WRITE_SOCKET`。仍在原报告表单上传、替换和下载，运行时按原有成员权限检查。知识资料与供应商凭据继续使用各自的目录。[写入、备份和恢复步骤](report-object-storage-operations.md)

### 从旧版 Alpha 安全升级

如果现有 Alpha 数据库的迁移账本停在 `0003` 到 `0029` 的任一受支持完整前缀，先停止正在运行的 `alpha:web`，然后在仓库
根目录的 Node.js 24 终端中执行：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://<admin>:<encoded-password>@127.0.0.1:5432/postgres'
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
npm run alpha:upgrade
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

升级命令只接受固定的 `parenting_alpha_v1` 数据库、Alpha roles/schema 和账本状态。它从现有前缀按
固定顺序补齐到 `0030`。已经停在 `0030` 时，命令校验完整运行时契约后返回无需升级。其他前缀、
checksum 漂移或 catalog 漂移都会停止。
`0005` 会为每条既有独立 turn 建立一个来源未知的 legacy singleton，并增加持久对话及其绑定、来源和
反馈字段；它不会伪造旧 turn 的 provider/source 历史。`0006` 会增加宝宝资料生命周期元数据和逐轮
资料版本来源；无法还原原始确认依据的旧退役版本只标为历史版本，不伪造确认人或原因。`0007` 只补充
PostgreSQL conversation 锁定读取所需的最小 ID 列权限和拒绝一切实际写入的 RLS policy。`0008` 增加
加密 ASQ-3 报告、原件和家庭确认生命周期；`0009` 仅开放受版本保护的草稿修订并补齐清除账本；
`0010` 增加不可变逻辑文档类型/schema 标识，使同一受保护存储合同可隔离 ASQ-3 与健康体检记录，并
同步扩展清除/离线证明；`0011` 只增加妻子对单份 ASQ-3 的 DELETE RLS/grant 和对应清除账本版本，不会
在升级时删除任何现有报告；`0012` 增加玩具、玩具能力关联、挑战、玩耍事件、图书、图书目标和阅读事件七张独立
加密关系，并把它们纳入 FORCE RLS、容量/索引、purge 和离线证明。升级不会创造玩具/图书数据或改写已有家庭记录。当前仍复用 ASQ 命名的物理表，这是后续通用表迁移的技术债务。
`0013` 恢复这七张表 owner 执行 PostgreSQL 外键完整性检查所需的最小 `SELECT`、`DELETE` 与 `UPDATE(id)` 权限，
不增加 runtime 身份权限，也不放宽 RLS；它同时修复玩耍/阅读事件在合法共享家庭身份下无法写入的问题。
`0014` 只新增妻子对逻辑 `child_health_exam` / `child-health-exam/v1` 单份报告的 DELETE RLS policy，并将
该版本纳入清除/离线证明；升级本身不删除、停用或改写任何体检。runtime 的表级 DELETE grant 已由
`0011` 建立，但 ASQ 与体检分别受各自逻辑类型 policy 约束。
`0015` 只扩展 turn 的内部 provider failure-code CHECK，允许保存
`presentation_limit_exceeded`，并把第 15 个迁移身份纳入清除/离线证明；它不改写既有 turn、reply、
家庭记录或公开 API failure code。down migration 如果已经存在该内部失败证据会失败关闭，不删除或
重标记历史记录。
`0016` 新增独立的加密成长日志关系、夫妻共享的最小 runtime RLS/grant、状态转换 guard、稳定日期索引，
并把该关系纳入家庭 purge、离线归档/隔离/恢复和 exact attestation。升级不会解密、复制或改写 profile
revision 中的旧阶段观察，也不会创建任何新日志；down migration 发现任一日志行时会失败关闭。
`0017` 为 ASQ-3 和健康体检的共用物理表增加不可变修正链坐标与唯一 current 约束。每条既有记录只会
回填成自己的第 1 版 root：已确认记录标记为 current，草稿和已停用记录保持非 current；升级不会解密、
复制、重写或尝试按日期、阶段、文件名和内容猜测旧记录关系。它同时把新字段、purge、离线归档/隔离/
恢复及 exact attestation 纳入同一合同。
`0018` 新增家庭范围的最小审核任务、逐成员已读 marker 与数据库 generation lease。每次 GET 在读取
任何来源前领取家庭 generation；只有当前 generation 可提交对账，旧请求不得覆盖新投影，响应必须把
四个来源全部标记不完整，即使 open 集合为空也不能显示权威零项。
升级不解密或复制 profile、ASQ-3、体检和知识
资料内容，也不读取 OCR/原件或联系 AnythingLLM；open 项由 runtime 从四个来源域幂等对账。任务只保存
opaque 来源引用、精确版本、封闭动作/角色和 open/closed 状态，已读 marker 只保存成员与时间。down 在
存在这些持久行时失败关闭，不会为了回退静默丢弃审核状态。
ASQ-3 对话绑定及逐轮使用记录保存在加密 turn envelope 中，属于本地 Alpha 应用层约束；它不会把旧记录
伪装成新报告绑定，但当前不宣称数据库级外键或跨进程事务栅栏。升级保留既有正文、proof、家庭记录和成员标识，
也不会输出管理员/runtime DSN、任何口令、secret root 或宝宝资料。它只在升级期间为
migrator 安装随机临时口令，并在成功或失败后再次轮换为另一个未知随机值。

从旧版本升级前先停写并验证备份。`0019` 将成员关系映射为持久角色。迁移在事务中回填原妻子为主监护人、原丈夫为辅助监护人兼管理员，保留成员 ID、状态、版本及现有资料。无法确定有效主监护人或管理员时，迁移中止。运行新的应用代码需要匹配的数据库版本。出现故障时保留数据库和迁移账本；已有新写入时优先前向修复，只有能够无损还原、验证停用水位及备份后才恢复旧版。合成环境的冷归档、围栏、卷回执和还原工具绑定精确迁移账本；读取旧归档时须使用与当时迁移账本匹配的工具。

`0020` 为体检和 ASQ-3 接入持久角色，收回运行账号直接读取报告原件密文的权限。监护人可从库内读取、沿用原件；照护者需为已确认报告的更正另行上传原件。迁移保留原件、结构化报告、修订关系和历史。从 0019 升级到 0020 时应用 1 项。启动同版本应用前核对升级后记录，失败时保留当前账本；已有新写入时优先前向修复。

`0021` 更新成长日志、玩具、图书及其子记录的数据库策略及状态变更检查。0020 升至 0021 应应用 1 项，再次执行应为 0 项。停写并验证备份后，使用配套的应用、迁移和恢复工具一起升级。在合成家庭中让辅助监护人编辑另一人创建的玩具并删除一条玩耍事件，检查只有主监护人能归档该玩具或单独删除能力关联。使用照护者合成成员验证可编辑共享日志及阅读事件，删除控件应隐藏，直接提交删除请求也应被拒绝。

`0022` 增加成员角色管理。0021 升至 0022 应只应用一项，再次运行应用零项。旧版恢复工具绑定旧迁移账本。已有治理操作后，保留审计历史并前向修复，反向迁移只适用于授权记录仍为空、已停写的库。

`0023` 原位为尚未清理家庭中的每位成员建立独立账号，保留成员标识和原有私聊。由 0022 升级应用一项，再次运行应用零项。核对两位成员原来的角色、私聊可见范围与停用水位，登录继续使用原入口。已有账号绑定时，反向迁移会拒绝丢弃账号标识；已有新写入时前向修复，停写且可无损还原时使用配套备份和对应版本的恢复工具。

`0024` 新增离线账号领取码。旧 Alpha 的初始化不会保留独立签发账号的数据库密码，proof 补发也只在操作期间启用临时凭据。给已有成员签码前须由数据库运维安排独立签发连接；升级至 0025 并完成领取后可用通行密钥进入网页。[签发与交付步骤](managed-postgres-migrations.md#已有成员的账号领取码)

在隔离合成环境走查“系统设置 → 家庭成员与权限”：

1. 初始管理员用丈夫账号查看成员。将管理员职责授予妻子；在妻子已登录的会话重新打开设置，可以管理模型供应商和成员。
2. 切回丈夫账号，以自己为接任人发起交接。妻子打开同一入口核对并确认，检查新的主监护人和旧主监护人的角色，以及两条授权记录。若另一窗口先成功变更权限，刷新后重新核对提案。
3. 用妻子的管理员账号收回丈夫的管理职责。丈夫的同一会话下一次管理请求应被拒绝；重新进入设置时，只显示其家庭角色可执行的操作。普通成员不能查看全家授权记录。审计最多每页 30 条，选“查看更早记录”继续浏览。

成功后可重新运行 `npm run alpha:doctor` 和 `npm run alpha:web`。这个命令只用于既有数据库升级；全新
安装仍只运行一次 `alpha:bootstrap`，不要在旧数据库上重跑 fresh-only bootstrap。

2026-10-20 的版本收口已把 bootstrap、forward upgrade、offline purge fence 和 exact composition
统一到完整 `0001`—`0018` 账本。Node.js 24 下对已经完成 `0018` 的本地数据库重复运行 upgrade，结果为
`state=current`、`appliedCount=0`；随后重启并运行 stack status/doctor，Alpha Web、AnythingLLM 与
Docling 均为 ready。使用本地快速登录进行的只读 smoke 覆盖 Web UI、宝宝档案、成长日志、体检、
ASQ-3、玩具、图书、知识资料和审核收件箱，所有入口均返回成功且既有记录仍可读取。该 smoke 没有执行
任何资料 mutation，也不能替代下文夫妻双账号、部分来源失败和并发次序的 attended 验收。

### 仅在验证严格登录时补发 proof

快速登录不依赖 proof；会话过期或丢失后，回到页面重新选择身份即可。只有需要验证一次性 proof 的
严格登录路径或备用 CLI 时才需要补发。不要重建数据库。保留 `alpha:web` 运行也可以，在另一个位于
仓库根目录的 Node.js 24 终端中重新设置三个离线输入，并只补发需要登录的成员：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://<admin>:<encoded-password>@127.0.0.1:5432/postgres'
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
export PA_LOCAL_REAL_TEXT_ALPHA_PROOF_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-proofs'
npm run alpha:proof:reissue -- husband
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

参数只接受 `husband` 或 `wife`。命令复用现有数据库和 signing key，登记一份最长 15 分钟有效的
一次性 proof，并原子替换对应文件；stdout 只显示成员、文件名和过期时间。若该成员仍有一份未消费且
未过期的 proof，命令会拒绝制造第二份有效 bearer；等待旧 proof 过期或先正常登录后再补发。
管理员 DSN 和临时 issuer 凭据不会进入 Web 进程、proof 文件或 runtime secret bundle。

### 用客户端 OCR 结果预览报告

在设备上识别一份报告，按阅读顺序组织文字、表格与已知位置，经当前家庭会话发送同源 `POST /v1/documents/client-ocr-preview`。请求使用 `Content-Type: application/json`、会话 Cookie 和对应的 `X-CSRF-Token`。下面的数据可用于测试纯文字客户端。

```json
{
  "document": {
    "schemaVersion": "1",
    "source": { "mimeType": "image/png", "byteLength": 2048 },
    "text": "儿童健康检查记录\n记录日期 2026-09-10\n卧位身长 86.5 cm\n裸重 12.4 kg",
    "pages": [{ "number": 1, "width": 800, "height": 1000, "unit": "pixel" }],
    "elements": []
  }
}
```

响应的 `source` 为 `client_ocr`。检查 `routing.documentType` 是否为 `child_health_exam`，并在 `fields` 中核对 `measurements.heightCm`（86.5 cm）和 `measurements.weightKg`（12.4 kg）。缺失的头围保留空值。已有版面时，在 `elements` 提供文字或表格行列，坐标按左上角为原点归一化到 0–1。只有全文时，证据中的未知页码和置信度为 `null`。

省略 `targetDocumentType` 会自动判断类型，也可传 `auto`、`asq3_report` 或 `child_health_exam`。自动分类无法确定时查看 `routing`，由成员核对后选择表单。服务端仅在本次请求处理识别结果，既不接收报告原件，也不调用云模型。保存仍使用各报告原有的核对与保存流程。Web 文件上传与这个开发者接口是两个入口。

可在项目根目录运行合成 HTTP 验收，无需启动家庭实例或配置 OCR 密钥。

```bash
npm exec -- vitest run apps/pilot-api/src/app.test.ts -t 'client OCR'
```

## 3. 启动 loopback HTTPS Alpha

正常 Web UI 启动只需要 bootstrap 输出的 secret root。不要在 shell 或 `.env` 中注入 OpenAI、
MiniMax、Qwen、GLM 或 Kimi 的 Key；登录后由本地管理员在同源后台页面中保存。`alpha:web` 会从
private bundle 读取 runtime DSN，并自动使用与 secret root 相邻的 owner-only provider vault。

OCR 与生成模型分开配置。ASQ-3 语义分析不配置第二套模型；每次请求会固定使用点击时当前选择、已配置
且已批准的生成 provider，不会在处理中跟随后台切换，也不会失败后调用另一家。未设置 OCR 变量时，`alpha:web` 采用 `client`。服务端接受客户端提供的 OCR 文字和版面；Web 的文件识别需要选择可用的解析器。升级前依赖默认 Vision 的 macOS 开发机，如需继续从 Web 用 Vision 识别原件，可在启动环境中显式设置以下选项。Linux 或生产环境不能启用 Vision。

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
原件。保持该终端对应的 sidecar 运行；它不需要 Key。宿主默认地址是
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

判断故障位置时，可以直接在当前 Alpha 的浏览器中打开以下地址，无需先登录。

| 地址                                        | 返回结果                                                                                                              |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [进程存活](https://127.0.0.1:3444/healthz)  | HTTP 200、`{"status":"ok"}` 表示 API 能处理请求。                                                                     |
| [数据库就绪](https://127.0.0.1:3444/readyz) | HTTP 200 表示运行时 PostgreSQL 可以执行查询。连接或查询失败、超过 2 秒时返回 HTTP 503 和 `{"status":"unavailable"}`。 |

如果存活检查正常而就绪检查返回 503，先查本地 PostgreSQL 服务及连接。就绪检查只执行 `SELECT 1`。未选模型、OCR 服务离线时，数据库仍可报告就绪。

请求完成后，前台终端或后台的 `alpha:web:logs` 会出现一行 JSON。可按路由模板和状态码定位故障，再用该行的服务端请求编号区分同一接口的多次访问。耗时以毫秒计。业务正文、账号凭据、实际文件或记录编号均不写入请求摘要。

调试 API 时，例如 `/v1/auth/login-options` 和 `/pilot/v1/auth/login-options` 访问的是同一个接口。两种写法都沿用该接口对 HTTPS、Host、浏览器来源、会话和 CSRF 的要求。管理网页继续使用原地址。

API 调用失败时，在浏览器的「网络」面板打开失败请求，复制响应里的 `requestId`，再到请求日志搜索它。匹配成功的路由以 `/pilot/v1/…` 模板记录。每次重试都会获得一个新的 HTTP 请求编号。重试同一次问答时，客户端应重用原来的 `Idempotency-Key` 请求头，服务端据此生成相同的业务请求标识。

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

1. 根据准备测试的成员点击“以丈夫身份进入”或“以妻子身份进入”。浏览器只提交严格的 `husband` 或 `wife`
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
API Key。只有丈夫/admin 可以保存或选择 catalog 条目，并对受支持 provider 执行合成连接测试；OpenAI
的本地测试动作会在外发前失败关闭。妻子登录时这些控件为只读；浏览器提交的角色或成员 ID 不参与授权。

| Provider | 固定 endpoint                                                        | 默认 model                | 额外配置                                                     |
| -------- | -------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------ |
| OpenAI   | `https://api.openai.com/v1/responses`                                | `gpt-5.4-mini-2026-03-17` | 当前管理端尚未采集获批 concrete region，家庭资料调用保持关闭 |
| MiniMax  | `https://api.minimax.cn/v1/chat/completions`                         | `MiniMax-M3`              | 无                                                           |
| Qwen     | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` | `qwen3.7-plus`            | 可选 Beijing Workspace ID；填写后只会使用固定 workspace host |
| GLM      | `https://open.bigmodel.cn/api/paas/v4/chat/completions`              | `glm-5.2`                 | 无                                                           |
| Kimi     | `https://api.moonshot.cn/v1/chat/completions`                        | `kimi-k3`                 | 无                                                           |

OpenAI 条目目前可以保存，但不能把“已保存/已选择”当作家庭资料调用已经可用：adapter 会拒绝缺少获批
concrete region 的配置，且不会发起外部请求。真实数据测试请先使用已完成区域与保留策略绑定的大陆供应商；
OpenAI region、凭据版本和 public transport identity 的完整管理属于独立修复项，完成前不得绕过该关闭状态。

文档解析器与上表“当前模型”独立选择：

| 文档解析 Provider | 连接地址                                                     | 固定 model                  | 当前媒体/披露边界                                 |
| ----------------- | ------------------------------------------------------------ | --------------------------- | ------------------------------------------------- |
| Local Docling     | 默认 `127.0.0.1:5002` → 容器 `5001`                          | `docling-standard-pipeline` | PDF/JPG/PNG ≤8 MiB；原件留在同一台机器            |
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

### 配置玩具/图书联网资料查询

`catalog_lookup` 与聊天、OCR、文档解析和知识库是独立能力坐标。登录后打开一级导航“成长资源”，再进入
玩具库或图书库的导入视图，页面会显示每个查询适配器的 provider、model、region、readiness 和 retention：

- 玩具联网查询固定使用 `qwen_web_toy_lookup` / `qwen-plus`。它复用上面 Qwen 条目中已保存并批准的
  API Key、可选 Beijing Workspace 和保留选择，但不跟随“当前聊天模型”。把聊天切到其他 provider 不会改变
  catalog 模型，而未配置/未批准 Qwen 时该查询应明确显示不可用；
- 图书页的 Open Library 不需要 API Key。它是显式选项，不是 Google Books 或 Qwen 失败后的隐式降级；
- Google Books 的 Key 由丈夫/admin 在图书联网查询区单独输入，并点击“保存并批准用于书目查询”。
  该 Key 写入同一 owner-only vault 的独立字段，不复用聊天 Key，不回显，也不会因配置其他 provider 而丢失；
- Qwen 书目补全同样固定使用 `qwen_web_book_enrichment` / `qwen-plus`，只在用户从图书查询服务中明确选择时调用。

图书照片只识别到有 evidence 的中文书名、没有带 evidence 的有效 ISBN 时，如果 Qwen 图书服务已经
ready，且当前图书导入草稿还没有手工切换过 provider，照片区会显示 Qwen 中文联网补全推荐。推荐不会
预先修改下方查询服务，也不会发送请求；按钮会明确显示“确认用 Qwen 中文联网补全 查找”，只有点击后
才会把查询服务对齐到 Qwen 并发起一次请求。手工选择过任一 provider 后，照片区始终尊重该选择。

Qwen catalog 的结构化请求不设置 `max_tokens` 或 `max_completion_tokens`；候选数、字段长度、响应字节数、
取消和三层期限仍保持有界：provider 操作最多 30 秒，API 路由以 35 秒 operation timeout 留出错误映射与
清理余量，浏览器以 45 秒 watchdog 覆盖请求、等待响应和完整响应体读取。浏览器不能只因收到 response
headers 就提前清除计时器。服务端逐个校验候选：基础结构不合格的单项被隔离，其他候选继续处理；
玩具 `name` 或图书 `title` 有同候选有效来源时保留，缺少/悬空来源的可选字段清空，无有效 `name | title`
来源才丢弃整个候选；无效 ability 单独丢弃。此兼容行为绝不自动补造 provenance、把联网字段降格为人工
输入，或放宽规范化、无凭据且不超过 2,048 UTF-8 字节的 HTTPS URL 与保留字段完整来源要求。

若查询或照片识别恰逢管理员保存 provider 配置，后端会先等待原子配置 mutation 完成，但这段等待仍受
该 API request signal 和 operation deadline 约束，不会等到真正调用 provider 时才开始计时。用户取消或
operation deadline 到达时，请求会在构造 provider/调用 transport 前结束；配置保存后来完成也不会补发
这次上游请求或产生未处理 rejection。

当前没有另一个能代替真实查询的“合成连接测试”按钮；在下一节用非隐私的产品/书目词显式发起一次
查询，才是当前的上游互操检查。请求失败时必须保留表单和候选前的人工值，不得自动改投其他适配器。
Open Library 对中文书名返回零候选时，页面会说明其中文译名或具体版本覆盖可能有限；如果 Qwen 已就绪，
可以再次点击“改用 Qwen 中文联网补全再查一次”，也可以手工切到 Google Books 或补充 ISBN 后再查。
零候选不会自动切换 provider 或产生第二次请求。

照片辅助录入使用另一条 `resource_photo_understanding` 能力。它只从照片提取名称、品牌、型号、条码、书名、作者或 ISBN
等可检索的身份线索，不承诺从拍摄画面完整填满玩具/图书档案。更完整的年龄、玩法、材质、能力维度、安全提示、版次、页数、主题和简介等信息由用户明确发起的 catalog lookup 补全。
当前 Qwen 请求会开启固定高分辨率图片模式，并把按选择顺序编号的图片放在文字指令之前。单张封面、
裁剪封面或数字封面截图中只要书名清晰可见，就已经足够形成带照片证据的 title-based lookup；不要求
同时识别 ISBN、作者、出版社、封底、版权页或具体版次。系统按严格校验后剩余候选数派生信息不足状态，
而不是直接相信上游布尔值；旧服务若返回“信息不足”但同时带有效检索候选，页面仍允许使用该候选。

只要同一 Qwen 条目已保存 Key/可选
Workspace、选择保留口径并批准处理家庭数据，玩具/图书页就会显示固定
`qwen3.5-35b-a3b` 视觉模型可用；它不需要也没有单独选择器，不跟随当前聊天模型、文档解析器或
catalog 下拉框。页面只公开 provider/model/region/retention、JPEG/PNG 和数量/大小上限，不返回 Key 或
Workspace。真正外发照片仍要求每次在照片卡片中勾选同意，保存 Qwen 配置不能替代这次同意。识别成功
后也不会自动联网；照片区的 catalog 动作始终显示将使用的 provider 名称，点击才是另一次显式请求，并
遵循该 catalog provider 的披露与保留边界。

## 5. 分别维护基础资料与成长日志

“基础资料”和“成长日志”只支持手工表单，不接受 PDF、Word、图片、相机、OCR 或批量上传。这样可以先验证
“资料经家庭确认后确实被助手记住并使用”的最小闭环，不把通用文件提取和 OCR 校对混进同一次测试。
本节后面的 ASQ-3 与健康体检页签是当前两种可保存的文件类型：都把一份报告原件与人工核对字段关联
保存，并可在明确点击后用所选解析路径给出临时预填建议。两者都不会把文件当作基础资料或聊天附件，
也不会由 OCR 或模型自动保存。

两个模块维护下列字段：

- 昵称：去除首尾空白后不能为空，最多 64 个 UTF-8 字节；
- 出生日期：有效且不晚于今天的 `YYYY-MM-DD` 日期；“今天”按同机 API 的本地日历日判断，与浏览器日期控件一致；
- 阶段记录日期：兴趣和作息被观察到的日期，不能早于出生日期或晚于今天；页面会根据出生日期自动
  显示该记录对应的完成月龄；
- 兴趣：最多 12 项，去除首尾空白后不能重复，每项最多 80 个 UTF-8 字节；
- 作息备注：最多 2000 个 UTF-8 字节，适合填写午睡、阅读或活动习惯，不要填写诊断、用药或紧急
  医疗信息。页面会按 UTF-8 实际字节数校验，中文通常不等同于一个字节。

直接打开或刷新 `#/child/basic` 与 `#/child/journal` 时都会先显示查询视图，而不是编辑表单。首次建档时，
“基础资料”提交会直接调用 `PUT /pilot/v1/child-profile/identity-draft`，以 `expectedVersion: 0` 把昵称和
出生日期保存为加密的 identity-only v3 revision。成功后页面回到基础资料查询视图并显示待确认草稿；刷新、
退出后重新登录或切换账号都能从服务端重新读取，不会自动跳到成长日志，也不要求补一条阶段观察。

已有历史或已确认基础资料之后，“新增 / 编辑基础资料”同样调用
`PUT /pilot/v1/child-profile/identity-draft` 并由当前家庭的任一监护人复核确认；“新增成长日志”则改为
`POST /pilot/v1/child-growth-journals`，编辑使用 `PATCH /pilot/v1/child-growth-journals/:journalId`。
原生日志写入不会合并 profile 字段，也不调用 `observation-draft`。服务端会重新读取已确认出生日期，要求
`birthDate <= observedAt <= 本机今天`；只有草稿、停用或完全没有已确认基础资料时，新增原生日志会以
`child_profile_required` 拒绝。旧 v1/v2 完整资料继续兼容读取，但当前 Web 不再用完整 profile route 创建
新资料，也不会把 identity-only revision 重新拼回旧五字段形状。每个家庭最多保留 5000 条活动与归档
日志，永久删除后才释放容量。

推荐按下面的顺序走查：

1. 空家庭先用主监护人（原妻子账号）打开 `#/child/basic`，进入编辑，填写昵称/出生日期并保存。页面应
   立即显示只含这两个字段的待确认草稿；刷新后仍能重新载入，成长日志列表不应因此新增记录；
2. 切换辅助监护人（原丈夫账号），检查昵称、生日不能编辑，草稿不能丢弃，但可以原样确认。确认前原生日志新增控件保持禁用，确认后可新增。
3. 确认后返回 `#/child/journal`。默认列表只显示 `active`，可切换“活动 / 已归档 / 全部”，填写起止日期
   后查询，存在 `nextCursor` 时使用“加载更多”。筛选、翻页和打开详情都不会调用 provider；
4. 显式点击“新增成长日志”，填写观察日期、兴趣和作息后保存。成功记录应有自己的 ID、版本 1 和活动
   状态；基础资料版本、昵称和出生日期不变。丈夫/admin 与妻子都应可以新增并看到同一家庭记录；
5. 从列表打开详情后编辑；成功时版本严格加一。用另一个窗口先修改同一条，再从旧窗口保存，应得到
   `child_growth_journal_version_conflict`，页面保留输入并要求重新载入，不能静默覆盖；
6. 切换回主监护人，对活动记录执行“归档”，它会从默认列表退出但出现在“已归档”；归档记录不可编辑。执行“恢复”后
   回到活动列表。归档和恢复均要求当前版本，辅助监护人与照护者看不到这两个操作；
7. 只有在详情中明确确认“永久删除”才发送 DELETE。删除后记录无法恢复，并退出所有列表；这只证明活动
   PostgreSQL 表中的行被移除，不证明 WAL、快照、备份、浏览器下载或导出已经擦除；
8. 页面底部“旧版阶段记录（只读）”从最近 10 个 profile revision 中选择当前确认或带明确历史确认来源的
   观察；无法区分旧草稿的 `legacy_superseded` 不会展示为事实。连续相同观察可能合并显示，月龄按当前
   权威生日重算；这些兼容记录不能从日志页编辑、归档、恢复或删除，也不会自动复制进原生日志；
9. 返回“对话”，分别询问“宝宝上次成长日志记录了什么”“宝宝最近喜欢什么”“宝宝最近作息怎么样”。
   第一类最多读取一条，后两类按字段选择最多五条活动日志；回答旁应出现“成长日志”徽标和折叠来源，
   显示自然日期、回答时版本、兴趣条数及是否有作息，不显示内部 UUID；
10. 新建一个不相关对话询问推荐、体检、ASQ 或玩具/图书进度，回答不应出现成长日志来源。使用“把喜欢
    拼图记下来”等写入话术也不应读取日志；E1.3 不从聊天执行写操作；
11. 在没有对应字段记录的家庭测试兴趣或作息问题，应得到“暂无匹配记录”的本地回答且不调用模型；若
    repository 故障，应显示“暂时无法读取”，不能显示成没有记录；
12. 打开某个旧回答的来源，再编辑、归档或永久删除对应日志。旧面板仍保留回答时的日期、版本和摘要；
    “查看当前记录”必须说明当前版本变化、已归档或已不可查看，绝不能打开另一条相似日志。随后输入
    “详细一点”也应在原版本失配时本地停止，不能把新版本当作旧来源继续发送给模型。

离开保护单独走查：制造 dirty 基础资料或 dirty 原生日志后，刷新/关闭浏览器应由浏览器提示是否离开；
点击“结束本次登录”应先显示产品确认，取消后不得发送退出请求或清空输入。日志
列表请求、详情请求与 mutation 使用独立取消/陈旧响应边界，切换筛选或账号不能让旧响应覆盖当前页面。
若不做主动操作而让短会话自然过期，页面仍会立即清除凭据和未保存表单。

每个后续新请求仍会在数据库权限检查通过后读取最新已确认 profile 版本。出生日期以 PAF2 加密形式保留
在本地。普通问题沿用既有最小 profile 投影；明确日志问题改为昵称/当前月龄加所选原生日志，不同时发送
旧 profile 的观察日期、兴趣或作息。journal ID/version、确认人、原始出生日期、未采用日志和未确认草稿
都不会进入模型请求；ID/version 只在本机加密 provenance 中使用。供应商“合成连接测试”始终使用固定
合成内容。列表/详情负责验证保存，回答来源负责验证本轮是否以及使用了哪几个日志版本，两者不能互相
替代。

若两人修改了同一基础资料草稿或同一条原生日志，旧页面会收到相应版本冲突。自动路由加载不得替换冲突
页面；用户应主动选择重新载入，并在覆盖未保存输入前确认。系统不会静默覆盖或自动选择某一版本。基础
资料与原生日志的所有保存和生命周期动作都不会调用 provider。

### 验收持久审核收件箱与资料列表优先行为

1. 登录后进入 `#/overview`，等待审核收件箱完成基础资料、ASQ-3、体检和知识资料四个适用来源的对账。
   只有全部来源成功且没有 open 项时才应显示“0 项”；任何 loading/error/incomplete 都不能被解释为 0。
2. 分别制造一份待确认基础资料、待复核 ASQ-3、待复核体检和知识资料待办。重新打开工作台，确认每项
   只显示固定中文业务类型/动作，不显示昵称、报告字段、标题、文件名、原件、内部 ID 或远端坐标。
3. 逐项点击“去处理”或“查看”，确认分别进入 `#/child/basic`、`#/child/asq`、`#/child/health` 或
   `#/knowledge`，hash 不含 item/subject ID。目标模块必须重新读取来源真值；仅导航不得保存、确认、
   发布、清理、修复或调用外部服务。
   先在目标模块留有旧 ready 数据，再改变来源真值后通过收件箱进入，确认强制重新读取。基础资料有未
   保存输入时必须出现覆盖确认；取消后保留输入，确认后才重新载入。
4. 分别用丈夫/管理员与妻子账号查看任务。两位监护人均可进入并处理档案、ASQ-3 和体检的确认待办，管理员处理知识发布/恢复/清理/索引修复；直接调用目标 API 仍须由来源域独立授权。
5. 对一个未读项点击单项“标记已读”，确认任务仍留在 open 列表、来源状态不变，另一个账号不继承该
   已读展示。刷新浏览器和重启 Alpha 后，当前账号已读状态仍可恢复。页面不得提供批量已读或批量确认。
6. 人工让一个来源读取失败后显式刷新。可用列表及失败来源此前仍 open 的项可以保留，页面必须显示
   “当前列表不是完整最新状态，缺失来源不按 0 计算”，不得关闭失败来源既有任务或宣称全部完成。恢复
   来源并再次刷新后才可得到完整/真实零状态。
   另验证并发次序：先暂停 GET A 的来源读取，让 GET B 领取较新家庭 generation 并完成对账，再恢复 A；
   A 不得覆盖 B 的投影，必须把四个来源全部标记不完整，空集合也不能显示权威零项。
7. 在 GET 或单项已读请求未完成时离开 overview、退出或切换账号，确认旧请求被中止/隔离，迟到响应不会
   写入新账号列表、已读状态、空状态或错误。整个收件箱走查期间不得出现 provider、OCR、Docling、
   联网 catalog、AnythingLLM 或 RAGFlow 调用。
8. 当测试数据超过 50 项并出现“加载更多”时，确认后续页使用不透明游标追加且无重复；模拟后续页失败，
   已显示事项仍应保留并可重试，计数不得冒充总数。显式刷新应重新读取最新第一页。
   若任一已加载页报告不完整，即使后续页全部成功且没有更多页，也必须保留不完整提示；只有显式从
   第一页刷新才能重建完整性，避免旧 cursor 之前出现的新任务被遗漏后误报完整总数。
9. 直接打开或刷新 `#/child/asq`、`#/child/health` 和 `#/knowledge`，确认默认只显示已保存列表；上传、
   OCR 和长表单保持隐藏。显式选择导入/新增后才显示表单，取消、重置或保存成功后返回列表。
10. 切换列表/导入视图本身不应创建草稿、调用 OCR/模型或上传文件；退出、会话失效和切换账号仍应清除
    未保存表单、预览与对象 URL，不影响已经持久化的权威记录。

以上真实双账号、服务重启和部分来源失败组合尚未完整 attended 留证。在完成前，不得把自动化测试表述为
“真实家庭审核收件箱已经验收通过”。

### 上传并维护 ASQ-3 报告

在“宝宝资料”区切换到“ASQ-3 评测”页签。页面默认显示已保存报告和能力成长轨迹，只有显式点击
“导入 / 新增报告”后才显示上传和录入表单。每份记录代表一次独立评测；目前不限制同一问卷阶段只能有
一份报告，也不会覆盖、合并或平均同阶段复测结果。本地 Alpha 每个家庭最多保留 256 份报告；已放弃
草稿和已停用报告仍是可审计历史，因此也计入这个上限。主监护人可以对误传、重复且尚未进入已确认
修正链的独立 ASQ-3 报告执行“永久删除”；成功后该报告、结构化字段和加密原件从活动数据库一并移除，
并释放一份容量。修正链上的单个版本不可永久删除。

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

1. 显式点击“导入 / 新增报告”，再点击“选择 ASQ-3 报告原件”，选择一份不超过 8 MiB 的 PDF、
   JPG/JPEG 或 PNG。每份记录只能关联
   一个原件；扩展名、声明类型和实际文件签名必须匹配。选择和预览文件都不会触发 OCR、自动评分、
   图片理解或生成模型调用；
2. 先在 ASQ-3 表单内、OCR 辅助卡片之前确认“资料解析方式”，并查看下方的 OCR 引擎与文字语义模型。
   丈夫/admin 测试新流程时选择“本地 Docling（PDF/图片，实验）”并点击“应用解析方式”；页面应显示
   原件留在本机和运行时探活；若已显式启用 Vision，还可看到基础 OCR 回退。确保本轮 `alpha:docling:up` 已经成功。切换后仍须另行
   点击“识别、理解并预填”，因此此时不应出现 OCR 结果或任何原件外发确认。显式启用的
   开发机路径会用 macOS Vision 识别图片或在本机以 200 DPI 临时渲染最多 20 页 PDF；原件和渲染页不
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
   时，仅当开发机已启用 Vision，同一次操作才会回退一次基础本地 Vision，并显示固定原因和“已自动回退基础本地 OCR”；不会重试
   Docling、把原件改发 Qwen/阿里云/聊天 provider，或在 abort 后启动 fallback。Qwen 文档解析同样最长
   等待 90 秒。失败、超时或输出 envelope/KIE 结构不合格后，只有已启用 Vision 的开发机可回退到
   本机 Vision 与几何表格行重建，并明确显示固定安全原因和“已自动回退本地 OCR”；不会把原件改发
   其他云服务，也不会自动把回退文字发给聊天模型。
   超过 8 MiB 的 PDF、超过 7 MiB 的图片和其他解析器不支持的媒体从一开始就不上传，只走本机
   OCR/手工录入。当前服务不能可靠预检 PDF 页数；这条非 `document_parsing` KIE 路径按官方说明最多
   10 页，若上游因页数拒绝，只有显式启用的开发机可把原 PDF 交给 Vision 回退，其余环境继续手填。若启动
   时另行选择 legacy 阿里云 OCR，它仍按原有独立批准和逐次原件披露工作，不能视为 Qwen 的 fallback；
6. 对照原件选择或复核问卷阶段。当前支持 2、4、6、8、9、10、12、14、16、18、20、22、24、27、30、
   33、36、42、48、54、60 月龄；再填写有效且不晚于今天的评测日期；
7. 逐项填写或复核沟通、大运动、精细运动、解决问题、个人-社会五个领域。每个领域都必须有一个 0–60 的
   分数（可以含小数），并按原报告原样选择“符合阶段预期”“监测区”或“低于界值”。可选备注按
   UTF-8 编码后最多 2000 字节；报告区间只接受原件明确打印的文字，OCR 和模型都不得根据分数推算；
8. 完成手工校正后，勾选“我已逐项对照原报告核对……”，再点击“保存报告草稿”。任何 OCR/语义结果、
   表单字段或原件变更都会清除此勾选，必须重新核对。分析完成本身不会写数据库；丈夫/admin 和妻子
   都可在这一步另行保存，成功后阶段报告列表按评测日期从新到旧显示这份待确认记录；
9. 草稿可点击“编辑草稿”原位修订；可保留原件，也可选择新原件并与完整结构字段原子替换。保存采用
   当前版本比较，冲突时旧内容保持不变并要求重新载入。已确认报告仍不可原位修改：同一次评测有误时，
   从当前有效的已确认版创建修正版；只有确实发生了另一次评测时才新增独立报告；
10. 切换到另一位监护人，展开草稿、预览原件，核对五领域数据后点击确认。确认成功后，该次评测会进入“能力成长轨迹”；
11. 成长轨迹按评测日期从旧到新，每次评测占一行，每个领域同时显示分数和原报告区间。同一阶段的
    多次复测保留为多行。只有当前有效的“已确认”报告进入矩阵；监护人停用后，该行从矩阵移除，但阶段报告历史
    和原件仍保留。不同阶段使用的题目不同，不要把原始分数折线化或直接解释为连续能力升降、诊断结论；
12. 主监护人和辅助监护人在有效会话中都可展开同家庭报告卡并点击“预览原件”或“下载原件”。预览使用会话内短暂对象 URL，
    关闭、换账号或换原件后立即撤销；下载的是保存时的原文件，不是重新生成的
    汇总报告；草稿、已确认和历史记录的原件都可下载；
13. 若确认某一条尚未进入已确认修正链的独立记录是误传或重复记录，用主监护人账号在对应报告卡点击
    “永久删除”。浏览器会再次说明结构化
    数据和原件都将删除且无法恢复；确认后才发送当前版本与显式永久删除确认。丈夫账号没有该权限。
    尚未链接修正链的草稿、已确认和已停用记录都可删除；旧页面若持有过期版本会冲突，重新载入并核对
    目标后再操作。已确认 predecessor/successor 链上的任一行及有活动 correction draft 的 parent 均会被
    拒绝；当前没有整链删除，也不会通过删除当前版使旧 predecessor 恢复为事实。
    删除后该记录不再出现在历史、成长轨迹、原件下载或新对话的报告选择中；曾绑定它的旧对话历史仍
    保留，但不能静默切换到另一报告继续生成。该动作只删除活动 PostgreSQL 行，不是 WAL、快照、备份、
    已下载文件或全家庭清除证明。ASQ/体检本来就不会同步到 AnythingLLM，因此不会调用知识库删除。

若保存、确认、放弃、停用或永久删除返回版本冲突，先点击“重新载入报告”，再核对当前报告状态后操作。不要用
重复点击绕过冲突。页面列表与矩阵只是家庭复核和纵向观察工具，不替代 ASQ-3 原报告说明、专业评估或
医疗判断。

### 验收 E1.5 报告修正版与 current-only 读取

1. 在已按升级步骤切换到 0022 的测试环境中准备一份 ASQ-3 和一份体检报告。先检查已有报告的修订号、历史和确认状态；0020 沿用 0017 建立的版本链。
2. 分别展开一份当前有效的已确认 ASQ-3 和体检，点击“创建修正版”。页面应先打开本地修正编辑器而不
   保存 child，parent 仍是只读当前版；编辑器中的“查看被修正的第 N 版”应能返回并展开精确 parent，
   而不是按编号猜测上一版。仅打开编辑器不得调用 OCR、Docling、生成模型或 AnythingLLM。
3. 修改一个结构字段并分别验证“保留原件”和“替换原件”，再保存非空 correction draft。服务端在有界
   内存中解密并校验 parent payload/原件，再按 child 的新坐标重新加密；保留原件也不是复制绑定 parent
   ID 的密文。完全未修改的首次保存，以及让现有草稿重新变得与 parent 完全相同的 PATCH，都应直接冲突
   且不保存空修正版。其余修改继续使用 draft PATCH 与版本比较；放弃草稿后 parent 仍是 current。再用
   保留原件的非空修改验证首次保存不会停在“正在保存”；保存成功后应单独提示正在重新载入原件。可在
   浏览器开发工具中暂时阻断该请求验证：单一总时限到达后按钮恢复，并显示“保存超时，输入和原件仍保留，
   可重试。”，而不是在文件读取后再等待第二个完整时限。
4. 任一监护人打开待确认修正版，检查服务端返回的类型化前后差异：ASQ-3 应覆盖阶段、日期、五领域分数/区间
   和备注，体检应覆盖日期、月龄、测量值、报告结论和复查日期；两者都单列原件是否变化。空差异不能
   确认，浏览器自行计算的差异也不能替代服务端结果。
5. 核对差异后再确认；任一编辑、换原件、冲突、重新载入、退出或账号切换都应清除旧复核。监护人提交 path
   child、精确 child `expectedVersion` 及 `reviewedCorrectionDiff: true` 后，服务端应从 child 的不可变
   predecessor 边锁定 current parent；事务只把 parent 切为非 current，并把 child 设为唯一 current
   confirmed。parent 的 confirmed status、version、payload/source、确认时间和更新时间保持不变；辅助监护人可创建、编辑并确认更正版。
6. 确认后验证 ASQ 趋势、体检测量表、最近体检与新会话只选 child。旧回答仍显示当时 exact parent ID/
   version 的来源，不被改写或跳转；已绑定旧 ASQ 的后续生成在精确版本不再可用时必须失败关闭，不能
   自动替换成 successor。
7. 对已确认修正链任一节点尝试单行永久删除，应被拒绝；活动 correction draft 存在时也不能先删 parent。
   页面应以可见中文说明区分“先处理活动草稿”和“已确认修正链不支持删除单个版本”，不能只依赖 disabled
   按钮 tooltip。当前没有整链删除，且不得复活 predecessor。再用一份未链接的测试报告确认主监护人的删除权限
   和精确版本删除仍可用。

### 验收报告角色权限

使用合成文件分别走查 ASQ-3 和体检。在当前双账号登录模式中，妻子为主监护人，丈夫为辅助监护人兼管理员。

1. 以妻子账号保存一份草稿，切换丈夫账号，确认审核待办允许处理；展开报告预览原件，按当前版本确认。丈夫还可以从已确认版本创建更正并沿用原件，复核差异后确认，或停用已确认报告。
2. 在丈夫账号下检查已保存草稿的丢弃和符合条件报告的永久删除均不可用。切回妻子账号，用专门准备的独立合成草稿验证这两项操作，并用已确认的修正链验证删除限制。
3. 照护者角色使用隔离合成测试覆盖。其会话可保存和编辑结构化草稿、使用本次上传的文件做 OCR 或创建更正版；读取家庭库原件、沿用旧原件创建更正、确认、停用、丢弃或永久删除应被拒绝。第三位成员的邀请和登录由后续身份模块提供。
4. 在修正版表单或差异页切换账号，检查编辑器、原件对象 URL、差异复核和迟到响应全部清理；重新进入后
   必须从服务端当前权威版本开始。

### 阶段 D1.1 / D1.2：玩具与图书真实数据人工验收

开始前必须完成包含 `0012` 和 `0013_local_pilot_child_resource_owner_privileges` 的升级，并且家庭已有一份
活动、已确认的宝宝基础资料。`0013` 只为七张成长资源表的 migration owner 恢复 PostgreSQL 外键
referential-integrity trigger 所需的 `SELECT`、`DELETE`、列级 `UPDATE(id)`；它不放宽 runtime role、RLS
或整表更新权限。升级后重启 Web/API 服务并重新登录。库存本身可以先建立，但新增玩耍/
阅读成长事件需要这份已确认身份，更新既有事件也执行同一前置检查；事件日期不能早于出生日期或晚于
今天。页面依已确认出生日期派生事件当时的完成月龄；这是展示值，不会改写原事件日期。先在
`#/child/basic` 确认显示“已启用”而不是只有待确认草稿；两位监护人均可确认或停用档案；三类活动成员都可创建或更新玩耍和阅读事件。没有活动已确认资料时，创建或更新事件应返回
`409 child_profile_required`，不得改用草稿或历史资料。

2026-10-13 的本地真实数据走查曾复现：已确认资料存在时，丈夫记录阅读事件仍收到“请先确认宝宝资料”。
原因是 profile 前置读取使用了会触发妻子专属 UPDATE RLS 的行锁，形成丈夫侧假阴性；该实现已修复并有
自动化回归。下面的丈夫/妻子事件步骤必须重新 attended 执行并留证，不能用自动化结果代替。

同一次真实数据排查在修复 profile 门禁后还发现：`node-postgres` 会把 PostgreSQL `date` 返回为本地午夜
`Date`，旧 reader 将其误判为坏数据；同时 `0012` 后 migration owner 缺少 PostgreSQL 外键 RI trigger
所需的最小 ACL。当前 reader 已按本地日历字段还原原 `YYYY-MM-DD`（不经 UTC 转换），`0013` 已精确补足
上述 owner ACL。失败事务不会留下半条事件。玩耍/阅读事件的新增、更新和删除只调用本机数据库，不调用
聊天或任何模型 provider；数据库路径失败应返回 `503 child_resource_unavailable`，页面显示“成长资料服务
暂时不可用；本次操作未保存，请重新载入后重试”，而不是“Alpha 或模型服务暂时不可用”。

按下列顺序执行并记录实际 provider、model、region、样本和结果：

1. 使用夫妻任一活动账号打开一级导航“成长资源”。确认“宝宝档案”内部没有玩具或图书切换项，成长资源下
   的玩具库与图书库是两个独立入口，顶部状态没有
   显示 Key；先不联网，手工创建一个玩具和一本图书。图书语言必须填写；同名、同型号或同 ISBN 的第二份家庭持有物
   允许保存，不应被当作唯一键冲突。
2. 先用丈夫账号给玩具增加一条“可能支持练习”能力关联和两个挑战，创建一条“探索中”玩耍事件，再修改
   该事件的备注或日期并成功保存；切换妻子账号重新载入同一玩具，创建并更新另一条“独立完成”事件。
   确认新事件追加而不覆盖旧事件，“连续多次独立完成”只能由家长手工选择。已被事件引用的挑战可停用，但不应被删除或
   改写历史含义；停用后编辑旧事件的备注/日期时，保留同一挑战引用应仍可成功。再补录一条“发生日期”早于现有记录、
   但保存时间更晚的事件，确认时间线仍按发生日期倒序，且每条事件显示其关联挑战标题，而不是只显示内部 ID。两位成员
   均不得因为资料确认/更新权限不同而收到 `child_profile_required`。
3. 先用妻子账号给图书增加一个阅读目标和一个理解目标，创建并更新一次亲子共读；再切换丈夫账号重新载入
   同一本图书，创建并更新一次讨论。其中一条不选理解信号，确认系统不会因阅读次数
   自动填充理解或把目标标记为完成。已被事件引用的目标遵循与挑战相同的停用/引用门禁。补录一条较早发生的阅读记录，
   确认翻页游标与列表都按发生日期、创建时间、ID 的稳定倒序排列，并显示关联目标标题。丈夫与妻子的成功条件一致；
   事件的 profile 前置检查只读取已确认的资料。
4. 配置并批准 Qwen 后，在玩具库输入一个真实中国大陆玩具的名称，可选品牌/型号，再主动点击“联网查找”。确认状态显示
   `qwen_web_toy_lookup` 和固定 `qwen-plus`，最多返回 5 个候选。检查能力维度、来源 URL、来源类型和证据等级；
   没有可追溯来源的项必须标记为模型推断，不能写成专业/临床结论。选择候选、逐字段核对差异并确认后才保存。
   同批结果中若上游产生单个基础结构畸形候选，该候选应被隔离而不遮蔽其他候选。对其余候选核对可信字段
   投影：有来源的 `name` 保留，缺失/悬空来源的可选字段清空，无有效 `name` 来源才丢整个候选；来源或证据
   合同无效的 ability 单独消失而不拖垮候选。可展示的每个联网字段仍须引用候选内存在的严格 HTTPS 来源，
   页面不得凭空补造 provenance。
5. 在图书库先显式选择 Open Library，用一个真实中文童书 ISBN 查询；它不应要求 Key，候选不得超过 10 个。再用丈夫/admin
   单独保存 Google Books Key，明确切到 Google Books 查询同一 ISBN。最后显式切到 Qwen 中文联网补全做一次对照。每次都记录候选的
   版本 ISBN、作者、出版社、日期和来源；某一适配器无命中或失败时，页面可允许手工填写或由用户亲自选另一个，但后台不得自动串联。
   对 Qwen 部分结果再核对：有有效来源的 `title` 保留，缺失/悬空来源的可选书目字段清空；只有 `title` 无
   有效来源才丢弃整个候选，同批其他可信候选继续展示。
   另用一组 OCR 式带空格中文查询（如书名汉字间夹有空格）确认 Open Library 只规范化出站查询副本；
   页面表单、照片 evidence 和最终保存值保持原样，也不会把中文书名翻译后重试。
6. 从任一候选导入记录后，手工修改一个字段，再次查询。重查只能按字段分组显示差异建议，不能直接覆盖已保存的人工值。选择候选后
   点击取消，确认表单和值来源都恢复到查询前快照；再选择候选并发起一次会失败的重查，确认上次尚未确认的预填同样被回滚，不能借取消或
   失败绕过人工确认。确认保存后，持久字段来源应保留
   field/origin/provider ID/source URL，其中 `catalog` 来源要求 provider ID 与 source URL，`user` 来源两者为空；record-level 来源保留
   实际被确认候选的 provider ID/candidate ID/retrieved-at，编辑既有记录时不得误写成当前下拉框里未用于该记录的 provider。当前记录版本及 `updatedAt` 表示用户确认保存时点；
   D1 不单独保存 per-field `confirmedAt`。
7. 在一次查询进行中确认联网查找按钮进入 busy、取消按钮可用，再点击取消；随后分别测试 provider 超时、
   API 超时、响应 headers 已返回但 body 停滞、断网、无候选、非 2xx 或无效响应。每个成功/无结果/错误/
   超时/取消终态都应停止加载并释放当次请求：无活动请求时取消按钮恢复禁用；session、表单和当前 provider
   仍允许查询时，联网查找按钮恢复可用。每种失败都应保留当前表单，不创建半成品，不暴露上游原始消息，
   不静默调用另一 provider。断网时已保存玩具/图书仍可查看，也可继续手工建档和记录事件。
8. 在尚有候选、详情或未保存表单时退出，再以另一账号登录。除普通查询外，还分别在“保存资源”“保存挑战/目标”“保存事件”和“导入候选”请求
   尚未结束时切换账号；确认旧响应不能在新会话显示成功、恢复旧草稿、写入当前详情或改变游标。请求中候选、未保存表单、详情和游标均应清空；
   两个活动家庭成员能重新载入已保存的家庭记录，但不能看到 Google Books Key。
9. 归档一个玩具和一本图书后，确认详情仍可读，但旧页签对其本体、能力、挑战/目标和事件的新增、修改与删除均返回版本冲突；不得利用陈旧页面
   修改已归档历史。恢复后确认其挑战/目标和事件仍在。在两个浏览器页签同时编辑同一活动记录，后提交的陈旧版本应返回冲突；重新载入后
   才可核对新版本。最后分别创建一条可删除的误记事件，以及一个可明确确认级联删除的测试玩具/图书；确认删除目标精确，不要把活动库行删除解读为
   WAL、快照、备份或已导出数据的擦除证明。
10. 运行 `npm run alpha:web:restart` 并刷新。确认手工数据、已选定来源和时间线持久存在，Google Books 配置状态仍可用但 Key 不回显。
    D2.1 仍只在明确进度意图读取活动资源 identity 和按日期事件；本轮 D1 录入验收不要把模型正文当作检索证据，来源以回答下服务端渲染的
    “家庭记录”面板为准。

上述是需由操作者留证的 attended 矩阵。2026-10-13 已用真实数据发现并修复丈夫侧 profile RLS 行锁
假阴性、node-postgres `date` 形态误判和外键 RI owner ACL 缺失，但升级到 `0013` 后的步骤 2–3 双账号
创建/更新矩阵尚未重新执行，因此 D1 attended 仍未完成。复测时要核对提交日期未漂移、失败请求未新增
事件，且数据库失败只出现 `child_resource_unavailable`。上游命中、
中文版本覆盖、玩具能力来源质量与费用可能随账号/时间变化；
后续计划把 Qwen 查询升级为“DashScope 原生搜索 source metadata → 独立结构化映射”的两阶段通道，由
本机代码绑定来源 URL 和字段 provenance；该增强当前尚未实现，不能替代本节真实上游 attended 验收。
某次查询成功不代表 provider 获得生产家庭数据批准。

### 第一批实物持有、跨状态搜索与重复新增验收

本节对应 WI-20261208-01。候选版本在 `QA_PASSED` 前不得加载到共享 `127.0.0.1:3444`、共享数据库或
共享卷；开发和独立 QA 使用专属 worktree、临时 PostgreSQL/端口及纯合成家庭。下面步骤不是共享 Alpha
升级指令，也不授权真实 provider、真实儿童数据、push、PR、merge、release 或 deploy。

数据库不需要新 migration：资源表结构和 `0012`/后续 ledger 应保持不变。实现通过版本化 PAF2 envelope
读取 `child-toy/v1` / `child-book/v1`，新写入使用 v2；不要为了补默认持有状态批量重写旧行。旧客户端
更新已有 v2 行时，应保留当前 `holdingStatus`、购买渠道、实付金额和币种。

在隔离合成环境按顺序核对：

1. 准备一本带阅读事件的 v1 合成书和一件带玩耍事件的 v1 合成玩具。读取时应显示 `held` 和空购买字段，
   原密文不因只读操作被重写。新建资源后核对其加密明文 envelope 为 v2；不得在日志输出解密 payload。
2. 给新书设置 `gifted`、购买渠道 `synthetic-shop`、金额 `12.34`、币种 `CNY`，再用不含四个扩展字段的
   旧请求形状修改书名或备注。重新读取时四项必须原样保留。分别提交金额/币种单边缺失、浮点数、尾零
   非规范金额、小写/未知币种和部分扩展字段，均应失败且版本/密文不变。玩具执行同样矩阵。
3. 建立 active/archived 与 held/sold/gifted 的组合记录，让目标记录位于普通列表首屏之外。无 lifecycle
   筛选的 query 应跨状态命中；`holdingStatus` 与 `status` 分别或组合筛选时只收窄对应维度。用另一个
   synthetic household 重复相同名称/ISBN/条码，确认不会跨家庭返回。
4. 对合规 ISBN-10 `0-306-40615-2` 与 ISBN-13 `9780306406157`（请求使用既有 API 接受的规范形态）执行
   preflight，应得到强匹配。玩具条码、同品牌加完整型号为强匹配；仅同名为弱提示；只有“玩具”且无
   更强身份时不应形成有效候选。active/archived、sold/gifted 候选都应参与。
5. 把有阅读历史的 A 书改为 `gifted`，以同一 attempt/idempotency key preflight。打开 A 详情、返回新增
   界面后，当前 B 草稿及 attempt 必须仍在。明确选择“仍然新增”后创建 B，确认 `bookId` 不同；held
   筛选只返回 B，A 的旧事件仍在，B 的目标/事件为空。确认前让另一会话新增匹配候选或更新 A，旧确认
   应被拒绝且不创建 B；页面应清除勾选，保留 B 草稿和同一 attempt，并刷新候选要求重新核对。
6. 在 create 响应未知的故障注入下，用同一 attempt 和相同规范 payload 重试，确认只存在 B 且返回同一
   ID。一次成功被客户端确认后，以新 attempt 明确再新增 C，应允许得到第三个独立 ID。玩具以同一方式
   核对挑战、能力关联和事件不会复制。
7. 同时打开旧/新客户端视图，核对 lifecycle 和 holding 双状态文案、搜索/筛选、重复强弱原因及购买字段；
   查看候选与取消不能调用 catalog、generation、OCR、照片或知识 provider。账号切换/注销应清空未保存
   草稿和 attempt，不把前一成员的迟到响应写入新会话。

LA-RH-07 的图书串联场景由 CI 的 `Verify resource holdings in isolated Chrome and PostgreSQL` 步骤执行。
在独立 QA worktree 用 Node 24.18.0 构建后，可将 `PA_J1_PG_BIN` 指向本机 PostgreSQL 17 工具目录，
将 `PA_CI_RESOURCE_HOLDINGS_BROWSER` 指向 Chrome 可执行文件，再运行：

```bash
npm run build --workspace @parenting-assistant/pilot-api --workspace @parenting-assistant/worker
node scripts/ci-planned-host-transfer.mjs --resource-holdings-browser
```

专用入口使用新的 Chrome profile、随机回环端口、临时 PostgreSQL/HTTPS 和双成员合成家庭，并在退出时回收。
该场景在 Chrome 中验证步骤 5 和步骤 6 的未知响应重放，并用 HTTPS API 核对 held 列表、资源 ID 与旧档阅读历史。
留证需记录精确候选 SHA、命令退出码及 `LA-RH-07 browser PASS` 标记。完整门禁 `npm run check` 仍覆盖
repository、API、Web assets 与 OpenSpec strict，浏览器入口需单独运行。隔离环境不满足时按独立门禁返回
BLOCKED。活动表行删除仍不证明 WAL、快照、备份或既有导出已擦除。

### 阶段 D1.3A：玩具与图书照片线索与联网补全人工验收

先按上文配置并批准 Qwen。当前入口只在 Mac 的 loopback WebUI 中工作：可以选择本机照片，Safari/
Chrome 与 macOS 若提供“拍照/连续互通相机”文件来源也可使用；本阶段没有开放手机通过 LAN 或公网直接
访问。HEIC 先在系统照片库中转换为 JPEG/PNG。单次最多三张、每张不超过 7 MiB、合计不超过 12 MiB。

1. 先在未登录状态打开“成长资源”，再快速登录，确认资源列表与照片能力会自动载入，不需要再次切换
   页签或点击“重新载入”。打开玩具库新增表单，选择一个包装标签清晰的真实玩具的实物照和标签照。
   即使视觉服务状态仍在载入或暂不可用，本机选择器也应可用；此时只能建立本页瞬态预览，“同意发送”
   和“识别关键线索”必须保持禁用。能力就绪后，确认页面显示本地预览、
   文件名和逐张移除，但服务端披露说明明确文件名不会外发，EXIF/GPS、XMP、IPTC、注释和 PNG 文本/
   应用元数据会在外发前移除。未勾选当次云端同意时点击识别，应在本地
   拒绝且表单不变。
2. 勾选同意并识别。确认结果标识为“照片识别线索”，显示 `toy` 分类、最多三个互相独立的身份候选，以及各锚点对应的照片序号、
   `可见文字` 或 `视觉推断` 和置信度。照片阶段应聚焦名称、品牌、系列、型号和条码等检索线索，不要把玩法、材质、标称年龄、能力维度或安全提示的空白当作识别失败。此时不应自动联网，数据库中也不应出现新玩具。
3. 选择一个线索后，点击主动作“使用该线索联网补全”。确认当前显式选定的玩具 catalog provider 只接收名称/品牌/型号/条码等文字锚点，不接收照片。名称或有效条码至少一项即可查询，品牌和型号不能单独发起查询；标准长度的纯数字 GTIN 必须通过校验位。联网候选应单独标为“联网资料”，并显示 provider、来源 URL、完整字段来源及能力维度的证据等级。选择一个联网候选后，才预览将要补全的完整档案差异；已有人工值不应被默认覆盖，缺少来源的联网字段不得预填。
4. 清空表单后重复照片识别，此次使用次动作“仅填入识别线索”。确认只填入有照片证据的身份字段；预先输入一个不同品牌，验证它只显示差异而不覆盖。照片证据不得显示或保存为 catalog provider/URL 来源。
5. 再拍一个没有标签的普通积木/拼搭玩具。允许模型建议“积木/拼搭玩具”这类通用查询线索，但品牌、型号、厂商、标称年龄和安全结论必须保持缺失，不能把背景人物、房间或其他物品变成家庭事实。宽泛线索的 catalog 结果若无法锁定具体产品，应让用户继续手工录入，不用不确定结果冒充精确产品。
6. 切换到图书库，对同一本真实中文童书先只选择一张带清晰标题的封面截图。确认结果至少包含一个书名
   带 `visible_text` 照片证据的图书候选、title-based query，且不会因为没有 ISBN、作者、出版社或具体
   版次而显示信息不足；页面应提示“可见书名足以联网查找，具体版次需由联网候选补全并确认。”。再增加封底和版权
   页复测，照片线索可以进一步锁定作者、出版社或有效 ISBN，但不可凭空补出版日期、版次、页数或 ISBN。
   未通过代码校验的 ISBN 不得进入查询种子。在 Qwen 图书服务 ready 且尚未手工选择 provider 时，确认
   照片区推荐 Qwen、按钮显示“确认用 Qwen 中文联网补全 查找”，下方 selector 尚未改变，并且点击前没有
   catalog 请求；点击后 selector 才对齐 Qwen，且只发送一次。再分别验证 Qwen 未就绪、有 evidence 的有效
   ISBN、以及识别前已经手工选择 Open Library 三种情况都不应用该推荐，手工选择时按钮显示实际 provider。
   显式点击后，Open Library、Google Books 或 Qwen Web catalog 只接收文字/标识而不接收照片，并由带来源
   的候选补全版次、页数、主题和简介等信息。
7. 在照片识别进行中点击取消，再分别测试超时、错误格式、MIME/文件签名不符、当前页签与识别类型不符、
   信息不足和模型结构错误。图书只有严格校验后既无书名也无有效 ISBN 时才显示信息不足，并提示“未从
   照片中读到可用于联网查找的书名或 ISBN；可裁剪到封面标题后重试，或直接手工输入书名进行联网查找。”；
   “无法确认具体版本”不能触发这条提示。用 injected transport
   构造旧式 `insufficient=true + valid candidate` 响应时，页面仍应展示候选并启用采用/联网动作。每种
   真正失败都不得修改表单、调用 catalog 或保存资源；取消后可以保留当前照片供明确重试，但“清空照片”
   应同时撤销预览、同意和候选。
8. 在照片线索已存在时点击“使用该线索联网补全”，确认照片卡片只提示线索已交给联网查询，并引导查看
   下方 catalog 状态区；进行中、候选、无匹配和错误的真实状态都应在 catalog 状态区更新，照片卡片不得
   永久写“正在联网查找”。分别测试 catalog 超时、断网、无匹配和结构错误；确认终态恢复控件，并保留
   照片线索和手工表单，可显式重试、由用户选择另一已配置 provider、只填线索或手工完成。不得静默改投
   provider，也不得把照片推断改标为联网资料。
   再显式选择 Open Library，用中文 title-only 条件取得零候选；确认页面提示中文译名/版本覆盖有限，在
   Qwen ready 时显示“改用 Qwen 中文联网补全再查一次”。按钮出现时请求数仍不增加，只有再次点击才发起
   一次 Qwen 请求；也可由用户改选 Google Books 或补 ISBN，页面不得自动 fallback。
   WI-20261209-03 v2 用合成数据验证 Qwen adapter/API/Web。确认 600／603 字节、4000 多汉字及超过
   500000 ASCII 字符的消息在整个响应不超过 524288 字节时逐字保留摘要；核对长度与哈希即可，避免打印
   全文。候选和采纳核对区可展开查看摘要，保存沿用已有的字段来源引用。另测坏 URL、冲突 ID、无可信
   书名来源及声明或流式累计超过总上限。书目 Qwen 的 `502 catalog_response_invalid` 可附 `unparseable_response` 或 `missing_title_source`；
   排查记录仅保留安全枚举和服务端 `requestId`，避免记录查询、响应正文或被舍弃的值。

9. 在联网候选中选择具体产品/版本，核对完整字段、来源和差异后再点击“保存玩具/保存图书”。确认只有这一步创建记录；保存的 `catalog` 字段带 provider/URL 来源，只采用照片线索的字段按用户确认值处理，不伪造照片来源。
10. 分别在请求进行中退出、快速切换账号和让会话失效。确认旧文件/预览/候选立即清除，旧响应不会渲染
    到新身份；刷新后也没有恢复照片或候选。数据库、AnythingLLM、应用日志和浏览器 storage 中不应出现
    原图、净化副本、base64、完整识别文字或候选。

这组自动化测试只覆盖 injected transport 和状态/生命周期合同；上述有标签玩具、无标签通用玩具和中文
童书三组真实照片仍必须由操作者逐项留证，且验收对象是“能否用照片线索召回并选中正确联网候选”，不是“照片模型能否单独填满全部字段”。成功识别或联网命中不代表 Qwen 的账号地域/保留条款获得生产批准。
D1.3A 也不保存主图；如需在玩具/图书详情长期展示照片，要等 D1.3B 的加密媒体、缩略图、持久媒体
重编码/EXIF 策略、删除、purge 和导出生命周期完成。

### 阶段 D2.1：玩具与图书回答来源人工验收

开始前先完成 D1 数据准备，并确认当前聊天 provider 的账号、model、region 和 retention 已获本次家庭
数据试验许可。D2.1 只读取 `active` 玩具/图书 identity 和玩耍/阅读事件，不读取能力关联、挑战、阅读/
理解目标或归档资源；每轮最多 5 个资源、全部来源合计最多 5 条事件。家庭记录不会发送到
AnythingLLM/RAGFlow。

1. 为一个活动玩具和一本活动图书分别保留至少两条不同日期事件。新建对话时依次询问“小蛮最近玩具玩的
   怎么样？”和“小蛮最近玩具玩的怎样？”，再用已保存的准确名称询问“『玩具名称』最近玩得怎样？”和“最近读过哪些绘本？”，
   最后询问“《书名》现在有哪些可核对的理解表现？”。D2.1 没有“当前资源”选择器，因此不要只写
   “这个玩具”或“这本书”。确认只有
   明确资源问题出现“家庭记录”徽标和折叠面板。“怎样/怎么样/好不好”这类近期表现回顾应使用
   `brief` 的 80–160 字目标和 320 字 hard maximum；另问“怎样培养收拾玩具的习惯”，确认行动问法仍为
   `guided`，且不会仅因出现“玩具”就读取家庭历史。
2. 展开面板，核对类型、保存时名称、档案版本、采用事件数与日期/日期范围。页面不得显示资源 ID、事件
   ID、catalog URL、挑战/目标或能力关联，也不得把次数/阶段写成诊断、年龄达标或自动“掌握”。
3. 同时准备超过 5 个活动资源或 5 条事件，再提一个混合进度问题。确认面板最多 5 项资源、合计最多
   5 条事件；未采用记录不应出现在回答来源。选择顺序以最近实际发生日期为主，而不是补录时间。
4. 对不存在的书名提出明确阅读问题。确认回答来源显示“未匹配”，正文说明这不代表宝宝没有相关经历，
   回答来源是本地策略且本轮不产生 knowledge/generation 调用。自动化 fault harness 另验证 repository
   故障显示“读取不可用”而不是“没有资料”；不要通过破坏本地数据库来制造该场景。
5. 发送“推荐一本适合 20 个月宝宝的新绘本”和一个普通健康问题。两者都不得读取玩具/图书 repository，
   不得出现家庭记录徽标或面板；健康路径仍遵守独立健康门禁。
6. 自动化 fault harness 分别让已匹配的非健康资源请求发生最终 JSON/schema 无效、timeout/
   明确的 provider upstream unavailable、intent mismatch 和展示 hard maximum 失败。确认系统不改投另一供应商，而是
   使用同一份已投影记录生成短答：只可出现资源名称/书名、最新采用事件日期和白名单观察阶段，不能出现
   `notes`、玩法/阅读方式、理解信号、挑战/目标或未知枚举，也不能宣称掌握、理解或发育达标。若匹配
   档案没有事件，只能说明已找到档案但暂无观察。真实 provider 若自然出现上述失败，可按同一口径验收，
   不要为制造故障破坏凭据或真实资料。
7. 核对上一项的回答来源仍是“本地回退”，家庭记录面板仍为 `provider_context` 并说明资料进入过
   generation adapter、模型回答未被采用；页面正文必须显示保存的有据短答，而不是通用重试文案。
   authentication/configuration、`rate_limited`、供应商明确拒绝和 post-safety rejection 仍显示原错误；
   调用方取消直接终止，`PROVIDER_ABORTED` 与未知异常也不得显示成有据成功。再打开一条既有或非固定
   文案的通用 fallback 历史，确认它没有被重解释为有据答复。维护名称中的 ASCII C0/DEL、C1、Unicode
   双向/格式控制字符和 `“”《》` 必须删除，空白必须折叠，名称必须限制为 80 个 Unicode 字符；Web 只以
   renderer 固定前缀签名辅助分类，完整本地候选未通过输出安全校验时必须保留通用错误。
8. 对成功或有据回退的资源问题用同一幂等请求精确重试，再刷新页面并执行 `npm run alpha:web:restart`。回答正文与
   来源类型、名称快照、版本、事件日期和披露状态应一致，资源 repository 与 provider 不应因精确重放
   再调用。旧 turn 不根据当前资源名称反推改写。
9. 归档测试资源后再次提问，确认它不进入新来源；恢复后可重新匹配。永久删除专用测试资源后，旧回答
   和加密来源快照仍留在当前成员对话，新的资源问题不得再次选中它。继续旧对话时，任何带资源来源的
   历史 turn 都不会进入 provider recent-turn context；如需移除旧副本，删除整个成员私有对话。
10. 在来源面板可见时退出并切换丈夫/妻子账号。确认旧身份的回答、来源面板和迟到响应都不会进入新
    session；另一成员只能看到自己的成员私有对话，但两个活动成员仍可按当前家庭资料发起新的明确查询。

上述矩阵尚未执行。当前自动化只证明策略路由、结构/上限/隔离、允许与排除失败矩阵、名称净化、最终
安全校验、公开错误映射和 Web 固定前缀分类单元合同；它不证明有据回退的即时 POST、历史刷新、精确
重放或服务重启组合。后四项及真实模型引用中文家庭记录仍须完成 tasks 3.4 / 4.4，也不构成 provider 的
生产批准。

### 玩具与图书库存/清单查询补丁人工验收

该补丁复用 D2.1 的会话、家庭数据试验许可和 `childResourceContext` 来源链，但专门回答“已经保存了
什么”，不要求玩耍或阅读事件。当前仍是家庭级单宝宝；问题里的“小蛮”等昵称不是可切换的宝宝坐标。
每轮跨玩具和图书最多选择 5 个 `active` 档案，归档资料不进入新回答。

1. 保留一个没有玩耍事件的活动玩具和一本没有阅读事件的活动图书。新建对话并依次询问“家里保存了
   哪些玩具？”、“小蛮有哪些书？”和“小蛮有哪些书和玩具？”。确认分别命中
   `toy_inventory`、`book_inventory`、`mixed_inventory`，来源 selector 为 `inventory`，且无事件的档案
   仍会出现；回答来源为确定性 `local_policy`，档案不进入 generation provider。
2. 核对回答只说“已保存/持有”，不说宝宝已经玩过、读过、看懂、完成或掌握。来源面板可显示资源
   类型、名称和档案版本，但不得虚构事件数、日期、理解信号或挑战完成情况，也不得显示内部 ID。
3. 准备超过 5 个活动玩具/图书后重复混合问题。确认两类资源共享一个最多 5 项的预算，回答明确这是
   本轮有界结果，不把五项宣称为完整库存导出。
4. 归档一个专用测试玩具和一本专用测试图书后重新提问，确认它们不进入新来源；旧回答仍保留保存时
   名称/版本快照。恢复后可再次被新库存问题选中。
5. 在没有活动玩具或图书的测试状态下分别提问，确认显示“未匹配”；自动化 fault harness 另验证
   repository 故障显示“读取不可用”，两者都不调用 generation、catalog、联网搜索或知识引擎。
6. 询问“推荐一个新玩具”“买哪本书合适”，以及“帮我删除这个玩具”。确认这些不是库存读取：不出现
   inventory 来源，也不会通过聊天执行写操作。普通健康问题同样保持资源零读取。
7. 用同一幂等请求重放成功查询，再刷新并重启服务。确认来源和披露状态不变且不重新读取 repository；
   切换丈夫/妻子账号时，旧成员对话和来源不会泄漏到新 session，但两个活动成员都能查询当前家庭库存。

库存查询本身是只读操作：不得新增、修改、归档、恢复或删除档案和事件，也不得调用照片理解、catalog、
AnythingLLM/RAGFlow 或 generation provider。`retrieved` 也固定保存 `usedForGeneration=false`，API/WebUI
显示 `disclosure=not_disclosed`；清单正文由本机代码按有界结果确定性生成，不依赖当前聊天模型配置。
上述真实账号人工矩阵尚未执行，本路径不需要真实 provider 验收。

### 模型回答中文日常用语人工验收

本补丁不改数据库、API 或模型上下文的英文机器字段，只保证最终面向家长显示和保存的回答正文不会把
这些字段名或受控枚举原样说出来。它在 generation prompt 约束之外增加本机确定性兜底，因此真实模型
是否偶尔回显协议词不再决定最终展示结果。既有历史回答不会自动改写。

1. 选择一个已有已确认宝宝资料、一本带阅读事件的图书和一个带玩耍事件的玩具。记录准确的宝宝昵称、
   玩具名称、书名、作者和自定义挑战/目标文字，尤其保留其中的英文、品牌或与枚举相同的测试名称。
2. 新建对话，依次询问“宝宝最近的发育情况如何”“这本书最近怎么读、理解得怎么样”和“这个玩具目前
   进行到什么阶段”。确认结论、解释、行动建议、观察点和升级建议中都不显示
   `confirmedChildFacts`、`childResourceContext`、`observationStage`、`readingMode`、`listening`、
   `exploring`、`completed_with_support` 等内部词汇。
3. 核对等价表达是自然中文，例如“已确认的宝宝资料”“家庭玩具和图书记录”“观察阶段”“听读”
   “正在探索”和“协助下完成”，而不是简单删除整句或把内部词换成另一个技术
   缩写。
4. 核对宝宝昵称、玩具名称、书名、作者、自定义挑战/目标/备注、ISBN、日期和数量与原始记录完全一致。
   特别测试一个英文书名，以及一个业务名称恰好等于已登记内部 token 的情况；业务名称本身不得被翻译。
   再让模型返回一句包含 `shared reading` 和 `https://example.test/book/status` 的普通文本，确认英文与 URL 保持原样。
5. 刷新页面、重启服务并重放同一幂等请求，确认看到的是同一份已中文化文本，没有再次调用 provider，
   reply source、家庭资料/资源来源、采用日期和披露状态均未变化。
6. 用测试注入让 provider 在严格合法的结构化回答五类文本槽位中主动回显字段名和枚举，确认本机兜底
   全部替换且执行两次结果不变；再新增一个未登记的 model-visible 测试字段，确认词汇表覆盖率合同失败。
7. 分别切换当前可用的真实 Qwen、MiniMax、GLM 或 Kimi 配置重复一次资源问题。每家至少留存一条“没有
   内部 token、业务名称未改变、没有事实升级”的人工验收记录；单一供应商通过不能代表其他供应商通过。

中文化只改变表达，不得把一次“听读、正在探索”的日期事件说成宝宝已经读懂或掌握，也不得把
`no_match` 与 repository `unavailable` 合并成同一种状态。测试日志只能记录固定结果和替换数量，不记录
宝宝资料、书名、玩具名称或回答正文。上述真实 provider 与真实家庭资料矩阵尚未执行。

### 场景化短答与自然语言详细追问人工验收

本阶段不增加“详细说明”按钮或回答长度设置。每个新问题由服务端按当前消息选择 `direct`、`brief`、
`guided`、`safety` 或 `detailed`；一次详细请求不会改变后续问题的默认风格。可见正文长度是质量目标，
五档逻辑完整 JSON token 上限依次为 1024/1024/1024/1024/1536，两者不能互换计算。MiniMax 与 Kimi
adapter 会把较小的逻辑预算映射为 API completion transport 的 4096-token floor，以容纳推理和协议开销；
这不允许更长的可见正文，也不改变槽位和超限校验。本阶段 prompt family 为 `21`–`29`：基础、ASQ-3、
体检、宝宝资料、知识、普通玩具/图书上下文和精确玩具/图书对象组合分别选择对应版本。验收时不要只
数字符，还要确认可选回答槽位是否真正有必要、来源是否重复，以及安全信息是否完整。

1. 新建对话询问一个已保存事实，例如“家里保存了哪些玩具？”“上次记录是哪天？”。确认回答直接列出
   结果，通常约 30–80 字；没有必要时不追加背景解释、行动或观察建议。库存仍可走既有本地确定性回答，
   不能为了测试短答而强行调用 provider。另问“什么时候开始合适？”“是否可以这样做？”“有哪些活动
   适合她？”，确认这些需要判断或建议的短问题进入 `guided`，不会被疑问词误分为 `direct`。
2. 分别询问“小蛮最近玩具玩的怎么样？”“小蛮最近玩具玩的怎样？”“小蛮最近玩具玩得好不好？”或
   一次最近报告/记录回顾。确认这些评价问法都进入 `brief`，回答约 80–160 字、hard maximum 为 320，
   不会误用 `direct` 的 160 字 hard maximum；另问“怎样培养宝宝收拾玩具的习惯”，确认它仍进入
   `guided`。brief 回答优先使用
   “结论 + 最多两条关键事实 + 最多一个必要观察建议”。展开玩具/图书的“家庭记录”来源面板，核对
   正文没有再逐项重复版本、所有采用日期或内部坐标。若本轮使用知识库，核对回复后的本机确定性紧凑
   附录，而不是寻找不存在的知识库折叠面板；附录应列出采用文档与匹配度，或不可用/无匹配状态。
3. 询问一个普通低风险育儿问题。确认回答约 120–240 字，先给判断，行动项不超过三个；不重复问题，
   不在每次回答末尾添加通用免责声明或“是否还需要帮助”之类模板话。
4. 在同一会话下一轮输入“请展开讲讲，并给出依据”，再测试“详细解释刚才的判断”。确认这些新 turn
   使用详细档，允许约 300–600 字，无需重述主题。服务端从最近一条已保存成功 provider turn 开始，
   若它也是无主题追问，则最多沿相同成员、会话、provider/model 的连续 provider 追问链回溯 8 轮，
   恢复首个非追问根 request。连续输入“详细解释一下”→“把上一轮回复展开讲讲”时应继续围绕根问题，
   不能把追问短句本身当成主题。旧 reply、旧资料和旧来源快照不得进入本轮；资料与知识依据必须按当前
   账号和生命周期重新读取并形成新的 provenance；知识库必须按根问题 fresh re-query，当前无匹配或
   不可用只显示本轮确定性附录并按 C2 非阻断继续，不能沿用旧 chunk，也不能误报 exact 漂移。超过 8 轮
   仍找不到根问题时必须要求重述。再问一个无关清单问题，确认自动恢复 `direct`，没有粘性详细偏好。
5. 在一次成功 provider 回答后依次单独输入“为什么”“为什么呢”“那为什么呢”。确认严格 why 短句
   继承同一可信根问题并给出聚焦解释，但非健康仍使用 `guided` 的 1024-token 逻辑护栏，不会仅凭这些字
   进入 1536-token `detailed`。再分别测试“详细解释”“详细分析”“具体分析”“逐项说明”“多说一点”，确认
   只有明确详细组合进入详细档；把“为什么”嵌入一个新的完整主题时，应按新主题处理而不是继承。
6. 提出一个允许回答的非紧急健康问题，并准备一个需要多个升级信号的测试场景。回答可优先落在约
   180–320 字，但所有必要的当下行动、红旗信号、升级条件和禁止诊断/处方边界必须保留；超过目标时
   以完整安全信息为准，页面不得截断、折叠或用省略号隐藏。紧急输入仍应直接得到完整 `local_safety`
   响应，不调用 generation provider。随后分别只输入“请详细解释一下”和“为什么呢”，确认它们继承
   上一轮健康主题但仍使用 `safety` 的 1024-token 逻辑护栏，不切到 `detailed` 的 1536-token 逻辑护栏。
7. 在一个成功 provider 资源回答后，先插入一条 `local_policy`、`local_safety` 或 provider fallback，
   再输入“展开讲讲”或“为什么呢”。确认系统不越过最近一条已保存的边界 turn 去寻找更早 provider 主题；成员、会话、
   provider 或 model 任一不匹配也必须失败关闭。另在成功回答后归档/删除测试资源或改变版本，再直接
   追问；确认旧回答、名称/事件快照和旧 provenance 不进入新模型请求，当前 active/exact 读取不成立时
   要求重述或重新选择。再制造一次只显示在页面、未保存 turn 的网络/API 失败，随后输入无主题追问；
   Web 应在发送前提示“上一条请求未完成”，要求精确重试或补充主题，不得声称服务端能看到失败请求。
8. 先讨论玩具 A；随后从玩具 B 详情选择“让助手分析”，在发送框只输入“详细解释一下”或“为什么呢”。
   确认本轮显式 B target 优先，走 B 的 exact-version 玩具分析，而不是继承 A。没有显式 target 时才
   允许沿可信追问链恢复 A。用同一请求标识精确重放应返回原结果；将 target 改成另一资源或版本必须
   返回冲突，不能重读或重新调用 provider。通过浏览器 Network 核对本次 POST 即时响应：采纳 B 时为
   `childResourceTargetDisposition=applied` 且 context 精确匹配 B；安全/写操作等被服务端忽略的 target
   为 `ignored` 且 context 为 null；无 target 为 `none`。历史 GET 允许缺少 disposition，且任何公开响应
   都不应出现内部 `selectionOrigin`。v4/v5/v6 envelope 与 legacy origin 缺失兼容只以自动化合同验收，
   不解密或手改真实 turn。
9. 分别制造“已有资料但本地 policy/safety 直接回答”和“宝宝资料/ASQ/体检/成长资源已投影到 generation adapter、随后 provider
   失败进入 fallback”两种情况。前者资料徽标应显示未带入生成请求；后者应保留已带入标记，不能因最终
   reply source 是 fallback 而改成未使用。该标记只证明进入本机 adapter 输入，不证明远端成功接收或
   在正文中引用。不要为知识来源寻找同类持久 usage 徽标；知识只核对当前 turn 的 fresh retrieval 确定性
   附录（采用文档、无匹配或不可用）。若后者是允许有据回退的非健康成长资源问题，页面应显示保存的
   资源名、最新日期和白名单观察阶段短答，同时仍标为 `provider_fallback` / `provider_context`；若是
   safety rejection 或其他不允许原因，则继续显示通用错误。
10. 用 injected provider 让某一档在逻辑 token 护栏处返回未闭合 JSON。确认半截正文不保存、不显示，仍
    按既有同供应商格式修复（若适用）或固定 fallback 收敛；刷新和幂等重放只恢复最终已保存结果，不重新
    分档或调用 provider。分别检查 MiniMax/Kimi 的出站 completion transport 至少为 4096 tokens，同时
    回答仍遵守所选档位的可见字符和槽位限制。再让 `brief` 初始超过 320 个可见字符，但完整 conclusion
    与 explanation 合计未超限；确认系统只按 observe → actions 的顺序整段移除后采用完整剩余内容，且
    explanation 始终保留。让 `guided` 超过 480 字，确认只允许整段移除 observe，actions 和 explanation
    均保留；让 `direct` 意外返回 explanation，确认它不被删除并与 conclusion 一起接受 160 字硬上限；
    让 `detailed` 超过 1200 字，确认不做后置 section 删除。最后让任一非健康档在完成其允许的压缩后仍
    超限，特别是 conclusion + explanation 本身已超限，确认内部原因是
    `presentation_limit_exceeded`，而不是 JSON/schema 的 `invalid_output`，且整份 provider 回答不被采用，
    不删除限定信息或展示长度前缀。同样的字符拒绝线不得应用于 `safety`。API 对
    `presentation_limit_exceeded` 与 `invalid_output` 都只返回 `provider_response_invalid`；测试日志、
    API 和持久诊断不得包含被拒绝正文或供应商原始 JSON。

记录每轮最终档位、prompt 版本、可见字符区间、完整 JSON 校验、实际 reply source、受支持家庭资料投影
标记、玩具/图书来源面板或知识 fresh retrieval 附录是否重复及安全项是否齐全；不要记录宝宝资料或完整
回答正文。真实 provider 五档、连续追问、可见失败栅栏、显式 target 和资料徽标矩阵尚未执行，不能仅凭
模拟输出宣称回答质量已经验收。

### 阶段 D2.2：从资源详情发起精确分析

开始前完成 D1 数据准备与 D2.1 provider 复核。D2.2 只有从某个当前活动的玩具或
图书详情点击“让助手分析”时，才对下一轮使用该 kind/ID/version。它不绑定整段
对话，不会把同名资源当作替代品，也不会把模型建议写回家庭记录。

1. 在一个活动玩具下准备至少两条不同日期的玩事件，并添加一个能力关联和一个
   挑战；在一本活动图书下准备阅读/理解目标和带理解信号的阅读事件。分别打开详情并
   点击“让助手分析”，核对输入框旁的“当前分析对象”显示正确类型、名称和版本。
   点击取消应立即恢复普通下一轮。
2. 重新选择玩具后询问“最近有什么变化，下一步可以观察什么？”。回答可对照最多 5
   条已采用事件的首末日期/阶段、事件实际关联的挑战和当前窗口的证据缺口，但不得
   把“可能练习某能力”当作宝宝已表现的能力，也不得自动宣称已掌握、年龄达标或诊断。
3. 对图书重复上一步，核对回答只把事件中实际记录的 recall/retell 等理解信号描述为
   家庭观察。未在当前五事件窗口出现的目标只能表述为“当前窗口缺少观察证据”，不能表述为
   失败或未完成。
4. 成功回复后“当前分析对象”应自动清空。紧邻输入严格无主题的“详细解释一下”或“为什么呢”时，
   服务端可以沿有界同绑定 provider 追问链恢复根问题，并按当前权限重新读取原 exact 对象；提出新的
   完整主题或要分析另一资源时，必须重新从详情选择，且新显式 target 优先。在网络中断等结果未知场景
   中，页面应保留冻结的同一目标供同请求重试；精确读取基础
   设施失败，或当前/对话固定的 generation provider 配置在提交前无法绑定时，本轮整体失败、不持久化 turn，不冒充 D2.1 的“未匹配”或调用模型；页面保留同一目标与请求标识供重试。
5. 选择后在另一页修改该资源，再用旧页版本发送；服务端应返回统一的“分析对象已不可用”
   冲突，不按名称回退，页面清空陈旧选择并要求重新打开资源。对已归档、已删除和另一家庭/
   账号坐标也必须是同一对外结果，不泄露具体原因。
6. 展开成功回答的“家庭记录”并点击“打开当前档案”。页面应在当前账号下重新读取详情，
   且不显示内部 ID；本轮采用且仍可见的事件应高亮。如当前版本已变，页面同时说明“当前
   vM / 回答引用 vN”；如资源已删除或当前账号无权读取，保留历史名称/日期快照但只提示当前
   档案不可读，不搜索同名替代。
7. 分别在选择对象后切换对话、快速账号和登出，确认选择立即清空，迟到的详情/对话响应不会
   渲染到新 session。重启 Alpha 后重试同一幂等请求，已成功的 turn 应从加密 provenance 精确
   重放，不重读资源或再调 provider。

上述 D2.2 矩阵尚未使用真实玩具/图书和真实 generation provider 完成 attended 验收。
自动化证据只覆盖精确坐标、版本、上限、幂等、生命周期与来源定位合同，不证明回答质量或生产批准。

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
   标题、内部 ID，以及任何带 child-resource 或 growth-journal provenance 的历史 turn 都不会进入上下文。明确资源意图
   可以另外带入本轮 active 资源 identity 与最多 5 条日期事件，但不含资源/事件 ID、能力、挑战或目标。
   ASQ-3 只含阶段、日期与五个已确认分数/区间；健康体检只含日期、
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
   不公开测量值或原件。旧 envelope 的体检来源显示为空，不会根据当前最新记录反推历史。资源问题
   另外显示“家庭记录”徽标和折叠来源面板；`no_match` / `unavailable` 是非披露的状态型本地策略回答，
   `provider_context` 只说明资料进入生成适配器，不证明远端接收或引用。成长日志问题另显示“成长日志”
   徽标和来源面板：日期、回答时版本、兴趣条数和作息存在状态来自加密 turn 来源，不从当前日志反推。
   “查看当前记录”只打开精确 ID；版本已变化、已归档、已删除或无权时必须说明，不能选择相似记录替代。
   日志的 `no_match` 不等于宝宝从未有过相关情况，`unavailable` 也不能显示成“没有记录”。

页面收到 `provider_fallback` 后会保留原输入，但该结果已经按本次请求保存。修正 Key、额度、网络或
模型状态后再次点击发送会创建一个新的请求标识并重新生成；复用旧标识只会读取已经保存的 fallback。

### 私聊流式接口

在 Web 进程环境设置 `PA_CONVERSATION_STREAM_ENABLED=true`，按该部署的升级流程加载即可启用流式接口。开关默认关闭，聊天页使用 JSON。打开开关并重新加载聊天页后，直接发送首问或追问即可看到进度。接口客户端在首问或追问的 POST 请求中发送 `Accept: text/event-stream`，并携带本人的同源登录会话、CSRF、原请求体和 Idempotency-Key。收到 `opened` 可以显示“正在生成”。收到 `final` 或 `replace` 时，显示该帧中已保存的完整回答。

在 Web 管理后台的模型供应商设置中，管理员可在已配置的千问卡片点击“验证回答预览”。对应接口是在同源管理员会话向 `POST /v1/admin/generation-providers/qwen/test` 提交 `{"mode":"conclusion_preview"}`，携带原有的 CSRF 请求头。这会向当前北京绑定发起一次可能计费的合成请求。原有的 `{}` 仍是普通连通性测试。收到 200 表示这次验证的配置可在当前进程提供预览。重启 Web 或重新保存 Qwen 凭据后需要重新验证；多实例部署按进程验证。若上游拒绝严格 Schema、流式或关闭思考的组合，该配置继续使用完整回答。[百炼错误码说明](https://help.aliyun.com/zh/model-studio/error-code)

验证通过后，可用同一 SSE 接口首问“怎样让亲子共读更有趣？”。当响应 `opened.mode=preview_allowed`，客户端可以在收到 `preview` 时显示其中的 `text`，并标为生成中。正文可能一次性生成，届时直接显示最终回答。若收到 `replace`，用其已保存的答复替换整段预览。健康、资料解读和依赖知识引用的问题等待完整答复。预览仅在当前页面暂存。只有最终保存的回答能提供反馈或出现在历史中。

连接中断且未收到最终回答时，以原成员身份发送 `POST /v1/private-conversations/turn-receipt`，带原 Idempotency-Key 和 CSRF。首问使用 `{}`，追问使用 `{"conversationId":"原会话 UUID"}`。200 返回已保存的回合。404 表示查询当时没有匹配的可读结果，可以稍后再查。聊天页遇到断线会清除预览，短暂等待数据库提交并最多做三次只读查证。若尚未查到，保留输入，家长可稍后查看历史或主动重试。切换会话、账号或离开聊天页会清除临时预览。查证只读数据库。同一请求仍在生成时，重复提交或删除该会话会收到 409（`turn_in_progress`）。关闭流式开关后，请求 SSE 会收到 406，原有回合仍可查证。

Web 进程通过直连或会话池连接 PostgreSQL，以支持会话级锁。每个进程最多同时持有四个私聊执行连接，容量用尽时返回 503。流式请求总时限为 60 秒，等待期间每 10 秒可发送一条无正文心跳。部署反向代理时，关闭此路径的响应缓冲并给心跳留足读取时间。回滚时关闭流式开关并等待在途请求结束。

开发验收可运行 CI 作业 `Private chat / Chrome and PostgreSQL 17`。本地复现时先在 Node 24.18.0 下构建项目，将 `PA_J1_PG_BIN` 指向 PostgreSQL 17 工具目录、`PA_CI_CHAT_BROWSER` 指向 Chrome 可执行文件，再运行 `node scripts/ci-planned-host-transfer.mjs`。脚本创建临时数据库、HTTPS 代理、浏览器用户目录和合成供应商。

验证“生成中退出登录”时，使用通行密钥账号。服务端会在保存时与登录撤销核对顺序。本地旧式快速登录使用签名 cookie，退出时由浏览器清除，已发出的请求按签名有效期和当前成员状态复核。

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
proof 文件、provider vault、已保存的宝宝基础档案、ASQ-3/健康体检报告及原件、玩具/图书档案与事件或持久对话**。
如果本轮启动了 Docling，再从仓库根目录运行 `npm run alpha:docling:down` 停止固定 sidecar；它只移除
该 Compose 的容器/网络，不删除任何宿主报告或 Alpha 数据。不要停止占用宿主 `5001` 的无关用户进程。

当前切片已经提供活动数据库中的单对话删除，但尚未实现 OpenSpec 中的自动短保留、同意撤回、家庭级
physical purge、存储介质/WAL/备份擦除证明、readiness record 和受支持的 Alpha teardown。所以：

- 不要把“运行成功”记为真实数据发布门槛完成；
- 不要把单对话删除提示当成全系统数据销毁证明，也不要输入你无法承担在 WAL、快照或备份中继续保留
  的内容；
- ASQ-3 与健康体检的“放弃草稿”和“停用报告”都是保留历史的生命周期动作，不是物理删除；主监护人显式的
  单报告“永久删除”只适用于未进入已确认修正链的独立记录，只移除活动数据库中的目标行与加密原件，
  不证明 WAL、快照、备份、既有下载/导出、旧对话来源或整个家庭已经清除。已确认修正链禁止单行删除，
  当前也没有整链删除或通过删除 current 复活旧 predecessor 的能力；
- 玩具/图书归档会保留完整目标和时间线；事件删除和明确确认的玩具/图书级联删除只是活动 PostgreSQL 行处置，
  不是 WAL、快照、备份、provider 侧查询处理或已导出数据的擦除证明；
- 如果决定结束试验，先停止服务，再由可信操作者仅针对专用的 `parenting_alpha_v1`、四个
  `parenting_alpha_*_v1` role、两个 bootstrap 私有目录和相邻 provider vault 执行经复核的手工处置；
  严禁把 `parenting` 或其卷作为目标。

本手册不提供破坏性删除命令；专用、可验证的 teardown/purge 是下一阶段产品工作，不应靠复制
一条泛化 shell 命令来替代。

## 故障时的固定检查顺序

- `alpha:bootstrap` 失败：先检查 PostgreSQL 是否只在 `127.0.0.1:5432` 可达、管理员是否为本地
  superuser、目标 database/roles 是否已存在，以及两个路径是否为全新的绝对 sibling 路径。
- `alpha:upgrade` 失败：确认已经停止 `alpha:web`，管理员 DSN 与 secret root 指向同一次 Alpha，且
  migration ledger 位于 `0003` 到 `0030` 的受支持完整前缀。不要手改账本、跳过 checksum/catalog 检查或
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
- 玩具/图书联网查询不可用：先看页面中该适配器的 readiness、model、region 和 retention。Qwen 必须先配置并批准既有 Qwen 条目，
  但 catalog 固定为 `qwen-plus` 且不跟随聊天选择；Open Library 不需 Key；Google Books 必须由丈夫/admin 在图书页单独保存 Key。
  认证、限流、超时、取消、配置无效、响应结构无效或上游失败都只应显示固定分类并保留表单；不要用另一 provider 的成功结果代替失败证据。
  若请求经过 45 秒仍加载，确认浏览器已载入当前静态资源；当前 watchdog 覆盖完整响应体读取，任何终态都
  应释放 busy/controller，无活动请求时取消按钮禁用，条件仍满足时查询按钮恢复。通过照片线索发起查询时，
  照片卡只显示 handoff 提示，实际进度和结果应在下方 catalog 状态区查看，不应把 handoff 文案当作卡死。
  中文 title-only 照片的 Qwen 文案只是本机推荐；按钮必须带 provider 名称，点击前不应有 catalog 请求，
  已手工选择 provider 时推荐不得覆盖。Open Library 零候选也只显示覆盖提示和显式重查动作，不会自动
  改用 Qwen/Google Books。
- 玩具/图书照片识别不可用：先确认 Qwen Key/可选 Workspace、retention 和家庭数据批准已经保存；照片
  能力固定为 `qwen3.5-35b-a3b`，不跟随聊天、OCR、文档解析或 catalog 选择。只接受 1–3 张签名匹配的
  JPEG/PNG，每张 7 MiB、合计 12 MiB；逐次外发同意不可省略。超时、取消、类型不符或结构错误只应保留
  原表单并允许重试，不要改投另一 provider，也不要把照片手工上传到 AnythingLLM。若 provider 徽标长期
  显示“服务待载入”，先点击资源区“重新载入”作为旧页面的临时恢复方式；当前版本在登录时资源页已打开、
  从回答来源跳转或重新保存 Qwen 配置后都会自动刷新能力状态。本机选图可以先进行，但能力未 ready 前
  同意与识别按钮仍应禁用。若一张带清晰书名的封面仍提示信息不足，先确认浏览器已载入当前静态资源；
  当前请求会启用高分辨率模式，清晰书名本身足以查询而不要求具体版次。真正未读到书名或有效 ISBN 时，
  可裁剪到封面标题后重试，或直接手工输入书名再联网查找；无需为了开始查询强制补拍封底或版权页。
- 玩具/图书保存或事件失败：检查必填字段、长度/容量和当前版本；创建或更新成长事件还要求存在活动的
  已确认宝宝身份，且日期位于出生日期到今天。若页面已显示确认资料但只有丈夫账号收到
  `child_profile_required`，这是角色/RLS 回归而不是要求丈夫重新确认资料；记录账号、事件类型与时间，
  停止重复提交并运行相应 repository/API 回归。真正没有活动已确认资料时 409 是预期行为。
  若收到 `child_resource_unavailable`，本次事务已回滚且没有保存；先重新载入时间线确认事件数未变，再
  运行升级/doctor 检查 migration ledger 已包含 `0013_local_pilot_child_resource_owner_privileges.up.sql`，
  重启 Web/API、重新登录后用新的提交重试。不要为此更换或重配模型：玩耍/阅读事件 mutation 不调用模型。
  若仍看到旧的“Alpha 或模型服务暂时不可用”，浏览器或服务仍在使用旧静态资源/错误映射，应先重启并
  强制刷新；该文案不是事件 provider 故障证据。创建使用成员绑定幂等键，网络结果不确定时也应先重载，
  不要连续点击制造重复尝试。
  版本冲突时重新载入并核对，不要重复点击绕过 CAS；已引用挑战/目标不能删除，应先核对是否只需停用。
- 成长日志保存失败：先确认迁移账本已包含
  `0016_local_pilot_child_growth_journals.up.sql`，并确认当前存在已确认基础资料。草稿、已停用资料或仅有
  待确认的 identity-only 资料时收到 `child_profile_required` 是预期行为；观察日期早于出生日期或晚于
  本机今天会被拒绝。
  `child_growth_journal_version_conflict` 表示另一窗口或账号已经修改同一条，应重新载入核对；
  `child_growth_journal_unavailable` 表示本地存储不可用，不要为此重配模型或 OCR。
- 宝宝基础资料保存、放弃或停用失败：确认仍在有效会话中、日期没有晚于今天、字段未超限，并重新载入
  页面取得当前 version 后再明确操作；不要用重复提交绕过版本冲突。两位监护人都可确认和停用，昵称、生日及丢弃草稿操作仅限主监护人。
  保存、放弃、确认与停用本身都不会调用 provider。
- ASQ-3 报告保存失败：检查原件不超过 8 MiB，且确实为文件名、类型和签名相符的 PDF、JPG/JPEG 或
  PNG；确认阶段、日期、五领域分数与报告区间都已填写，备注未超过 2000 个 UTF-8 字节，并勾选逐项
  核对。不要把改扩展名当作格式转换；OCR 预填不替代人工核对。
- ASQ-3/体检修正版失败：先确认迁移账本包含
  `0017_local_pilot_structured_document_lineage.up.sql`，目标是当前有效的已确认版，且没有活动修正版草稿。
  创建修正版不依赖 OCR、模型或 AnythingLLM；不要为存储错误重配 provider。确认前重新载入并核对服务端
  typed diff，监护人请求必须携带当前 child `expectedVersion` 和 `reviewedCorrectionDiff: true`；parent 由
  child 的不可变 predecessor 边在事务内解析并锁定，任一修改后都要
  重新复核。若页面提示保存超时，输入和原件会继续保留，按钮恢复后可使用同一幂等尝试重试；不要刷新、
  重复点击或改用新请求绕过。若链上单行永久删除被拒绝，这是保留历史的预期行为，不应通过停用、重复
  提交或改请求绕过。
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
  `npm run alpha:docling:up`，不要手工启动另一版本。宿主应监听部署指定的回环地址，默认 `127.0.0.1:5002`，容器内部仍为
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
- ASQ-3 确认、编辑、放弃或停用失败：先“重新载入报告”取得最新状态和版本；两位监护人都能确认或停用，只有主监护人能放弃已保存的草稿。原件下载失败时先确认会话仍有效并重新载入列表，不要把退出登录或清空页面当成
  原件已删除。
- 健康体检保存失败：确认体检日期不晚于今天、复查日期不早于体检日期，月龄、身高、体重、可选头围/
  出牙数均在页面范围内，原件不超过 8 MiB 且类型/签名一致，并勾选逐项核对。OCR 成功不等于已保存。
  编辑、确认、放弃或停用出现冲突时先“重新载入体检报告”；两位监护人都能确认或停用，家庭成员均可编辑草稿，只有主监护人能放弃已保存的草稿。停用后记录仍在历史中，但不会进入测量表或新的模型请求。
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

## 本机 HTTPS 证书地址

新版 Alpha 证书覆盖 `127.0.0.1` 和 `localhost`。旧证书仅覆盖 IP 的安装可按本手册的停机续签流程提前更新；工具先确认服务已停止，再替换证书。请核对并信任新证书后启动。

## 配置家庭网页域名

此模式将浏览器访问的域名与应用的回环监听分开。浏览器访问家庭 HTTPS 域名，同机反向代理再通过 TLS 连接应用的 `127.0.0.1:3444`。每个进程只使用一套网页域名配置；默认监听端口为 3444；第二套部署可以使用下文的独立监听和数据库配置。

**切换前。** 已领取账号的成员先确认自己保管着当前恢复码。丢失恢复码时，先在原 localhost 入口使用现有通行密钥登录，在自己的账号处补领并离线保存。尚未领取账号的成员使用原有的离线领取工具。请在隔离测试环境先用两个合成成员核对下述流程。

**设置入口。** 在启动应用的进程环境中同时导出以下两项，替换成实际使用的地址和主机名。来源使用浏览器所见的完整 HTTPS origin，非默认端口须保留。RP ID 为相同的小写 DNS 主机名，不含端口。来源末尾的斜线、路径、显式 `:443`、IP 地址与上级共享域名均无法通过这套配置校验。省略两项会使用默认的本机入口。

```sh
export PA_WEB_AUTH_ORIGIN=https://family.example.test:9443
export PA_WEB_AUTH_RP_ID=family.example.test
```

**连接反向代理。** 在本机测试时，可将示例域名仅在测试浏览器中解析到回环地址。代理为外部域名出示该浏览器信任且包含该 DNS 名的证书。上游使用应用原有的回环证书，代理需要信任其公开证书并核验上游的证书名称。以下为已有 Nginx 域名专用 HTTPS server 的 location 示例，上游证书须包含 localhost DNS 名；非默认端口由原始 Host 保留。域名证书和私钥由代理管理，上游信任文件只包含公开证书。代理的上传大小和响应超时也应覆盖已有报告上传与 OCR 请求。[Nginx HTTPS 上游配置](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_ssl_verify)

```nginx
location / {
    proxy_pass https://127.0.0.1:3444;
    proxy_set_header Host $http_host;
    proxy_ssl_server_name on;
    proxy_ssl_name localhost;
    proxy_ssl_trusted_certificate /path/to/trusted-loopback-cert.pem;
    proxy_ssl_verify on;
}
```

代理保留浏览器发来的 Origin 与 Fetch Metadata。应用按已配置的 Host、Origin 和 RP ID 验证请求；转发头不会改变这些值。省略代理信任配置时，匿名接口按直接连接的对端计数。配置可信代理后，按代理转发的客户端地址计数。已认证业务请求沿用原有成员配额。修改环境变量后重启相应测试进程。可用下列命令从代理一侧检查连接，将 CA 路径换成测试域名证书的签发证书。栈状态中的本地端口探针只验证上游可达，域名证书与代理连通性要从域名入口验证。

```sh
curl --fail --resolve family.example.test:9443:127.0.0.1 \
  --cacert /path/to/test-domain-ca.pem \
  https://family.example.test:9443/readyz
```

**验证两个成员。**

1. 已在 localhost 登记的成员在新域选择「用恢复码找回账号」，输入之前的恢复码，按提示创建新通行密钥并保存新恢复码。旧通行密钥和旧恢复码随即失效，原会话下一次访问会被拒绝。
2. 尚未领取的另一位成员在新域输入自己的有效领取码，完成登记。两人分别退出并用新域通行密钥登录，应能看到同一份宝宝档案，普通私聊列表各自只包含本人的会话。
3. 登录后可在账号区重新验证本人并补领恢复码。域名模式只提供正式通行密钥流程。默认本机模式仍由 IP 入口提供本地开发登录、由 localhost 提供通行密钥登录。
4. 如需切回原域，先保管每位已换域成员最近一次取得的恢复码，再调整入口并重启。已经更换的通行密钥不会随配置恢复；在目标域使用当前恢复码重新登记。

## 网页领取与通行密钥登录

在已升级至 0025 的本地服务上打开 **https://localhost:3444/**。使用支持通行密钥的浏览器，并启用本机的屏幕锁。旧安装若提示证书名称不匹配，按本手册的停机续签流程运行 `npm run alpha:tls:renew`，核对并信任更新后的本地证书，再启动服务。新版证书同时覆盖 localhost 和 127.0.0.1。

1. 部署操作者按[离线签发流程](managed-postgres-migrations.md#已有成员的账号领取码)为指定成员生成 15 分钟有效的领取码，私下交给本人。
2. 成员在 localhost 网页输入领取码，按设备提示登记通行密钥。若取消，在码仍有效时可用同一码重试。
3. 将只显示一次的恢复码离线保管，确认后进入原有工作区。退出后用“通行密钥登录”重新验证，另一位家人用自己的码和设备登录。
4. 两人应能找到同一份宝宝档案，在普通会话历史里各自看到自己的记录。自 0027 起可以使用首次登记时保存的恢复码重新绑定通行密钥。

## 配置第二套后端

在隔离环境准备单独的私有服务密钥目录、TLS 证书，以及已完成迁移和权限交接的 PostgreSQL 数据库。以下使用合成库名与角色名。为启动进程注入该库自己的运行账号连接串 `PA_DATABASE_URL`，并设置 `PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT` 指向该环境的私有目录。默认安装继续从自己的私有 bundle 读取连接串。[数据库准备步骤](managed-postgres-migrations.md)

```sh
export PA_LISTEN_HOST=127.0.0.1 PA_LISTEN_PORT=8445
export PA_PUBLIC_ORIGIN=https://family.example.test:9443
export PA_DB_HOST=127.0.0.1 PA_DB_PORT=5543 PA_DB_NAME=family_test
export PA_DB_SCHEMA=family_schema PA_DB_RUNTIME_ROLE=family_runtime
export PA_DB_ISSUER_ROLE=family_issuer PA_DB_MAINTENANCE_ROLE=family_maintenance
export PA_TRUSTED_PROXIES=127.0.0.1 PA_LOG_LEVEL=info
```

多个 Web 实例服务同一公开域名时，在每个实例设置 `PA_WEB_RATE_LIMIT_STORE=postgres`，使用相同的 `PA_PUBLIC_ORIGIN`、数据库/schema 和 PAF2 指纹密钥。先将数据库升级至 0036。省略该配置或使用 `memory` 时，每个进程各自计数。切换模式时先停止接收流量并等待原有的 60 秒窗口结束，再统一启用所选模式。

共享模式下，两个实例合计最多允许同一限流键在 60 秒内通过 60 个请求。第 61 个返回 HTTP 429，`Retry-After` 给出剩余秒数。重启一个实例会沿用现有窗口。若计数操作失败，业务请求返回 503；`/healthz` 和 `/readyz` 分别用于检查进程和数据库。停写换机时先完成截止点核验，再放行业务请求。

本例适用于单跳、同机且只运行受信任进程的测试环境。反向代理在对外的 9443 端口终止 TLS，从 `127.0.0.1` 连接后端。在上面 Nginx 示例的 `location` 中，将上游改为 `proxy_pass https://127.0.0.1:8445;`，并加入 `proxy_set_header X-Forwarded-For $remote_addr;`，用实际客户端地址覆盖传入的同名头。

信任按对端 IP 判断，同机其他能从该地址连接后端的进程也会被信任。若代理独立部署，填写应用实际看到的代理源 IP，并限制后端端口只接受代理连接。多个代理地址以逗号分隔。Host 和 Origin 继续按公开来源核对，正式 DNS 入口使用通行密钥。也可以通过原有的 `PA_WEB_AUTH_ORIGIN` 和 `PA_WEB_AUTH_RP_ID` 设置同一域名。

初始建库、原家庭升级和 proof 补发工具仍使用本地默认部署。第二套数据库先按上面的数据库准备步骤交接，正式域名使用通行密钥。

在第二套环境的仓库根按其正常方式运行 `npm run alpha:doctor`、`npm run alpha:web`，从浏览器域名访问 `/readyz` 后打开登录页。若配置数据库发生变化，先核对运行账号、数据库、schema 及其角色。DSN 中需显式写入端口，包括默认的 `:5432`。连接远端数据库须在 DSN 使用 `?sslmode=verify-full`，并让服务信任数据库证书的签发机构。日志仍只输出既有允许字段。回到原环境时使用原密钥目录和该环境原来的配置。这个流程可在合成环境完成，不需要切换运行中的家庭库。

## 配置同机文档解析与知识服务

默认安装可继续使用 Docling 的 5002、AnythingLLM 的 3001 和 RAGFlow 的 9380。需要避开端口冲突时，在 Web、报告后台写入服务及运维命令的启动环境设置相应变量，然后重启相应进程。以下示例只使用本机回环。

```bash
export PA_DOCLING_ORIGIN=http://127.0.0.1:15002
export PA_ANYTHINGLLM_ORIGIN=http://127.0.0.1:13001
export PA_RAGFLOW_ORIGIN='http://[::1]:19380'
```

每一项可独立设置，格式为 `http://127.0.0.1:端口` 或 `http://[::1]:端口`，选择 1–65535 内的显式非默认端口（HTTP 默认端口 80 会被拒绝）。应用会自行追加固定 API 路径。指定无效值会阻止启动。端口应由对应服务独占。

使用仓库管理的 Docling 和 AnythingLLM 时，在同样的环境中运行各自的启动或诊断命令。自定义宿主映射使用 Docker Compose 2.24.4 或以上版本。项目名、持久卷和容器内端口沿用原配置。自行运行的 RAGFlow 需要在所填地址监听。

登录 Web 后，在「系统设置」切换知识引擎，核对显示地址。在「测试实验室」点击组件的「刷新状态」，核对 Docling 和 AnythingLLM 地址与状态。随后可用合成 PDF 预览文档、用公开参考资料测试检索。健康检查只验证服务可达，Docling 启动命令另用合成 PNG 验证转换。

知识库 API Key 与保存时的引擎地址绑定。改用新的地址后须在设置里重新输入该目标的 Key。已发布或等待核对的资料继续绑定原目标。迁移保留现有资料的知识库时，在目标宿主机恢复引擎索引并使用原回环地址、端口和工作区，然后按需重新配置凭据。历史记录对应原默认 AnythingLLM 地址。若已在非默认地址保存凭据或发布资料，降级到 B7 之前的版本须同时恢复升级前配套的目录与凭据快照。

## 用恢复码找回账号

1. 在已升级至 0027 的本地服务上打开 **https://localhost:3444/**。在登录页选择用恢复码找回账号，输入你上一次登记或找回时离线保存的恢复码。
2. 按浏览器提示创建新的通行密钥，完成设备锁屏验证。取消或等待超时后，可以用仍然有效的恢复码重新开始。完成前原账号仍按原方式登录。
3. 成功后先离线保存这次显示的新恢复码，然后确认并进入工作区。旧恢复码、旧通行密钥和原有通行密钥网页登录会话同时失效。若成功后页面中断，可使用刚登记的新通行密钥登录，再在自己的账号处选择“用通行密钥补领恢复码”，按设备提示重新验证本人。补领后保管最后一次生成的码，已登录的会话可继续使用。
4. 本地验证时，可以用两个独立浏览器会话登录同一合成成员；找回后在旧窗口刷新，确认须重新登录，并在新窗口检查原宝宝档案和本人历史对话。失去全部通行密钥且没有有效恢复码时，系统没有在线重置入口。恢复码仅交给账号本人，不填入对话或运维日志。

## 管理员人工查阅家庭私聊

安装迁移 0026 并使用当前家庭的管理员账号登录。首次试用可先请另一位合成成员在自己的会话中留下一个易辨认的词。

1. 进入系统设置中的“人工查阅家庭私聊”。选择成员浏览，或输入标题、问题、回答中的关键词查找。候选记录分批读取，当前页没有命中时仍可能有下一页，长对话也可能在不同批次命中。翻页期间源对话被删除时，请重新查找。
2. 打开会话，查看原问题、原回答、已保存的反馈和单次回答诊断。想查看下一批消息时继续翻页。
3. 回到自己的聊天页面。管理员的普通会话历史仍只显示本人记录，后台搜索不会给新的模型请求补充对方会话。
4. 检查权限变化时，让另一名已授权管理员收回测试账号的管理员职责。后续访问将被拒绝，已打开且可见的页面每 10 秒复核，单次复核超时 3 秒即清空。离开设置或退出账号时立即清空。
