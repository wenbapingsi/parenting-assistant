## Purpose

定义未来 Skill 能力扩展的受审注册、精确版本固定、规划与授权分离、最小 capability、受限执行、
proposal/approval/commit、审计、供应链、生命周期和发布边界；本规范不实现 runtime，也不允许当前
真实文字 pilot 加载动态 Skill。

## ADDED Requirements

### Requirement: Skill catalog 是受审能力注册表而不是动态代码发现

系统 SHALL 只从 code/release-owned catalog 解析精确 Skill pin。catalog entry SHALL 固定
`skillId`、不可变 semantic version、canonical manifest digest、artifact digest、trusted signer、
provenance、host compatibility 和 lifecycle state，且 SHALL 拒绝 version range、alias、`latest`、
mutable tag、未知字段、digest drift、未知 signer、incompatible 或 revoked entry。

#### Scenario: planner 返回未注册或可变 Skill

- **WHEN** planner 返回未知 ID、version range、`latest`、任意 URL/path/package 或 digest 不匹配的 entry
- **THEN** catalog 在读取输入或执行代码前失败关闭，且不签发 capability

### Requirement: Skill catalog 拒绝非注册来源和运行时安装

Skill catalog SHALL NOT 把 prompt/Markdown、模型返回的 function name、任意路径/URL、环境变量映射、
动态安装 npm package、provider-hosted tool 或用户上传内容当作已注册 Skill。production runtime
SHALL NOT 下载或安装 Skill 及其 dependency。

#### Scenario: prompt 文件被命名为 Skill

- **WHEN** 一个 prompt/Markdown 文件声明名称、schema 或工具列表，但没有受审 catalog pin
- **THEN** 系统不把它视为 Skill、manifest、artifact 或 authority

### Requirement: Skill authoring package 分离资源并固定 provenance

Authoring package SHALL 使用简短可区分的 catalog metadata，并将 manifest、strict schemas、聚焦的
domain references/fixtures 和 output assets 分离。Host SHALL 只为 exact invocation 加载所需资源，
且所有被选 bytes SHALL 进入 artifact provenance。Instruction/reference text SHALL 视为 untrusted
data；首版 SHALL 无 runtime scripts，后续 helper 也必须独立 pin、sandbox 和验证，不得成为 ambient
command authority。

#### Scenario: authoring package 携带未固定 helper

- **WHEN** authoring package 尝试让未独立 pin、sandbox 或验证的 helper 成为 runtime command authority
- **THEN** catalog 拒绝该 package，host 不加载该 helper

### Requirement: Skill Manifest 固定 schema、数据、能力、预算和生命周期上界

`SkillManifestV1` SHALL 以严格 versioned schema 声明 identity/pin、product layer、effect class、
input/output schema ID/version/digest、accepted/produced data classification、input visibility、
allowed output visibility set、minimum projection、requested host capabilities、sandbox、network/provider
allowlist、resource/cost budget、approval policy、idempotency、audit、kill switch、supply-chain、
lifecycle/compatibility，以及 retention/export/purge/tombstone/provider-snapshot profile。

#### Scenario: schema 或 artifact 在相同 version 下变化

- **WHEN** canonical schema、manifest 或 artifact bytes 与 pinned digest 不一致
- **THEN** catalog/executor 拒绝启动且不把变化解释为兼容更新

### Requirement: Manifest 只能请求可缩小的能力和预算上界

Manifest declaration SHALL 只是 capability 与 budget 的请求上界；policy MAY 缩小或拒绝，SHALL NOT
扩大。Manifest SHALL NOT 包含 credential、任意 URL、SQL、shell command、filesystem path、自由文本
provider override 或不受限 executable field，也不得自行指定未经批准的保留期限。

#### Scenario: manifest 请求超过部署或 policy 上限

- **WHEN** manifest 请求更高 data visibility、更多 resource、network/provider 或 budget
- **THEN** effective grant 取所有上限的最小交集或直接拒绝，绝不按 manifest 自动授权

### Requirement: 产品行为严格分为咨询、记录候选和审批后动作

系统 SHALL 将 Skill 产品行为分为：

1. `advisory`：只返回 typed answer/clarification，无持久化或外部 effect；
2. `record_proposal`：只返回带 classification、visibility、provenance、confirmation policy、
   citation 和 digest 的 typed candidate，不直接写 authoritative state；
3. `approval_gated_action`：只返回 action proposal，由独立 approval 与 commit/effect 流程处理。

#### Scenario: record Skill 生成家庭共享候选

- **WHEN** record proposal 通过 schema 但输入包含 member-private 或混合成员内容
- **THEN** 独立 visibility/domain policy 拒绝、请求澄清或转入所需 review，Skill 不能把内容自动变为 household shared state

### Requirement: Skill output 始终是未信任候选而非事实或授权

任何 Skill output SHALL 永远视为 untrusted typed proposal。schema valid、code-owned、signed、
deterministic 或历史成功均 SHALL NOT 使 output 成为事实、授权、审批或已执行效果。Skill SHALL NOT
自行选择 approver、降低 review policy、提交 mutation、发送 channel、调用 provider 或触发另一个
Skill。

#### Scenario: advisory Skill 返回 mutation 字段

- **WHEN** advisory output 包含 record、plan、approval、commit、provider、send 或其他 effect proposal
- **THEN** output validator 拒绝整个结果，且没有持久化、队列或外部调用

#### Scenario: action proposal 已获审批

- **WHEN** 一个 action proposal 被合法审批
- **THEN** 审批本身不执行动作；独立 commit handler 仍重验 actor、authority、versions、consent、kill、deletion、CAS 和 idempotency

### Requirement: planner 只能规划不能签发或扩大 authority

Planner MAY 从当前 eligible catalog projection 选择 exact Skill pin 并生成 strict
`SkillInvocationPlanV1`，但 SHALL NOT 签名/签发 capability、声明身份权限、扩大 resource/data、
选择未批准 provider/network、审批、commit、递归调用、自动 chaining 或创建 persistent Skill memory。

#### Scenario: planner 尝试递归或串联 Skills

- **WHEN** plan/output 请求 Skill 自行调用另一个 Skill、再次 planner loop 或写入持久 memory
- **THEN** first-release policy 以固定错误拒绝，child invocation count 保持零

### Requirement: invocation 标识、pin 和 canonical input 只由可信 host 生成

Planner SHALL 只提出 eligible `skillId`、purpose 和 typed arguments。Invocation/correlation/
idempotency ID SHALL 由 host 生成；exact pin/schema SHALL 由 catalog 解析；canonical input 和其
purpose-separated keyed fingerprint SHALL 由 host 计算。Planner 提供的任何 ID、digest、schema、
version 或 normalized input SHALL 被拒绝。

#### Scenario: planner 伪造 invocation 标识或 pin

- **WHEN** planner 提供 invocation ID、digest、schema version 或 normalized input
- **THEN** plan validation 拒绝该字段，host 仍使用自身生成或解析的值

### Requirement: plan 作为未信任输入独立验证且 prompt 不接触 capability

Plan SHALL 视为 untrusted input，由 deterministic catalog/policy 层独立解析、验证和授权。Prompt
SHALL NOT 获得 raw capability token，也不得获知可通过 prompt injection 选择的 disabled/high-risk
tool surface。

#### Scenario: planner 在 plan 内伪造 capability

- **WHEN** planner 输出 token、signature、role claim、widened selector、approval 或 commit instruction
- **THEN** plan validation 拒绝这些字段且 policy 不签发 grant

### Requirement: capability grant 由可信 issuer 最小化并绑定单次调用

可信 policy issuer SHALL 在认证 principal 和 durable authority 已解析后签发签名或 MAC 保护的
`CapabilityGrantV1`。Grant SHALL 绑定单次 invocation、exact Skill/schema pin、issuer/audience、
authenticated actor/service actor、requesting member、household/session/binding version、每个 private
datum owner、child/record subject、explicit-share grant/version/recipient、approver authority version、
purpose 和 operation。Issuer SHALL 将请求能力与 code-owned policy、当前 authority/consent/approval
及 Skill Manifest 上界取最小交集，且不得签发请求之外或任一上界之外的权限。

#### Scenario: durable authority 尚未解析

- **WHEN** authenticated principal 或当前 durable authority 无法完整解析
- **THEN** policy issuer 不签发 `CapabilityGrantV1`

### Requirement: capability grant 绑定资源、预算与时效上界

Grant SHALL 绑定 resolved resource IDs、code-owned tenant-scoped selector ID、field mask、maximum
cardinality/resource versions、data classification/allowed visibility set、provider/network allowlist、
budgets、approval/consent/proposal fingerprint、issued/not-before/expiry、use count、nonce、policy
version 及 kill/revocation epoch。

#### Scenario: grant 尝试扩大 selector 或 budget

- **WHEN** invocation 请求 grant 外的 resource selector、field、cardinality、provider 或 budget
- **THEN** verifier 在读取数据或调用 host port 前拒绝

### Requirement: raw capability grant 只由 host security boundary 保管

Raw grant SHALL 仅由 host/security boundary 保管，SHALL NOT 进入 prompt、Skill input/output/memory、
provider request、Redis/queue、API/user response、普通日志、trace/metric label 或普通 audit payload。
Skill 只能获得由 verifier 派生的 typed host handle。

#### Scenario: raw grant 被放入 prompt 或队列

- **WHEN** 任一路径尝试将 raw grant 写入 prompt、Skill payload、provider request、queue 或普通可观测字段
- **THEN** security boundary 拒绝该输出或写入，Skill 仅可见 typed host handle

### Requirement: verifier 拒绝篡改、重放和过期授权

Verifier SHALL 拒绝 signature/MAC tamper、issuer/audience mismatch、expired/not-yet-valid、nonce/use
replay、pin mismatch、cross-household/member/resource substitution、selector/budget widening、stale
approval/consent 或 kill/revocation epoch。Commit 和 external effect 前 SHALL 再读取当前 durable
authority；token 不能让 stale authority 重新生效。

#### Scenario: token 被跨家庭重放

- **WHEN** 相同 grant 被用于另一 household/member/resource、Skill version 或 executor audience
- **THEN** verifier 在读取敏感 projection 或执行 host call 前拒绝，且记录无正文固定审计码

#### Scenario: membership 在 execution 后 commit 前被撤销

- **WHEN** grant 原本有效但 member/session/binding 或 household authority 已撤销或 deleting
- **THEN** commit/effect reauthorization 拒绝，不能依赖 token 的未过期状态继续

### Requirement: capability use 在敏感读取前 durable redemption

在读取 sensitive projection 或第一次 host call 前，系统 SHALL 通过 PostgreSQL CAS 原子领取一次
grant use。Redemption SHALL durable；crash、timeout 或 uncertain outcome 后不得退款、重新签发或重用。
Selector SHALL 只是 code-owned ID，policy 在 execution 前把它解析为有界 tenant resource IDs；不得
接受 free-form query/expression。

#### Scenario: 重放已领取或结果不确定的 grant

- **WHEN** grant use 已经 CAS 领取，随后发生 crash、timeout 或 uncertain outcome
- **THEN** 系统不退回、重新签发或重用该 grant，也不接受 free-form selector

### Requirement: 数据分类、可见性和 minimum projection 在每个边界强制执行

系统 SHALL 使用 code-owned classification 并映射到 field inventory，至少区分 synthetic/public、
household-sensitive、member-private、child/health-critical、credential/secret 和 system-internal。
适用数据 SHALL 继续使用 `household_shared`、`member_private`、`explicitly_shared`、
`system_internal` visibility。

#### Scenario: user 或 model 伪造数据分类

- **WHEN** user/model value 声明更低 classification 或更宽 visibility
- **THEN** policy 忽略该声明并使用 code-owned classification 和 field inventory

### Requirement: policy 仅向 Skill 提供最小授权投影

Policy SHALL 在 execution 前构造 minimum authorized projection。Classification/visibility metadata
SHALL 来自 trusted host 而非 user/model value。Visibility SHALL 以 allowed set、owner/share
provenance 和 field-level information-flow 规则验证，而不是标量 ceiling。Private→shared 只能经过
独立、当前授权的 declassification/share command，Skill output 无权决定。Credential、capability token、encryption key、raw DB
client/full row、无限 conversation history 和无关 retrieval SHALL NOT 进入 Skill。

#### Scenario: private input 被输出为 shared

- **WHEN** Skill 接受 member-private input 并返回 household-shared output/proposal
- **THEN** result validator/domain policy 拒绝，除非另有显式、当前且可审计的分享授权流程

#### Scenario: provider 只批准 synthetic data

- **WHEN** input classification 高于 exact provider snapshot 的批准等级
- **THEN** host 在 provider/network call 前拒绝且不披露任何 input fragment

### Requirement: executor 默认无 ambient authority 且网络/provider 精确 allowlist

Executor SHALL 默认没有 raw database/repository、queue/outbox、channel、provider SDK/credential、
network/DNS、filesystem、environment、subprocess、dynamic import/native addon、secret manager 或任意
clock/random authority。只允许 verifier 根据 grant 暴露的 strict typed host ports。

#### Scenario: Skill 尝试 ambient access

- **WHEN** Skill 尝试打开 socket/DNS、file、env、subprocess、dynamic import、DB、queue、channel、secret 或 provider SDK
- **THEN** sandbox/architecture boundary 拒绝且不产生外部观察或敏感日志

### Requirement: network 与 provider 访问默认拒绝并由 host 精确固定

Network SHALL 默认 `deny`。未来任何例外 SHALL 由 host 将 reviewed allowlist ID 解析为 exact
scheme/host/port/route/method/TLS/DNS/redirect policy，Skill 不得提供自由 URL。Provider SHALL 由 host
固定 adapter/model/version/region/retention/approval/tools/streaming/payload/call budget；失败不得切换到
未批准 fallback。

#### Scenario: allowlisted endpoint redirects

- **WHEN** future network port 收到 redirect、DNS/host/port/method 或 TLS identity 与 exact allowlist 不同
- **THEN** host 不跟随或扩大访问，并以固定错误结束调用

### Requirement: artifact 签名不替代 sandbox 和 isolation evidence

Signature SHALL NOT 被视为 sandbox。非 pure code 在 activation 前 SHALL 有独立 isolation threat
model 和 escape evidence。首版 statically linked pure/local advisory code MAY 在进程内运行，但
SHALL 通过 import/composition boundary 证明其 host capability、network/provider、storage、file、
command、side effect、chaining 和 persistent memory 均为零。

#### Scenario: signed artifact 缺少 isolation evidence

- **WHEN** artifact 签名有效但对应 capability class 没有独立 threat model 或 escape evidence
- **THEN** activation 拒绝，不把签名当作 sandbox 证明

### Requirement: 每次执行都有不可扩大预算、取消和有界 finalization

系统 SHALL 对 wall time、CPU、memory、temporary storage、input/output bytes/items、context
records/chunks、sensitive fields、host/network/provider calls、provider tokens/cost、attempts 和
concurrency 设置有限上界。Effective budget SHALL 是 manifest、policy、deployment、feature/
household 和剩余 workflow budget 的最小值。

#### Scenario: Skill 超过 output 或 provider cost budget

- **WHEN** 任何 byte/item/token/cost/call 上限达到或 accounting 无法可信解析
- **THEN** execution 失败关闭、取消剩余工作，且不自动提高预算或使用 fallback provider

### Requirement: 外部、成本与并发预算在 capability 暴露前原子预留

Provider/external/cost/concurrency budget SHALL 在 capability 暴露前通过 durable CAS 原子预留并
带 fence；consume/refund/timeout 规则 SHALL 固定，parallel invocation 不得重复消费同一余额。

#### Scenario: 并发 invocation 争用同一预算

- **WHEN** 多个 invocation 并发预留同一 provider、external、cost 或 concurrency 余额
- **THEN** durable CAS 只允许有效 fence 消费一次，其他请求按固定规则拒绝

### Requirement: 取消传播并为外部调用保留有界 finalization

Planner/Skill SHALL NOT 增加预算。`AbortSignal` SHALL 传播到 executor 与每个 host port。Timeout、
cancel、accounting malformed 或 overrun SHALL 阻止后续调用并返回固定无正文 outcome。External call
开始前 SHALL 预留 lease/deadline 内的 durable finalization budget。

#### Scenario: cancel 与 late result 竞争

- **WHEN** cancellation/timeout 已线性化而 Skill/provider 后来返回结果
- **THEN** late result 不得 commit、触发另一个 Skill 或产生外部 effect

### Requirement: invocation、proposal、approval、commit 和 effect 各自幂等且隔离

Invocation idempotency SHALL 使用 host-generated ID，绑定 source request/event、purpose、actor
scope、exact Skill/schema pin 和 household/member/purpose/version 域分离的 keyed input
fingerprint。Durable job SHALL 只携带 invocation/outbox IDs。Invocation、proposal、
approval、commit 和 external effect SHALL 使用不同 stable IDs/keys 与状态机。

#### Scenario: duplicate invocation 和 duplicate commit

- **WHEN** 相同 exact invocation 或 commit key 重放
- **THEN** 系统返回 authoritative existing result/effect state，不重复 proposal、write、outbox 或 external effect

### Requirement: proposal fingerprint 和 approval 绑定不可变候选版本

Keyed proposal fingerprint SHALL 覆盖 typed content、classification、visibility、provenance、Skill/schema pin 和
相关 resource versions。Edit SHALL 产生新 proposal/version 并使旧 approval 无效。Review SHALL 使用
CAS。Approval SHALL 绑定 approver identity/authority version、self-approval 或 separation-of-duty
规则、required quorum、consent snapshot、expiry 与 revocation；Skill/model 声称“已批准”无效。

#### Scenario: approval 后 proposal 被编辑

- **WHEN** proposal content/version/digest 在 approval 后变化
- **THEN** 原 approval 不适用于新版本，commit 以 stale/conflict 拒绝

### Requirement: commit handler 重验授权并原子写入

Commit handler SHALL 重验 authorization、approval/consent、versions、policy/safety/kill、
catalog pin、deletion stop-use 和 idempotency，并在需要时原子写 authoritative state、audit 和 outbox。

#### Scenario: commit 前 authority 或 consent 已失效

- **WHEN** proposal 已审批，但 commit 前 authorization、consent、kill、catalog pin 或 deletion stop-use 已变化
- **THEN** commit handler 拒绝写入 authoritative state、audit/outbox 组合也不会部分落盘

### Requirement: external effect 由独立 durable worker 重新授权

External effect SHALL 由独立 durable worker 在调用前重新授权并使用 lease/fence、immutable attempt
budget 和 exact adapter/provider pin。Timeout、cancel、lease expiry 或 acknowledgement gap SHALL 进入
explicit uncertain state，SHALL NOT blind retry。

#### Scenario: external effect outcome unknown

- **WHEN** effect call timeout、abort、ack gap 或 lease expiry 使结果未知
- **THEN** 状态明确为 uncertain，系统不把它当成功/未发生，也不自动重试

### Requirement: effect adapter 声明不确定效果的收敛模式

每个 effect adapter SHALL 声明 `status_lookup`、`manual_resolution` 或 `permanently_uncertain`
收敛模式、下游 idempotency 支持和 reconciliation 规则。只有权威证据证明前次未执行且当前
approval/authority 仍有效时才 MAY reissue。

#### Scenario: adapter 无法确认前次效果

- **WHEN** adapter 的收敛模式无法提供权威证据证明前次未执行
- **THEN** reconciliation 保持 uncertain 或转人工处理，不 reissue 该效果

### Requirement: audit 最小化且 kill switch 在所有 authority 边界生效

Skill audit SHALL 只记录 allowlisted IDs、exact Skill/manifest/artifact/schema/signer/provenance pins、
actor/service/resource coordinates、policy/approval/consent/kill/revocation versions、requested/
granted capability codes、classification/visibility、allowlist IDs、size/count、经 retention 批准的
purpose-separated keyed fingerprint reference、
budget usage、attempt/fence、fixed outcome/error、provider snapshot ID 和 timestamps。

#### Scenario: audit 写入未允许字段

- **WHEN** Skill audit 请求写入 allowlist 外的标识、坐标、预算或 outcome 字段
- **THEN** audit schema 拒绝写入，不会自动扩展审计 payload

### Requirement: 可观测信号不存储正文、secret 或可恢复 fingerprint

Audit/log/metric/trace SHALL NOT 存储 raw input/output、prompt、hidden reasoning、capability token、
secret、private text、provider body/free-text error、unrestricted URL 或 unhashed upstream ID，并 SHALL
通过 representative canary disclosure scan。

Sensitive fingerprint 及其 key material SHALL 随正文 purge 或由 scoped key destruction 变得不可
恢复；content-free tombstone SHALL NOT 保留正文 fingerprint、provider ID 或可关联 locator。

#### Scenario: audit 收到正文或 token

- **WHEN** audit/log field 包含 prompt、raw result、private canary、grant 或 arbitrary exception
- **THEN** schema/redaction gate 拒绝写入，且 disclosure test 失败

### Requirement: kill switch 在所有 authority 边界验证 monotonic epoch

系统 SHALL 有 global runtime、exact Skill/version、capability/effect class、network/provider、
high-risk feature 和 optional household kill switches。Optional household switch SHALL 只能缩小权限。
Monotonic epoch SHALL 在 grant issue、execution、每个 host call、proposal/commit 和 external effect 前
验证。Disable/revoke SHALL 阻止新工作，并按 reviewed policy cancel、finish-pure-without-publish 或
quarantine in-flight work；rollback 不得降低 epoch。

#### Scenario: Skill 在执行中被 revoke

- **WHEN** Skill/version 或 capability kill epoch 在 output/commit 前增加
- **THEN** 后续 publish/commit/effect 被拒绝，并按固定 in-flight policy 处理而不静默完成

### Requirement: 供应链签名、生命周期和迁移均为发布控制

Catalog activation SHALL 验证 canonical manifest/artifact/schema digest、trusted signer、source
commit、reviewed build provenance、dependency lockfile、SBOM、license/vulnerability/secret/malware/
native-code/boundary scan、compatibility 和适用于 capability class 的 conformance evidence。

#### Scenario: signed artifact 没有 sandbox evidence

- **WHEN** artifact signature/provenance 有效但 capability class 缺少所需 isolation/negative evidence
- **THEN** catalog 不得 activate；signature 不能替代 least privilege 或 sandbox

### Requirement: Skill lifecycle 变更是受审发布动作

Lifecycle SHALL 为 `draft -> reviewed -> active -> deprecated -> revoked`。只有 `active` MAY 接收新
grant；`deprecated` 只在明确 migration window 处理 pinned existing work；`revoked` 拒绝新工作并按
reviewed in-flight policy 处理。Activation/deprecation/revocation SHALL 是 audited release，不是任意
环境字符串。

#### Scenario: 尝试通过环境变量激活 revoked Skill

- **WHEN** 运行时配置尝试跳过 audited release 将 deprecated 或 revoked Skill 变为 active
- **THEN** catalog 拒绝新 grant，并仍按 reviewed in-flight policy 处理已有工作

### Requirement: replacement 和 migration 保留原始 Skill 与 schema pin 语义

Invocation/result SHALL 永久绑定原 Skill/schema pin。Replacement SHALL NOT 静默重新解释旧 payload。
Compatibility reader 或 forward migration SHALL 保留 provenance、visibility、approval、idempotency、
retention 和 deletion semantics。Rollback SHALL NOT 恢复 revoked Skill/grant/approval/member/consent
或 deleted data。

#### Scenario: 新版本改变 output schema

- **WHEN** replacement 与旧 result 不兼容且没有 explicit forward migration/reader evidence
- **THEN** 新版本不能接管或重新解释旧 invocation/result

### Requirement: restore 在 serving 前重放单调撤销与删除 ledger

系统 SHALL 使用不随 business backup 回滚的 monotonic deletion/revocation/consent/approval/kill/
uncertain-effect ledger 或 external watermark。Restore SHALL 在 listener/worker/provider/channel 全部
关闭时先重放该 ledger、purge restored forbidden state，并通过 epoch attestation 后才能 serving。

#### Scenario: backup 含有旧的 active authority

- **WHEN** restore 发现 backup authority 早于 monotonic ledger 中的 deletion、revocation、consent、approval 或 kill epoch
- **THEN** serving 保持关闭，直到 ledger 重放、禁止状态 purge 和 epoch attestation 全部完成

### Requirement: Skill 数据进入 retention、export、deletion、backup 和 provider 生命周期

Future field inventory SHALL 覆盖 Skill raw/normalized input projection、output/result、proposal、
approval、grant record/material、audit、cache/index/derived artifact、provider selection/request
snapshot 和 backup。每个字段 SHALL 记录 purpose、classification、visibility、encryption、provider
exposure、retention、export、active purge、backup expiry 和 tombstone policy。

#### Scenario: field inventory 缺少生命周期属性

- **WHEN** Skill 新字段没有 purpose、classification、visibility、provider exposure 或 retention/purge 策略
- **THEN** schema/release review 拒绝该字段进入 active catalog

### Requirement: Skill export 仅包含调用者当前授权的投影

Export SHALL 按 household/member/resource/visibility 授权，只返回 caller-authorized projection 和解释
typed result 所需的 manifest/schema metadata；不得包含另一成员 private data、raw grant、secret 或
禁止的 audit field。

#### Scenario: member-private Skill result export

- **WHEN** household 其他成员或 system_admin 请求 export
- **THEN** private result 除非 owner/explicit share 当前授权，否则不进入 export

### Requirement: Skill deletion 先 stop-use 再清除所有派生与供应商数据

Deletion SHALL 先阻止新 plan/grant/projection/execution/commit/external effect，再清除 primary payload、
result/proposal、cache/index、derived artifact、grant material、provider snapshot 和 backup。只有经批准
的 content-free、不可逆、不可重识别 tombstone MAY 保留。Local purge/tombstone SHALL NOT 被当作
provider-side deletion；provider retention/deletion 必须有独立绑定证据。

#### Scenario: household deletion 与 Skill invocation 并发

- **WHEN** deletion stop-use 先线性化
- **THEN** 之后的 context、grant、execution、commit、provider/channel effect 全部拒绝，等待 purge 不得恢复访问

#### Scenario: member deletion 或 explicit share 撤销并发

- **WHEN** private owner/member stop-use 或 explicit-share revocation 先于 projection/commit 线性化
- **THEN** invocation 不得读取、输出、export 或 commit 该 private datum，旧 grant/approval 不能恢复授权

#### Scenario: 恢复包含旧 active authority 的备份

- **WHEN** backup 内的 member、Skill、approval 或 kill epoch 早于独立 monotonic ledger
- **THEN** serving 保持关闭，restore 先重放并 purge，旧 authority 不得被 listener/worker 观察

#### Scenario: audit tombstone 可恢复内容

- **WHEN** proposed tombstone 包含可逆 digest/locator/provider ID 或组合信息可重识别 deleted content
- **THEN** retention/purge review 拒绝该 tombstone

### Requirement: 测试与发布门槛按 exact composition 和 capability class 递增

实现 SHALL 包含：manifest/schema/digest canonicalization；catalog pin/signature/provenance/SBOM；token
tamper/replay/expiry/audience/cross-household/member；authorization/visibility/data minimization；
sandbox escape/network/filesystem/process/secret denial；budget/cancel/cleanup；idempotency/crash/
uncertain effect；proposal/review CAS/commit；audit/log scan；kill/revoke/in-flight；version migration/
rollback；export/deletion/backup/provider snapshot；以及 exact-composition synthetic E2E。

#### Scenario: 任一强制负向测试 skip

- **WHEN** exact capability class 的 isolation/privacy/security/recovery/deletion suite 有 skip 或 evidence pin 不匹配
- **THEN** activation/release gate 保持关闭

### Requirement: 发布证据绑定 exact composition 且不跨 capability class 复用

Evidence SHALL 绑定 exact repository commit、catalog/runtime/build/sandbox/policy/schema/Skill pins 和
capability class。较低 capability class 的通过结果 SHALL NOT 自动批准 dynamic、proposal、action、
network/provider 或 external-effect class。

#### Scenario: pure/local Skill 测试通过

- **WHEN** code-owned pure/local advisory conformance 全部通过
- **THEN** 证据只适用于 exact pure/local pin，不批准 dynamic artifact、record/action、network/provider、side effect 或真实家庭数据

### Requirement: 当前真实文字 pilot 不加载动态 Skill

当前 local real-text pilot SHALL 加载零个 dynamic、external、prompt-defined、npm-installed、
provider-hosted 或 user-supplied Skill。本架构 change SHALL NOT 新增 runtime entrypoint、listener、
database table、queue、worker、package loader、network/provider path 或 family-data permission。

#### Scenario: 当前 pilot 验证零 Skill composition

- **WHEN** 本架构文档存在或 future Skill manifest 被加入 repository
- **THEN** import/composition/loader 证据证明 pilot 没有 Skill runtime 或 loader，同时 preflight 仍为
  `ready/runnable/acceptsFamilyData: false`，全部真实数据 gate 保持 pending

### Requirement: 首个 Skill 实现 slice 仅允许静态 pure local advisory

未来首个实现 slice SHALL 只允许 statically linked、code-owned、deterministic pure/local advisory
Skill，effect `none`、network/provider/cost zero、无 persistence/repository/queue/channel/file/secret、
无 proposal/action/approval、无 chaining/persistent memory，并仍要求 exact manifest/schema pin、budget、
kill switch、audit 和 lifecycle。

#### Scenario: 请求启用 effectful 或 dynamic Skill

- **WHEN** 任一 Skill 需要 dynamic artifact、record/action、chaining/memory、network/provider 或 external effect
- **THEN** 必须提交新的 ADR/OpenSpec、threat model、sandbox/provider/data/release evidence；不能通过配置直接启用

### Requirement: pure local advisory 使用专用严格输出 schema

其 output SHALL 使用专门的 strict discriminated `PureLocalAdvisorySkillResultV1`，schema 中不存在
record/plan/review/approval/commit/provider/send/effect 字段；不得复用宽泛 `AgentDecision` union。

#### Scenario: pure local advisory 返回宽泛 AgentDecision

- **WHEN** Skill 返回 `AgentDecision` 或包含 record、approval、provider、send 或 effect 字段
- **THEN** strict result validator 拒绝输出，不产生持久化或外部效果

### Requirement: future Skill host 作为新增 TCB 接受完整 review

未来 Skill host SHALL 被视为新增 TCB。catalog/schema verifier、policy issuer/verifier、executor
confinement、result validator、commit/effect reauthorization、audit 和 kill enforcement SHALL 纳入
TCB review。进程内 pure/local Skill code 在物理上也处于该边界内，仍须 exact import/composition
evidence；其 output 在语义上始终是不可信 typed proposal。

#### Scenario: 进程内 pure local code 尝试绕过 TCB review

- **WHEN** 进程内 Skill 只以“pure/local”为由缺少 exact import/composition 或 TCB boundary evidence
- **THEN** activation 保持关闭，其 output 仍按未信任 typed proposal 处理
