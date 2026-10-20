## Purpose

定义未来单家庭本地真实文字试点的冻结边界，以及在任何真实家庭数据进入前必须保持不可运行、不可绕过、无副作用的预检控制面。

## ADDED Requirements

### Requirement: 冻结本地真实文字试点的最小边界

系统 SHALL 以代码清单固定未来试点边界为一个家庭、丈夫与妻子两名成员、仅文字输入和本地认证拉取界面；清单 SHALL 明确排除官方渠道、真实外发、生成模型、语音/ASR、OCR、网络检索、主动消息和普通健康回答。

候选运行拓扑 SHALL 只包含 loopback HTTPS API 与 PostgreSQL，回复 SHALL 由本地确定性逻辑生成并通过认证拉取；Redis、worker、对象存储和网络外联 SHALL 明确为 false。

#### Scenario: 查看当前试点清单

- **WHEN** 操作者运行本地真实文字试点预检
- **THEN** 系统报告 `preflight_only`、无入口、不可运行且不接受家庭数据

#### Scenario: 后续实现尝试扩大范围

- **WHEN** 代码准备加入第三名成员、非文字输入或任一外部/高风险能力
- **THEN** 精确清单测试失败，并要求新的规范变更与独立评审

### Requirement: 预检在本变更中永久失败关闭

系统 SHALL 在每种配置下返回 `ready: false`、`runnable: false` 和 `acceptsFamilyData: false`；环境值、凭证、Docker 运行状态或人工填写的批准编号均不得把任何发布门槛变为通过。

固定门槛 SHALL 包含 `field_inventory`、`retention_approval`、`deletion_stop_use`、`physical_purge`、`backup_restore`、`active_rls_roles`、`keyring_secret_files`、`negative_isolation`、`full_log_scan`、`provider_data_handling`、`family_consent`、`pediatric_safety_review`、`zero_egress_composition` 和 `pilot_release_review`。

#### Scenario: 默认运行预检

- **WHEN** 规划标记保持默认关闭
- **THEN** 系统只报告标记安全关闭，全部固定发布门槛仍为 pending，整体仍不可运行

#### Scenario: 尝试启用规划标记

- **WHEN** `PA_LOCAL_REAL_TEXT_PILOT` 被设为 true
- **THEN** 常规应用 readiness 以固定未发布错误失败，预检也报告标记必须关闭且整体仍不可运行

#### Scenario: 零提供者范围

- **WHEN** 目标清单选择零模型、ASR、OCR 或网络检索提供者
- **THEN** `provider_data_handling` 仍保持 pending，直到独立证据确认精确零提供者范围和无直接或间接网络外发路径

### Requirement: 预检命令只执行无副作用计算

预检命令 SHALL 只解析类型化配置、计算固定结果并向标准输出写一行不含敏感值的 JSON；它 SHALL NOT 打开监听器、连接或读写数据库、访问渠道或网络、写入文件，且 SHALL NOT 加载其他本地运维命令的数据库或网络能力。

#### Scenario: 配置包含秘密和依赖地址

- **WHEN** 环境中存在数据库 URL、密码或提供者凭证并运行预检
- **THEN** 输出只包含固定 profile、布尔状态、错误码和门槛标识，不包含任何配置值

#### Scenario: 命令成功退出

- **WHEN** 预检清单成功生成且进程退出码为零
- **THEN** 退出码仅表示清单生成成功，JSON 仍明确表示不可运行且不接受家庭数据

### Requirement: 候选数据库合同与默认迁移隔离

系统 SHALL 将候选 pilot DDL 放在默认应用 migration runner 不可发现的独立目录，并 SHALL
只定义 household authority、两名 member authority 和 member-private encrypted turns 三张表；
它 SHALL NOT 启用现有应用 `0010`/`0011` policy、修改默认应用表或激活任何默认应用入口。

#### Scenario: 默认 migration runner 执行

- **WHEN** 默认 API、worker 或 retained-local migration runner 枚举 repository migrations
- **THEN** 它不发现、不安装也不回滚独立 pilot 三表合同

### Requirement: 候选数据库访问必须由非所有者角色和强制行隔离约束

三表合同 SHALL 要求外部创建的 direct non-owner `LOGIN`，以精确 command/column ACL 配合
`ENABLE` 和 `FORCE ROW LEVEL SECURITY`；真实 PostgreSQL 验证 SHALL 覆盖无或伪造 principal
context、跨家庭访问、丈夫/妻子私有 turn、自有 turn 的 insert/select、authority `FOR SHARE`、
直接 `UPDATE`/`DELETE`/`TRUNCATE` 和非活动 authority。以 `SET SESSION AUTHORIZATION` 进行的
non-owner 验证 SHALL NOT 被视为 runtime credential、direct credentialed login 或连接池隔离证据。
设置 transaction-local household/member context 的 primitive SHALL 被视为可伪造的 context
传播，不得被视为认证或授权。

#### Scenario: 非 owner runtime 验证成员私有数据

- **WHEN** 外部 direct `LOGIN` 在 `FORCE RLS` 下以一个已认证成员的事务 context 查询或插入
- **THEN** 它只能访问自己的 active household/member-private rows、插入自己的 turn 并以 `FOR SHARE` 锁定自己的 authority；其他家庭或配偶的 turn 均被拒绝，且不能直接更新、删除或 truncate authority/data rows

#### Scenario: 仅设置 principal context

- **WHEN** 调用方提供 household/member GUC 值但没有未来 authenticated API 与 repository authority lock/revalidation
- **THEN** 该值不授予任何产品入口或发布权限，系统仍不可运行且所有固定 gate 保持 pending

#### Scenario: 家庭进入 deleting 但成员尚未撤销

- **WHEN** 只把 household 标记为 `deleting`
- **THEN** 当前合同不得声称已完成 stop-use；未来删除事务仍必须同步撤销成员并通过 exact-composition 负向验收

### Requirement: 候选迁移与主体事务必须重验精确运行合同

候选专用 migration primitive SHALL 在同一 one-shot migrator client 上、任何 advisory-lock/ledger
write 前验证 direct migrator/runtime identities、精确 schema state 与 `search_path`。Runtime startup
SHALL 对固定 relations/columns/constraints/indexes/policies/functions/rules/ACL fail closed；principal
transaction SHALL 在同一 one-shot runtime connection 上重验 identity/path/context。此 credentialed
database evidence SHALL NOT 被视为 authenticated API、secret custody、repository 或 composition
release evidence。

#### Scenario: 运行合同或连接身份漂移

- **WHEN** migrator 或 runtime 的 one-shot connection 出现身份、`search_path`、主体 context 或固定 catalog 漂移
- **THEN** 系统在 ledger 写入、迁移或主体数据操作前失败关闭，且不得把该结果计作产品 composition 发布证据

### Requirement: 候选私有对话仓库必须绑定可信主体

候选 private-turn repository SHALL 在任何正文 fingerprint、加密、解密或 turn SQL 前按 household
再 self-member 的固定顺序锁定并重验 active authority。外部 request ID SHALL 由可信 host 生成；
内部 turn UUID SHALL 由 household/member/request ID 域分离的 keyed PRF 派生，使相同 request ID 在
配偶或其他家庭中不会共享主键。请求 SHALL 以 canonical versioned envelope 进行 PAF2 保护，AAD
SHALL 绑定 household、member、internal turn、field、purpose 与 version；exact replay SHALL 返回同一
turn，不同正文或回复 SHALL 以固定脱敏冲突失败。

#### Scenario: 配偶复用相同 request ID

- **WHEN** 两个 active 成员各自在自己的 principal scope 使用同一个可信 host request ID
- **THEN** repository 生成不同 internal turn UUID，各自只读取自己的 PAF2 turn，且不通过主键冲突暴露另一成员是否已有记录

### Requirement: 候选秘密读取器不得替代秘密托管证据

候选 secret reader SHALL 只读取一个 canonical POSIX root 下六个固定文件，验证 root/file
owner、mode、inode、link、大小和读取期间稳定性，拒绝额外文件、symlink/hardlink、PAF1 fallback、
重复 key material 与 PostgreSQL URL override，并对 serialization 脱敏及可拥有 byte buffers 执行
幂等清零。该 reader 未被受审 provisioner/composition 使用时 SHALL NOT 视为 secret custody 或
`keyring_secret_files` gate evidence。

#### Scenario: secret 目录包含额外或可替换内容

- **WHEN** secret root 含额外文件、链接、错误 owner/mode、读取期间 metadata 漂移、PAF1 key 或 URL query override
- **THEN** reader 只返回固定脱敏错误，清除已拥有 bytes，且没有应用入口因此被激活

### Requirement: 候选数据库回滚不得充当清除操作

候选合同的 down migration SHALL 原子拒绝任何非空边界；只有经过独立批准的 purge 已清空三表时，
它才可删除合同对象，并 SHALL 保留外部管理的 migrator/runtime roles 且不得使用 `CASCADE`。

#### Scenario: 非空与空合同回滚

- **WHEN** owner/migrator 尝试对仍有任意 pilot row 的合同执行 down
- **THEN** down 以 `55000` 原子失败，并完整保留所有 rows、RLS/FORCE 状态和外部 roles
- **WHEN** 经过独立批准的 purge 已清空三表后执行 down
- **THEN** down 删除合同对象但保留外部管理的 migrator/runtime roles，且不得使用 `CASCADE`

### Requirement: 家庭删除先立即停止使用再异步清除

未来候选试点 SHALL 在家庭删除确认时先以原子操作将家庭变为不可正常使用，并 SHALL 在成功返回前阻止会话、正常读取、Agent 上下文、任务领取、提供者调用和外发；物理删除和备份轮转 MAY 异步完成，但 SHALL 有有界期限、不可泄露的进度与可审计失败恢复。

#### Scenario: 删除确认与并发任务竞争

- **WHEN** 家庭删除确认与已有或新任务并发发生
- **THEN** 删除线性化点之后的正常读取、任务领取、提供者调用和外发全部被拒绝，等待物理清除不得恢复访问

#### Scenario: 物理清除暂时失败

- **WHEN** 活动存储或备份清除遇到可恢复错误
- **THEN** 家庭继续保持停止使用，系统只记录最小化进度并在批准期限内恢复清除，不得重新激活家庭

### Requirement: 真实数据入口只能由后续发布变更引入

系统 SHALL NOT 将本预检、现有合成体验台、持久合成测试或本地 Docker 健康状态视为真实家庭数据许可。只有在全部固定门槛由不可伪造的证据关闭、对精确候选 composition 完成独立发布评审并提交后续 OpenSpec 变更后，才可引入任何可运行或接受家庭数据的入口。

#### Scenario: 操作者希望开始手工真实数据测试

- **WHEN** 任一固定门槛仍为 pending 或只有当前预检成功结果
- **THEN** 系统和运行手册继续禁止输入、导入、播种或迁移真实家庭数据
