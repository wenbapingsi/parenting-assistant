## ADDED Requirements

### Requirement: 健康上下文 SHALL 在存储读取前按本轮意图门控

系统 SHALL 只在健康回答显式开启且本轮明确属于健康意图时读取最新已确认体检。普通咨询、
健康能力关闭、无体检仓储或本地 policy/safety 路径 SHALL NOT 读取或向供应商投影体检内容。

#### Scenario: 健康回答关闭时询问发育情况

- **WHEN** 用户询问“宝宝现在的发育情况如何”且健康回答关闭
- **THEN** 系统返回本地健康能力关闭提示
- **AND** 不读取体检仓储、不调用真实模型

#### Scenario: 普通咨询不使用体检

- **WHEN** 用户询问亲子活动或其他非健康问题
- **THEN** 供应商上下文不包含体检数据
- **AND** turn 的体检来源为空

#### Scenario: 查询上次体检使用最近确认记录

- **WHEN** 用户询问“小蛮上次体检情况是什么”且本地健康回答已开启
- **THEN** 系统把该问法同时识别为历史查询与健康意图，并读取最新已确认体检
- **AND** provider 收到最小结构化测量且不得声称没有相关报告；草稿、原件和报告结论仍不披露

### Requirement: 每个生成 turn SHALL 记录确切体检版本来源

当一个已确认体检被投影给供应商时，系统 SHALL 在加密 turn envelope 中保存其稳定 ID、版本
和 `usedForGeneration=true`。本地回答 SHALL NOT 声称使用了体检。重放 SHALL 要求来源完全
一致，旧 envelope SHALL 保持可读。

#### Scenario: 已开启的健康回答使用已确认体检

- **WHEN** 本轮健康请求进入 provider 路径且存在最新已确认体检
- **THEN** turn 保存确切体检 ID 与版本并标记已用于本轮
- **AND** API/WebUI 展示来源标签但不暴露额外测量或原件内容

#### Scenario: 读取历史旧 turn

- **WHEN** repository 读取 v1 或 v2 request envelope
- **THEN** 请求与既有 ASQ 来源保持不变
- **AND** 体检来源返回 null

### Requirement: 本地 Alpha SHALL 提供默认开启且可关闭的实验性健康回答

`alpha:web` SHALL 只在本地真实文字 Alpha composition 中提供实验性健康回答开关，默认值 SHALL 为
`true`，并允许操作者在启动环境显式设为 `false`。WebUI SHALL 显示后端实际状态。开启 SHALL NOT
绕过急症、诊断、处方、剂量或其他既有 safety/post-generation 边界。

#### Scenario: 使用默认启动配置询问宝宝发育情况

- **WHEN** 操作者未设置本地实验开关且用户询问“宝宝最近的发育情况如何”
- **THEN** 系统按开启状态执行健康意图路径，并可调用当前已批准的 provider
- **AND** 只在存在已确认体检时读取和投影最小字段，记录精确版本来源

#### Scenario: 操作者显式关闭实验开关

- **WHEN** 启动环境设置 `PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED=false`
- **THEN** WebUI 显示实验性健康回答已关闭
- **AND** 健康意图返回固定本地提示，不读取体检仓储、不调用 provider

### Requirement: MiniMax 格式失败 SHALL 至多执行一次同供应商修复

当 MiniMax M3 的响应正文无法通过 JSON 解析或严格输出 schema 时，系统 SHALL 可在原始总超时内向
同一已绑定供应商配置补发一次固定格式修复。修复 SHALL 使用相同输入、上下文与 schema，不得包含被拒
响应正文，不得放宽字段验证或切换供应商。第二次失败 SHALL 进入既有固定本地回退。

#### Scenario: 首次结构无效而修复成功

- **WHEN** MiniMax 首次返回 schema-invalid 内容且第二次返回严格合格结构
- **THEN** 系统采用第二次回答并标记来源为同一 MiniMax provider
- **AND** 不持久化或回传第一次被拒内容

#### Scenario: 两次结构均无效

- **WHEN** MiniMax 格式修复后的第二次响应仍不符合严格 schema
- **THEN** 系统保存固定 `provider_fallback` 与 content-free 失败码
- **AND** 不执行第三次调用、不切换供应商、不接受额外或缺失字段

### Requirement: 资料导入 SHALL 以业务 schema 与证据为边界

统一资料导入 SHALL 将文档提取供应商与业务 schema 映射分离。自动预填 SHALL 携带字段级
证据，只有人工核对后才可保存；未知类型或低置信映射 SHALL 保留原件并允许用户选择目标
schema，不得静默写入。

#### Scenario: 报告标题与系统字段名称不一致

- **WHEN** 提取文本使用近义标题而 schema adapter 找到有证据的语义映射
- **THEN** UI 将值作为建议预填并显示页码/文本证据
- **AND** 用户修改或拒绝建议不会覆盖原件或已确认数据

#### Scenario: 一份报告只执行一次提取

- **WHEN** 用户从统一入口上传一份受支持报告并选择当前 parser
- **THEN** 系统只对原件执行一次 OCR 或文档解析
- **AND** ASQ-3 与体检 adapter 复用同一份瞬态证据完成分类和字段映射

#### Scenario: 自动分类无法确定资料类型

- **WHEN** 两个已注册 adapter 都不能有证据地确认报告类型
- **THEN** 系统返回 `unknown` 且不选择 storage target、不写入数据库
- **AND** 用户可以手工选择 ASQ-3 或体检 schema 后重新解析并核对建议

#### Scenario: 用户导出字段匹配反馈

- **WHEN** 用户对建议字段逐项选择接受、修改或拒绝并执行导出
- **THEN** 浏览器下载包含 schema、建议值、最终值和证据的版本化 JSON 样本
- **AND** 样本不包含原件二进制，服务器不会自动保存该反馈
