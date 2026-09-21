## Purpose

定义一个以真实产品学习为目标、仅限本机单家庭的真实文字 Alpha：丈夫和妻子通过认证的 loopback HTTPS
提交有界自由文字，由一个显式获准处理 `family_sensitive` 数据的 provider 生成私有、非医疗建议，并用
简短的代码版本化 readiness record 防止误启动，而不引入生产级 release infrastructure。

## ADDED Requirements

### Requirement: Alpha 必须提供一个冻结且有用的私有文字闭环

系统 SHALL 为一个家庭的丈夫和妻子提供且仅提供 proof 登录、提交 member-private 文字、获得并读取自己
的 advisory turn、查看最小化 retention/deletion 状态、撤回 consent 和删除家庭的能力。输入 MAY 为任意
有效文字而非固定 fixture，但 SHALL 限于最多 16,000 characters 和 64 KiB encoded request；context、
output、每日次数、成本、保留 turn 数与加密字节 SHALL 有不可被配置扩大的 code-owned 上限。

丈夫与妻子的 turn SHALL 保持 member-private。任一成员 SHALL NOT 通过正文、reply、ID、状态、计数、
时序、冲突或错误获知配偶私有 turn 是否存在。

#### Scenario: 两名成员提交真实文字

- **WHEN** 丈夫和妻子分别以有效 session 提交上限内的自由文字
- **THEN** 系统分别生成并保存各自私有 turn，双方只能读取自己的 exact replay，且不泄露配偶状态

#### Scenario: 输入或产品预算超限

- **WHEN** request body、文字、context、output、次数、成本、保留行或字节超过 code-owned 上限
- **THEN** 系统在新增 provider disclosure 或持久化前固定拒绝，环境配置不得放宽该上限

### Requirement: Alpha 只能使用一个明确批准的 family-sensitive provider

系统 SHALL 只向 readiness record 固定的一个 adapter/provider/model/region 发送 `family_sensitive` 数据。
批准记录 SHALL 明确覆盖 request/context/response 字段、用途、region、training/storage/retention/deletion、
subprocessors、credential custody、incident contact、destination 和 call/token/cost 上限。API key、
`store: false`、provider 文档或 synthetic call SHALL NOT 单独构成批准。

Provider request SHALL 仅包含当前 normalized text 和 code-owned 少量同成员、未过期、仍获授权的 context。
它 SHALL NOT 包含配偶文字、unrestricted history、raw database row、credential、bearer、secret、删除/审计
记录或无关 operational metadata。Adapter SHALL 无 tools、streaming、web/file access 或 fallback；每个
产品请求最多一次 provider attempt。

#### Scenario: exact provider 获批且成员仍有效

- **WHEN** provider approval、readiness record、成员 consent/authority 和预算均有效
- **THEN** host 只披露获批最小 projection，严格验证 reply 后才在同一成员范围内加密持久化

#### Scenario: provider 调用失败或配置漂移

- **WHEN** approval 失效、adapter/model/region/destination 漂移、调用 timeout/cancel/uncertain 或 output 无效
- **THEN** 系统返回固定本地 fallback reply 或错误，不调用第二 provider、不盲目重试，
  且只可持久化不含 provider body/细节的本地 fallback，不得提交未经验证的 provider reply

### Requirement: 本地实验性 ordinary health answers 必须保持受控

系统 SHALL 在 provider disclosure 前执行本地输入安全判断，并在持久化前对 provider result 执行 strict
schema、size、visibility 和 post-generation safety validation。只有本地 Alpha 专用实验开关开启时，
Alpha MAY 对普通发育、生长与健康问题提供受限回答；它 SHALL NOT 诊断、处方、建议剂量或声称医疗
权威。该开关 SHALL NOT 激活其他 composition。

Health-critical、自伤、暴力、虐待或 emergency input SHALL 进入固定拒绝/升级路径，不得用普通 generation
reply 替代。WebUI SHALL 明确显示后端实际开关状态和 `productionReady=false`。

#### Scenario: 开关开启时成员请求普通发育解释

- **WHEN** 本地实验开关开启且成员询问宝宝近期发育情况
- **THEN** 系统可在本地 safety 后调用当前已批准 provider，并在输出后再次校验
- **AND** 若带入体检，只发送当前健康意图需要的已确认最小投影

#### Scenario: 成员请求高风险医疗判断

- **WHEN** 本地安全策略把输入判为 health-critical、诊断、处方或剂量请求
- **THEN** 系统不执行普通 provider generation，返回固定安全说明与升级指引，且不声称医疗结论

#### Scenario: provider 返回越界内容

- **WHEN** reply 含诊断、剂量、危险建议、越权可见性或超出 schema/size
- **THEN** post-validator 拒绝持久化和返回该内容，并仅返回或持久化固定本地 fallback
  以及 allowlisted 脱敏状态

### Requirement: 私有存储必须加密、隔离且短期保留

系统 SHALL 只用 exact non-owner runtime role 在 FORCE-RLS 下访问 Alpha 数据，按 authenticated household/
member 进行 authority lock 和 context 绑定，并以 reviewed field protection 保存 prompt/reply。无 context、
伪造 context、配偶 context、revoked/deleting authority、直接 DML 和 role/catalog/ACL drift SHALL 固定拒绝。

Prompt/reply retention SHALL 为 code-owned、双方明确同意且不超过七个日历日；proof/session SHALL 更短。
正常 log/error/metric/readiness record SHALL 不包含 prompt/reply、ciphertext、bearer、secret、raw stable member
ID 或 stable unkeyed content digest。

#### Scenario: 配偶尝试读取或推断私有 turn

- **WHEN** 一个有效成员直接或经 API 尝试访问另一个成员的 turn、ID、计数或冲突状态
- **THEN** exact runtime/RLS/repository/API 均拒绝，且结果不披露目标是否存在

#### Scenario: turn 达到短保留期限

- **WHEN** member-private turn 达到获批且不超过七天的期限
- **THEN** 系统停止其正常使用并在批准时限内清除 active payload，不通过旧 session 或 restart 恢复

### Requirement: Alpha 必须默认没有 family-data backup

默认 composition SHALL 不创建 family-data archive、dump、snapshot、replica、object copy 或 restore path，
本地 operator SHALL 检查 exact data directory 未进入 automatic host backup，并向双方明示 machine/volume
丢失会造成历史丢失。

若发现或新增任何含 family data 的 backup/copy，当前 Alpha readiness SHALL 失效且停止新正常使用；系统
必须通过后续 OpenSpec 定义该 copy 的 expiry 和 restore-without-reactivation 后才能恢复。Provider-side
retention 始终由 provider approval 单独覆盖，不能被本地 `backupMode=none` 替代。

#### Scenario: 默认无备份 Alpha 正常启动

- **WHEN** readiness record 为 `backupMode=none` 且 local/host 检查确认没有 family-data copy/restore path
- **THEN** Alpha MAY 启动并显示数据丢失风险，但不得声称已实现 backup/restore

#### Scenario: 发现未声明副本

- **WHEN** runtime、host、operator 或配置可以创建或保留 family-data backup/copy
- **THEN** readiness 失效、正常产品入口关闭，且不得把删除 volume 当作已清除该副本

### Requirement: consent withdrawal 与 deletion 必须先停止所有正常使用

系统 SHALL 在 household deletion 或适用 consent withdrawal 成功返回前原子阻断新 login、正常读取、
context 选择、provider disclosure、generation、reply commit 与新写入。Active proof/turn payload SHALL 在
双方同意的短期限内物理清除；失败期间 authority 保持 stopped，且仅暴露最小化进度。

每次正常请求 SHALL 在 context selection、provider disclosure 和 commit 前重验 household/member、consent、
deletion state、Alpha/provider kill state 与 matching readiness version。旧 readiness record、旧 database 或
任何 copy SHALL NOT 重新激活 stopped authority。

#### Scenario: deletion 与 provider path 并发

- **WHEN** deletion 线性化点与未开始或进行中的 provider path 竞争
- **THEN** 线性化点之后没有新 disclosure 或 turn commit；不确定调用不得 fallback/retry，家庭保持 stopped

#### Scenario: readiness 或 consent 在已有数据期间失效

- **WHEN** consent/provider approval 被撤回、readiness 过期或 runtime 不再匹配
- **THEN** normal login/read/context/generation/write 失败关闭，但受限 deletion 与最小化 purge status 仍可减少数据

### Requirement: 启动只需代码版本化的本地 readiness record

系统 SHALL 定义 strict `LocalAlphaReadinessRecordV1`，包含 schema/code-owned Alpha version、单家庭两成员
scope、literal-loopback HTTPS、双方 consent references/date、exact provider approval/adapter/model/region、
本地实验性健康回答状态、safety policy version、authentication/isolation/encrypted-storage/minimal-context
check、retention、`backupMode=none`、deletion drill、created time、optional short expiry 和固定
`productionReady=false`。

Record SHALL 是 trusted local operator 显式完成的私有 checklist，不要求 signature、release key、offline
verifier、independent governance gates 或 production approval。它 SHALL 不含 family text、credentials、keys、
provider body、bearer 或 raw stable member identifier。Schema validation 的目标是避免误配置，而不是抵御
恶意 local operator。

Launcher SHALL 只接受 canonical V1 record，且其 Alpha version、provider、safety、retention、backup mode 和
runtime scope 必须与当前代码匹配。Environment MAY 提供 record path 或降低 bounds，但不得补全 missing
check、把 false 改 true、改变 provider 或扩大 scope。

#### Scenario: 八项本地 checklist 完成

- **WHEN** 双方同意、provider family-sensitive approval、实验性健康状态、安全测试、loopback/auth、配偶隔离与
  encrypted storage、短保留/no-backup、最小 context/output validation、deletion drill 均在 matching V1 record 中完成
- **THEN** launcher MAY 仅在 literal loopback 启动该 supervised Alpha，并同时报告 `productionReady=false`

#### Scenario: readiness record 缺失或不匹配

- **WHEN** record 缺失、malformed、expired、版本旧，或 provider/safety/retention/backup/scope/runtime 不匹配
- **THEN** launcher 不接受家庭文字；环境变量不得绕过或自行补全 checklist

### Requirement: Alpha 成功不得被解释为生产发布

UI、status、runbook、readiness output SHALL 始终显示 local single-household Alpha、
`productionReady=false`、获批 household/provider purpose、到期时间、短保留、无备份风险和关闭能力。

Multi-household、Internet/LAN/mobile、official WeChat/outbound、HA/replica/off-host DR、production KMS/HSM、
voice/ASR、OCR/image/file、web、proactive、queue/worker/object storage、Skills、provider tools、multiple/fallback
providers、production health answers、compliance 与 production operations SHALL 保持未实现，并且不作为本地
Alpha checklist 项。这些生产能力 SHALL 保持未实现；加入任一生产能力 SHALL 需要后续
OpenSpec，而不是复用当前 readiness record。

#### Scenario: Alpha 产品旅程通过

- **WHEN** 两名成员完成真实文字旅程、配偶隔离、安全、短保留和删除演练
- **THEN** 结果只支持该本机 supervised Alpha；不得授权另一家庭、provider、长期保留、远程部署或生产使用
