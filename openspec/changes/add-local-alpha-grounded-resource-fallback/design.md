## Context

成长资源链路在 generation 前已经完成本地 intent/safety 门禁、当前 principal 授权、有界读取和最小
投影。provider 因结构或运行时问题失败时，现有系统把 turn 保存为 `provider_fallback`，并正确保留
`childResourceContext.usedForGeneration=true`；但实际 decision 仍是通用不可用模板，Web 又依据公开
失败码覆盖 turn reply。结果是已取得的可信结构化家庭事实完全没有服务于当前问题。

该修复不改变 provider 的可信等级。确定性本地答复是对已授权结构化投影的有限渲染，不解析失败正文，
不做模型推断，也不把“模型失败”改写成“模型成功”。

## Decision

### 1. 先固定回答策略，再执行 provider

回答策略在 generation 调用前从规范化当前消息、intent 和 safety 结果确定。明确的近期表现评价短语包括
“玩的/玩得怎么样、怎样、如何、好不好”和等价阅读/理解进度问法；它们属于最近观察回顾，固定使用
`brief`（80–160 字目标、320 字 hard maximum）。分类顺序不得因“怎样”同时出现在指导词表而先落入
`guided`。

只有“怎样做、怎样培养、怎样引导、如何安排、下一步怎么办”等包含明确行动/方法语义的请求使用
`guided`。显式详细、安全优先级和其他五档规则保持不变。

### 2. 只对已披露的非健康成长资源上下文做本地兜底

provider 路径完成后，仅当以下条件全部成立时构造 grounded fallback：

1. safety risk 为 `non_health`；
2. `childResourceContext.status=retrieved`，且本轮最小投影已经进入 generation adapter；
3. 最终 decision source 已是 `provider_fallback`；
4. 内部失败原因属于 `invalid_output`、`timeout`、明确的 provider `upstream_unavailable`、
   `intent_mismatch` 或 `presentation_limit_exceeded`。

认证失败、配置无效、`rate_limited`、供应商明确拒绝、安全后置拒绝、资源 `no_match/unavailable` 和从未
调用 adapter 的本地路径继续使用现有通用错误或本地状态答复。调用方取消、adapter `PROVIDER_ABORTED`
和未分类程序异常也不得伪装成有据成功；调用方取消直接传播，其余保持通用失败。兜底不重试 provider、
不切换模型、不重新读取 repository。

### 3. 确定性答复只允许闭集字段

本地 renderer 从已选择资源中按 `occurredOn` 选最新事件；并列时沿用 selector 的稳定顺序。允许进入正文
的值只有：

- 资源受保护显示名（玩具名称或书名）；
- 规范 `YYYY-MM-DD` 发生日期；
- 白名单 `observationStage`。

观察阶段必须通过代码内闭集映射成中文日常词汇；未知值忽略，不能原样回显。`playMode`、
`readingMode`、`comprehensionSignals`、`notes`、自定义挑战/目标标题、能力说明、catalog 字段及其他自由
文本均不进入 renderer。资源显示名不作机器翻译，但在插入固定引号前必须删除 ASCII C0/DEL、C1 和
Unicode 双向/格式控制字符，移除中文引号/书名号 `“”《》`，折叠空白，并限制为最多 80 个 Unicode
字符（超长以省略号收敛）；构造后的完整本地 decision 必须再次通过输出安全校验，不通过时保留通用
provider fallback，不能返回部分有据答复。

有事件时，答复陈述“某日对某资源记录到哪些受控观察”，随后固定说明这只是一次家长观察，不能证明
整体掌握、理解或发育达标。没有事件时，答复只说明已找到资源档案但暂无对应玩耍/阅读观察；它不得把
“无事件”说成“无资源”，也不得补造阶段。输出使用 brief 密度且保持在 320 字以内，不再进入 provider
回答压缩流程。

### 4. 来源、持久化与 Web 展示保持事实一致

grounded fallback 继续保存：

- `replySource=provider_fallback`；
- 实际内部 provider failure code；
- `childResourceContext.status=retrieved`；
- `usedForGeneration=true`，公开映射为 `disclosure=provider_context`；
- 本地 renderer 产生的最终 reply。

因此来源徽标仍明确“本地回退”，家庭记录面板仍说明记录进入过 generation adapter 且模型回答未被
采用。Web 展示层只有在 `provider_fallback + retrieved + provider_context`、允许的公开失败码以及本地
renderer 的固定前缀签名同时成立时才显示保存的 grounded reply，而不以 failure-code 的通用文案覆盖；
任一信号缺失都偏向原错误展示。既有通用 fallback reply 使用固定历史模板；兼容识别继续把这些旧 turn
展示为错误，不追溯改写。幂等重放和刷新必须得到同一保存答复，不重新调用 provider 或 repository。

### 5. 将结构失败与展示超限分开，但保持公开合同稳定

内部失败分类按发生层次处理：

- provider envelope/JSON 解析失败或结构化 schema 校验失败：`invalid_output`；
- 完整结构已通过解析、安全和中文化，但经本档允许的整段压缩后仍超过 hard maximum：
  `presentation_limit_exceeded`。

内部 turn failure code 可以用于测试和不含正文的运维诊断；公开 API 将两者都映射为
`provider_response_invalid`，避免把实现细节变成长期客户端合同。日志、数据库诊断列、API 和测试快照均
不得保存供应商原始返回、无效 JSON、notes 或家庭正文；允许记录的只有固定错误码、provider/model
绑定、相关 ID 和既有有界元数据。

## Component boundaries and message flow

1. Intent/safety 与回答策略解析：确认资源意图，并把评价型口语路由为 `brief`；
2. Child-resource selector：在当前 principal 下读取并生成既有有界投影/provenance；
3. Generation adapter：接收最小投影并尝试严格结构化生成；
4. Agent validation：区分 provider 结构错误、意图漂移、安全拒绝和展示 hard limit；
5. Grounded renderer：只对允许的非健康失败原因和 `retrieved` 投影生成固定短答；
6. Conversation store：保存 `provider_fallback`、内部失败码、最终 reply 与原资源 provenance；
7. Public API/Web：内部两个结构类错误都公开为 `provider_response_invalid`，但 grounded turn 显示保存的
   reply，旧通用 turn 显示既有错误文案。

## Data model, APIs and migration

- 不新增 reply source、child-resource disclosure 或公开 failure enum。
- 内部 provider failure enum 增加 `presentation_limit_exceeded`；
  `0015_local_pilot_presentation_failure_code` 向前扩展 `provider_failure_code` CHECK 和清除账本迁移身份。
  down migration 必须在存在该值时失败关闭，不删除或改写 turn。
- API schema 仍只暴露 `provider_response_invalid`，不得增加原始 provider body 或本地 notes 字段。
- 不改变 `childResourceContext` 的资源/事件数量预算和 encrypted envelope 版本。

## Security, privacy and observability

- renderer 的输入必须是已经通过权限与数量门禁的 provider-safe projection，不能再次查询完整资料库。
- 自由备注即使已经进入 provider 投影，也不进入本地兜底；未知枚举失败关闭为省略，不原样回显。
- 资源显示名是可维护数据，不是可信指令；必须删除 ASCII C0/DEL、C1 与 Unicode 双向/格式控制字符，
  移除 `“”《》`，折叠空白并限制为 80 个 Unicode 字符；完整本地 decision 必须重新通过输出 safety
  validator，失败时回到通用错误。
- reply 按既有 PAF2 边界保存；资源 provenance、家庭隔离、成员私有会话和删除后的未来停用语义不变。
- 观测只记录固定 failure code，不记录无效输出或家庭正文。公开错误折叠不妨碍内部区分结构质量问题与
  回答长度问题。

## Failure handling

- grounded renderer 自身遇到未知/缺失可选枚举时省略该项，仍可用资源名、日期或无事件状态完成答复。
- 如果 `retrieved` context 异常地没有资源，或 renderer 无法生成同时通过本地 schema 与输出安全校验的
  答复，则回到通用 provider fallback；不得放宽 schema 或输出半成品。
- 调用方取消必须传播；`PROVIDER_ABORTED` 和未知异常不得仅因公开折叠为 `upstream_unavailable` 就触发
  grounded renderer。
- 安全后置拒绝保持原错误，不用家庭记录短答掩盖安全失败。
- 历史通用 fallback 的展示分类失败时应偏向错误提示，不能把旧失败模板当作新的家庭事实答复。

## Deployment and rollout

无需新增服务、凭据或网络访问。先应用 `0015` 再启动写入新 failure code 的服务。
真实验收使用一个已有玩耍/阅读事件和当前绑定 provider，分别验证成功回答、结构无效/超长回退、即时
POST、历史刷新、精确重放与服务重启；这些浏览器组合仍待 tasks 3.4 / 4.4 执行，不得为了测试重复创建
成长事件。

## Alternatives

### 继续让用户重新发送

拒绝。供应商格式波动与已读取家庭记录无关，重复请求增加成本且不能保证成功。

### 把 grounded fallback 标成 `local_policy`

拒绝。provider 和家庭资料已经进入 generation adapter；改成 `local_policy` 会丢失实际尝试与披露事实。

### 把失败的 provider 正文交给第二个模型修复

拒绝。它扩大外发与失败面，也可能把无效或不可信内容带入第二次生成。

### 直接显示事件 notes 以提供更多细节

拒绝。notes 是自由文本且可能含不受控指令、敏感信息或模型不应放大的推断；固定字段已足够回答基本
“最近怎样”。

### 对旧 fallback turn 统一显示保存 reply

拒绝。旧 turn 保存的是通用错误模板；改变展示会造成历史语义漂移，也无法恢复当时并不存在的 grounded
答复。
