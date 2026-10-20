## Context

ASQ-3 与 `child-health-exam/v1` 已经以不可变 `document_type/schema_id` 共享
`local_pilot_asq3_reports` 的加密、RLS、生命周期、purge 和离线证据基础。当前只有 draft 可修改；
确认后的纠错只能建立另一份独立报告。本设计不将已确认行改回可编辑对象，而是使每次纠错
产生新的加密草稿和可审核的不可变关系。

## Goals

- 让家长在不覆盖已确认事实的前提下纠正 ASQ-3 或体检报告。
- 让妻子在确认前看到服务端从严格业务 schema 计算的完整差异。
- 每条 lineage 最多一个当前已确认版，并让新读取与历史来源的语义分离。
- 保持既有家庭权限、PAF2 上下文、幂等、乐观版本、purge 和离线恢复边界。

## Data model and migration `0017`

共享报告关系增加四个不可变业务字段：

- `lineage_root_id uuid NOT NULL`：该修正链的 root report ID；
- `corrects_id uuid NULL`：本行直接修正的报告 ID；
- `revision_number integer NOT NULL`：在 lineage 内由数据库事务分配的单调正整数；
- `is_current boolean NOT NULL`：该 lineage 现在可用于趋势、最新选择和新对话的已确认版。

Root 行必须满足 `lineage_root_id=id`、`corrects_id IS NULL`、`revision_number=1`。修正行必须保留
parent 的 `lineage_root_id`，`corrects_id` 指向同 household、同 `document_type`、同 `schema_id` 的行。
跨家庭或跨文档类型的边在 SQL 与 repository 两层都被拒绝。同一 lineage 内 revision number 唯一且
递增。放弃的 correction draft 仍是审计历史，因此之后的尝试可跳号；数字不表示已确认
链必然连续。
revision 的唯一与单调边界只覆盖当前保留的 lineage 行：如果妻子依永久删除合同删除尾部已放弃
attempt，该已不存在的尾号可以被之后的新 attempt 复用；`0017` 不额外保存 allocator 或 tombstone。

`is_current=true` 只能出现在 `status=confirmed`的行上，且每个
`(household_id, document_type, schema_id, lineage_root_id)` 最多一行。不同 root 的同阶段复测可同时 current；
这不是阶段或日期级全局唯一。normal draft 和 correction draft 都为 `is_current=false`。normal root
确认时变为 current；current report 停用后转为 false，系统绝不自动复活任何旧 predecessor。

迁移把每个现有行都回填为独立 root：`lineage_root_id=id`、`corrects_id=NULL`、
`revision_number=1`，仅现有 `confirmed` 行为 `is_current=true`。它不解密 ciphertext，不按日期、
阶段、原件 fingerprint 或相似 payload 建立关系。

迁移、trigger、runtime grants、RLS/attestation、purge、archive/quarantine/restore 和 down 检查必须
一起前进。如存在非 root 行或已经发生 current handoff，down migration 必须拒绝丢弃关系语义。

## Creating a correction draft

ASQ-3 和体检分别提供严格、认证、CSRF 保护的 correction-create route。请求携带 parent
的 exact `expectedVersion`、已修改的完整严格业务字段、可选替换原件和 principal-bound 幂等键。目标必须仍为当前 principal 下的
`confirmed + is_current`；草稿、已停用版、旧 predecessor、错类型或不可见目标都不能作为 parent。

事务锁定 household authority、parent 和 lineage，保证每个 current parent 同时最多一个活动
correction draft。严格重放可返回同一草稿；键的冲突复用、旧版本或并发的另一草稿返回有界冲突。

服务端在受控内存中解密并严格解码 parent payload/source，先比较请求字段和有效原件；若两者都没有
语义变化则直接返回有界冲突，不分配或保存 child。非空修正才为 child 分配新 UUIDv7 和下一个 lineage
revision，并用新 report ID、payload kind 和 source chunk 序号重新执行 PAF2 保护。明文、文件名、原件
字节和差异不进日志、浏览器存储或 provider；保留原件也必须解密后按 child 上下文重新保护，不能复制
绑定 parent ID 的 ciphertext。

创建草稿不运行 OCR、Docling、generation 或知识检索。之后继续使用既有 exact-version draft
PATCH：省略 source 时保留 child 已重加密的原件，提供 source 时在同一事务内验证并替换；若更新后
payload 和有效 source 又与 parent 完全相同，则拒绝该 PATCH，不保存空修正版。
放弃 correction draft 不改变 parent 的 current 状态；之后可以以更高 revision number 重新开始。

## Typed difference review

差异是服务端对 parent 与 child 的严格解密业务 payload 进行的类型化比较，不是对 JSON 文本、
OCR 文字或模型摘要做模糊比较：

- ASQ-3：阶段、评测日期、五个领域各自的 score/result 以及 notes；
- 体检：体检日期、月龄、身高/身长、体重、可选头围/出牙数、报告结论和复查日期；
- 原件：只暴露“未变/已替换”和经审查的媒体类型/大小摘要，不暴露 keyed fingerprint、
  ciphertext 或字节。

API 返回严格 schema-specific diff union，并使用稳定业务字段键；Web 将其翻译为中文标签并
并排显示修改前/后值。浏览器不自行判定哪些字段改变。任何 child PATCH、原件替换、重新载入
或冲突都清除本地“已复核差异”勾选。公开 correction draft 的 typed diff 必须非空：创建或 PATCH
若使 payload 和 source 都与 parent 相同就直接冲突，系统不保存空 correction draft；确认仍在锁内重算
并防御性拒绝空差异。

## Atomic confirmation and concurrency

correction confirm 请求以 path 中的 child ID 定位草稿，并精确包含 child `expectedVersion` 与
`reviewedCorrectionDiff: true`。parent 不由客户端另传版本，而由 child 的不可变 `corrects_id` 定位，并
在同一事务锁内验证仍为 current confirmed。只有活动妻子/家庭主理人可以执行。布尔值缺失/为 false、
额外字段、旧 child 版本、空差异、错类型或 parent 不再 current 都在无部分写入下失败。

事务以稳定顺序锁定 authority、lineage root、parent 和 child，重新解码两个 payload 并计算差异，然后：

1. 只将 parent 的 `is_current` 改为 `false`；它继续是历史 `confirmed` 行，且 version、payload/source、
   confirmed actor/time 和 `updated_at` 全部不变；
2. 将 child 改为 `confirmed + is_current=true`，记录妻子确认证据；
3. 只推进 child 的乐观版本和更新时间，再提交。

任何一步失败都回滚两行。并发创建/确认不得形成两个 current child。对已完成同一转换的精确重放
可返回已提交结果；改变 child 版本、lineage parent 或复核证据的重放必须冲突。

## Read models and UI

列表响应为每个报告返回有界的 lineage 投影：它是第几个 revision、是否 current、直接前驱的同源
不透明操作坐标以及当前角色允许的动作。报告坐标仅用于同源详情、修正和并发控制；Web 不把 report ID
或 lineage root ID 渲染给家庭成员，provider 也不会收到这些字段。Web 只显示“当前版”、“第 N 版”、
“待确认修正版”和历史状态。创建修正版后打开新 child 编辑器，而不是把 parent 变成可编辑对象。

ASQ-3 趋势只包含 `confirmed + is_current`，但不同 root 的同阶段复测继续保留为独立行。
体检测量比较与 latest-confirmed 选择也只包含 current。correction draft 与非 current 历史仅出现在带标识
的资料历史中，不进入模型最小投影。

工作台可从既有权威列表将 correction draft 计入 ASQ-3/体检待处理数，但本变更不新建持久任务、
负责人、已读状态或聚合 API。账号切换、退出、会话过期或迟到响应必须清理 editor、diff 和
review acknowledgement。

## Conversation and provenance

任何新请求只能选择 `confirmed + is_current` 的 ASQ-3/体检报告。ASQ-3 新对话选择器不显示
非 current 版；体检的 latest selector 跳过 correction draft 和所有 predecessor。新版的 lineage metadata、diff、
source 和内部 ID 不进入 provider。

已存储 turn 的精确 report ID/version/disclosure 不被改写。当旧 ASQ-3 parent 因修正变为非 current 时，
已有绑定对话的历史仍可读，但新绑定生成/无主题继续必须失败关闭，不自动跳到 successor 或丢掉
原绑定。用户要使用新版时必须开始一个新选择或明确重述。旧 turn 缺少精确 provenance 时不根据
当前 lineage 回填。

## Permanent deletion

现有 ASQ-3/体检单报告永久删除对独立 root 仍可用。但只要一条已确认 correction 边把两行放入同一
已确认修正链，该链任何节点的单行永久删除都必须被 API、repository 和 SQL 约束共同拒绝。这避免留下
无法解释的断链，也避免删除 current 后自动复活旧事实。

存在活动 correction draft 时，parent 不能被永久删除；先放弃草稿。放弃且从未确认的 correction
attempt 在没有 descendant 时可按既有精确删除合同处理，但不能借此删除已确认链节点。本阶段不提供
整链删除。家庭级 purge 仍必须删除全部行并在没有残留 lineage/payload/source 后才返回成功。

## Failure, privacy, and rollback

- 所有新路由继续使用 loopback session、CSRF、当前 household/member authority、FORCE RLS 和最小 grants。
- 公开错误不区分他家庭、不存在或无权坐标；日志不含 diff 值、原件名、fingerprint、明文或 ciphertext。
- 修正创建中的解密/重加密失败不创建 child；确认失败不改变 parent 或 child。
- 回滚 Web/runtime 不等于数据库降级。已有 correction evidence 时不允许移除 `0017` 或伪造独立 roots。

## Alternatives

### 原地解锁已确认报告

拒绝。它会让旧回答、原件复核和家庭确认证据随后被改写。

### 停用后建立一份无关的新报告

拒绝作为修正流程。它可用于真正独立的复测，但不能表达纠错关系或提供差异复核。

### 在浏览器中复制明文并计算 diff

拒绝。客户端不是权威 schema/diff 边界，也不应为复用原件而接收一份无需展示的明文副本。

### 删除 current 后自动恢复 predecessor

拒绝。非 current 旧版可能已被确认为错误；删除新版不能在没有新的家庭确认下重新启用它。
