## Purpose

定义大量宝宝资料和育儿资料从 PDF、Word、图片/照片与网页进入系统时的批量接收、解析、溯源、置信度、冲突、审核和失败恢复行为。

## ADDED Requirements

### Requirement: 支持约定的资料格式和批量导入
系统 SHALL 接收 PDF、DOCX、常见图片/照片格式和 HTTP(S) 网页链接，并 SHALL 同时支持微信内单份提交与管理中心批量上传。

#### Scenario: 微信提交单份报告
- **WHEN** 成员在微信发送一份 PDF 体检报告
- **THEN** 系统立即确认接收、创建异步处理任务，并在完成后返回摘要

#### Scenario: 批量上传大量育儿资料
- **WHEN** 管理员或家庭主理人在管理中心上传多份支持的文件和链接
- **THEN** 系统为每份资料创建独立状态，并提供批次总体进度

#### Scenario: 不支持格式
- **WHEN** 用户上传不支持或无法安全解析的文件
- **THEN** 系统标记失败、说明原因和允许格式，且不阻塞同批其他文件

### Requirement: 自动区分宝宝资料与育儿资料
系统 SHALL 将资料分类为宝宝资料、育儿资料或待确认类型，并 SHALL 在低置信度时请求用户确认，不得把两类资料写入同一知识域。

#### Scenario: 识别体检报告
- **WHEN** 文件包含宝宝身份线索、检查日期和生长指标
- **THEN** 系统将其建议分类为宝宝资料，并进入事实提取流程

#### Scenario: 类型不明确
- **WHEN** 文件既包含家庭说明又包含育儿文章且分类置信度不足
- **THEN** 系统保留原件、标记待确认，并请求家庭主理人选择用途

### Requirement: 保存不可变原件与资料元数据
系统 SHALL 为每份资料保存不可变原件或合规快照、内容哈希、原文件名、媒体类型、大小、上传者、上传时间、来源和处理版本；后续提取结果 SHALL 可追溯到该原件。

#### Scenario: 重复上传同一文件
- **WHEN** 内容哈希与已存在资料相同
- **THEN** 系统提示可能重复并复用或关联既有原件，不重复生成冲突事实

#### Scenario: 原始文件被重新解析
- **WHEN** 解析器升级后重新处理文件
- **THEN** 系统保留旧提取版本并记录新解析版本，不修改原件

### Requirement: 对网页保存来源与时间快照
系统 SHALL 保存网页规范 URL、抓取时间、页面标题、可用正文快照和内容哈希；网页后续变化不得无痕改变已有知识依据。

#### Scenario: 成功导入网页
- **WHEN** 允许访问的网页成功抓取
- **THEN** 系统保存当时内容快照并以该版本进行知识提取

#### Scenario: 网页不可访问
- **WHEN** 网页需要登录、被删除或抓取失败
- **THEN** 系统保留 URL 和失败原因，并允许用户上传导出文件或截图替代

### Requirement: 解析文本并对图像执行 OCR
系统 SHALL 优先提取可用原生文本，并 SHALL 对扫描页和图片执行 OCR；系统不得猜测无法识别的文字或数字。

#### Scenario: 混合型 PDF
- **WHEN** PDF 同时包含可选文本页和扫描页
- **THEN** 系统分别使用文本提取与 OCR，并统一保留页码来源

#### Scenario: 模糊手写数字
- **WHEN** OCR 无法可靠区分某个体检数值
- **THEN** 系统将字段标记为不确定并请求核对，不得自动写入正式档案

### Requirement: 将解析结果规范化为版本化的中立文档模型

系统 MUST 在业务分类和字段提取之前，将原生文本、OCR、版面和表格解析结果规范化为版本化、
provider-neutral 的 RawDocument。该模型 MUST 保留页、阅读顺序、文本角色、表格行列与跨行跨列、
请求内 evidence ID、页码与可用定位；上游没有兼容置信度时 MUST 明确保留未知，而不得推造数值。
RawDocument MUST NOT 包含业务资料类型、表单、命令、数据库目标或 provider 私有对象。

#### Scenario: ASQ-3 表格包含重复分数

- **WHEN** 一份报告的多个表格行包含相同数值
- **THEN** RawDocument 仍分别保留每一行、领域单元格、分数单元格、阅读顺序和页内位置，而不在解析层决定业务字段

#### Scenario: 体检报告只有文档级结构且没有业务 Schema

- **WHEN** 解析器能保留一份体检报告的日期和指标/数值/单位表格，但尚无获批体检业务 schema
- **THEN** 系统可将其作为 RawDocument 供质量评估，但不得因此预填、入库或声明已支持该报告类型

#### Scenario: 本地 Alpha 注册体检业务 Schema

- **WHEN** 受监督本地 Alpha 的 `child-health-exam/v1` 已注册，成员明确预览一份符合限制的报告
- **THEN** 独立体检 mapper 可把 RawDocument evidence 映射为待人工核对的临时字段，但不得把业务字段写回 RawDocument、自动入库或用于回答

#### Scenario: 解析器返回无效结构

- **WHEN** provider 输出包含重复 evidence ID、越界定位、无效表格跨度、未知页或超过资源上限
- **THEN** 系统拒绝整个 RawDocument，不把部分结果传给分类、字段映射或持久化阶段

### Requirement: 使用经批准的成熟云服务执行 OCR
默认和生产 composition SHALL 通过可替换的 `OcrProvider` 适配器调用经 P0 区域、保留、数据处理和故障行为审批的成熟云 OCR 服务；在满足审批与合成报告质量门槛时 SHOULD 优先使用阿里云文字识别 OCR 服务。MVP 的默认和生产 composition SHALL NOT 自研、训练、部署或维护 OCR 模型与推理引擎。本地代码 MAY 提取 PDF/DOCX 原生文本，但对于扫描页和图片 SHALL 仅负责安全预处理、最小必要数据传输、结果 schema 校验、坐标与置信度保留以及保守降级。

#### Scenario: 启用生产 OCR
- **WHEN** 一个成熟云 OCR 服务已通过提供者审批并完成合成报告合同测试
- **THEN** 系统允许通过其适配器处理批准范围内的扫描页或图片，并记录提供者、模型版本、区域、保留配置和请求关联号

#### Scenario: 配置阿里云 OCR
- **WHEN** 管理员选择阿里云 OCR 并配置经最小权限授权的 AccessKey、批准 endpoint 和审批状态
- **THEN** 系统通过阿里云 `2021-07-07` 适配器上传最小必要图片二进制、校验返回文字和坐标结构，且不得在配置、日志或错误中暴露凭证和图片正文

#### Scenario: 尚无获批云 OCR 服务
- **WHEN** 没有云 OCR 服务满足区域、保留或数据处理门槛
- **THEN** 系统保持 OCR 关闭、不得将真实家庭图片或扫描报告发送给任何提供者，并将资料置为可恢复的待处理状态

### Requirement: 本地 Alpha 只可在隔离边界内使用 Docling

受监督、默认关闭且 `productionReady=false` 的本地 Alpha MAY 在同一台机器通过受限 provider adapter
运行固定 image digest 的 Docling Serve OCR/版面引擎，先验证 RawDocument 合同，再把该瞬态证据接入
现有 ASQ-3 或独立 `child-health-exam/v1` 的人工核对 preview。该例外 MUST 只发布 host loopback、不得向 sidecar 提供数据库/provider
凭证或宿主报告挂载；Docling 失败 MUST 只回退一次本机 OCR，不得把原件改发云端。识别文字只有逐次
同意后才可发给当前所选 generation provider。该例外 MUST NOT 进入默认或生产 composition、不得满足
生产 OCR provider 任务、不得在处理请求时安装依赖或下载模型，也不得被描述为通用资料入库、
真实家庭资料质量或 P2 阶段出口证据。

#### Scenario: 本地 Alpha 使用 Docling 预填 ASQ-3

- **WHEN** pinned non-PII canary 已通过，成员在 exact loopback Alpha 中显式选择 Docling，并点击识别一份符合限制的 ASQ-3 原件
- **THEN** source 只发送到固定 loopback sidecar，结果经瞬态 RawDocument/ASQ evidence 投影只形成待人工核对的空字段预填，preview 不写数据库，也不构成生产批准

#### Scenario: 本地 Docling 解析失败

- **WHEN** sidecar 未就绪、超时或返回无效 RawDocument
- **THEN** 同一次 preview 只回退一次本机 OCR，并显示固定 `docling_local -> local_pipeline` provenance，不得把原件发给另一 provider

#### Scenario: 本地 Alpha 预览体检报告

- **WHEN** 活跃成员在独立健康体检页签选择本机 Docling 或本机 OCR，并明确开始一份受限 PDF/JPG/PNG 的识别
- **THEN** 系统按 `child-health-exam/v1` 只返回待核对的临时字段，preview 不保存原件/解析结果；页面另行提供需要原件核对确认的草稿保存动作

#### Scenario: 生产配置尝试启用本地 Docling OCR

- **WHEN** 默认或生产 composition 尝试构造本地 Docling adapter 或其 OCR runtime
- **THEN** readiness 失败且系统不处理该文档

### Requirement: 本地 Alpha 的体检报告必须经人工核对后才能生效

受监督本地 Alpha MUST 把 OCR、Docling 和模型建议保持为瞬态候选；只有活跃成员明确对照原件、提交
`reviewedAgainstSource=true` 并另行保存时，系统才可加密保留 `child-health-exam/v1` 原件和结构化草稿。
夫妻任一方 MAY 修订或放弃草稿；只有妻子/家庭主理人 MAY 确认或停用报告。草稿、放弃或停用记录 MUST
保留为有界历史，但 MUST NOT 进入当前测量视图或回答上下文。

#### Scenario: 识别成功但用户没有保存

- **WHEN** 一次体检 preview 返回有效候选，而用户未核对并点击保存
- **THEN** 系统不产生持久体检记录，也不允许这些候选影响后续回答

#### Scenario: 妻子确认体检草稿

- **WHEN** 妻子对照原件并确认准确版本的体检草稿
- **THEN** 该报告进入已确认测量记录，且原件和结构化字段保持加密、可授权查看

### Requirement: 本地 Alpha 回答只可使用最近确认体检的最小投影

每个新的 provider 生成请求 MAY 读取最多一份最近的当前已确认体检记录，并 MUST 只投影体检日期、
月龄、身高、体重、可选头围和可选出牙数。原件、文件名、报告结论、复查日期、内部 ID、生命周期
元数据、OCR/RawDocument evidence、草稿、停用记录和其他历史报告 MUST NOT 进入该上下文。该投影
MUST NOT 被解释为诊断或授权模型写入档案。

#### Scenario: 只有未确认草稿

- **WHEN** 家庭没有当前已确认体检记录
- **THEN** 新生成请求不包含健康体检上下文

#### Scenario: 最近确认记录存在

- **WHEN** 新问题进入已绑定的 generation provider
- **THEN** provider 只收到最近确认记录的最小测量投影，不收到原件或报告文本

### Requirement: 提取结果具有字段级溯源和置信度
系统 SHALL 为结构化字段保存原始片段、页码或图像定位、提取方法、置信度和解析器版本；低于配置阈值的关键字段 SHALL 保持待确认。

#### Scenario: 提取身高和复查建议
- **WHEN** 报告中身高数值清晰但手写复查日期不清晰
- **THEN** 系统可分别赋予不同置信度，并只要求确认低置信度字段

### Requirement: 从宝宝资料提取时间化事实
系统 SHALL 从宝宝资料提取资料类型、发生日期、身高、体重、头围、检查结果、医生建议、复查事项和其他已配置事实，并 SHALL 区分报告原文、结构化值和 Agent 推断。

#### Scenario: 历次儿保报告
- **WHEN** 多份报告包含不同日期的生长指标
- **THEN** 系统按报告日期形成时间线，不将上传时间误作检查日期

#### Scenario: Agent 发现可能趋势
- **WHEN** 多次数据可能显示变化趋势
- **THEN** 系统将趋势标记为推断，并保留用于计算的原始数据，不得冒充医生结论

### Requirement: 从育儿资料生成待审核内容而非正式立场
系统 SHALL 从育儿资料提取主题、观点、原则、方法步骤、适用年龄、前置条件、观察信号和停止条件候选，但 SHALL 将其交给育儿知识审核流程，不得因上传即自动批准。

#### Scenario: 导入一本睡眠资料
- **WHEN** 系统完成睡眠资料解析
- **THEN** 系统生成候选观点和方法卡，状态为待审核或仅参考

### Requirement: 检测资料重复与事实冲突
系统 SHALL 检测内容近似重复、同一日期同一指标的不同值和与已确认档案不一致的关键事实；检测结果 SHALL 保留各自来源。

#### Scenario: 报告和家庭说明中的出生体重不同
- **WHEN** 两个来源给出不同出生体重
- **THEN** 系统建立冲突项并提交家庭主理人，不得以模型判断静默选择

### Requirement: 提供异步处理状态和有限重试
每份资料 SHALL 显示已接收、排队、处理中、待确认、完成、失败或已取消状态；暂时性失败 SHALL 有有限重试，永久失败 SHALL 提供可操作原因。

#### Scenario: OCR 服务暂时超时
- **WHEN** OCR 提供者返回可重试错误
- **THEN** 系统按退避策略重试且不重复创建资料对象

#### Scenario: 加密 PDF
- **WHEN** 文件需要密码且系统无法解析
- **THEN** 系统标记永久失败并请求用户提供可读取版本，不得记录或索取文档密码到聊天长期记忆

### Requirement: 安全处理恶意与超限文件
系统 SHALL 在解析前执行文件类型、大小、页数和恶意内容防护；失败文件不得进入解析运行环境或被发送给外部提供者。

#### Scenario: 文件超过限制
- **WHEN** 文件大小或页数超过配置上限
- **THEN** 系统拒绝处理并说明拆分或批量上传建议

#### Scenario: 文件类型伪装
- **WHEN** 文件扩展名与真实媒体类型不一致或检测到恶意内容
- **THEN** 系统隔离文件、记录安全事件并停止处理
