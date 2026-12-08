## Context

玩具/图书顶层行已经表示一个实物实体，而不是抽象产品或作品。现有 `status=active|archived` 管理应用内
生命周期；它不能表达实物已出售或转赠后仍需保留历史。把两种状态合并会使“归档但仍在手”“活跃但已
转赠”等合法组合消失，因此本变更采用正交状态，并继续以稳定 resource ID 隔离全部 nested history。

## Domain Model

`child-toy/v2` 和 `child-book/v2` 在原 v1 领域字段后增加：

- `holdingStatus`: `held | sold | gifted`，新建及 v1 内存升级默认 `held`；
- `purchaseChannel`: 可空、有界文本；
- `purchaseAmount`: 可空的规范十进制定点字符串，不经过 JavaScript 浮点数；
- `purchaseCurrency`: 可空的大写 ISO-4217 代码。

`purchaseAmount` 与 `purchaseCurrency` 必须同时为空或同时有值。`acquiredOn` 和
`acquisitionMethod` 保持原语义，不由购买字段替代。持有状态变化不修改 `active|archived`，归档/恢复也
不修改持有状态。旧记录的 nested rows 始终继续引用旧 ID；新份记录只创建新的顶层 ID。

## Versioned Encrypted Payload

保护明文采用规范 envelope `[version, schemaId, payload]`。reader 明确接受：

- `[1, "child-toy/v1", legacyToy]` / `[1, "child-book/v1", legacyBook]`，严格按 v1 字段重建规范
  明文后才在内存补默认持有字段；
- `[2, "child-toy/v2", toy]` / `[2, "child-book/v2", book]`，严格校验完整 v2 字段和规范序列化。

新建和任何后续资源本体更新均写 v2。旧 PATCH 合同仍发送完整 v1 业务对象但不认识扩展字段；repository
在同一事务内先解密当前行，再把当前持有/购买字段合并到旧请求后写 v2。新客户端发送扩展字段时必须四项
齐全，避免省略是“保留”还是“清空”的歧义。未知版本/schema、非规范金额或不能规范重编码的明文失败关闭。

## Search and Duplicate Preflight

列表的 `status` 和 `holdingStatus` 是独立可选筛选。`query` 在当前 household 的全部受容量约束记录上执行，
覆盖 active/archived 和三种持有状态，只有显式传入筛选时才收窄。由于敏感身份字段保持加密，repository
在 principal transaction 内读出有界集合、逐行解密、规范化匹配，再稳定分页；不新增明文索引或跨家庭
缓存。

preflight 也在同一 household 边界内扫描全部状态。图书把有效 ISBN-10 换算为对应 978 ISBN-13 后比较，
等价 ISBN 为强匹配，规范化同书名为弱提示。玩具的规范化条码或规范化品牌加完整型号为强匹配，规范化
同名为弱提示；只有“玩具”等泛称不产生有效候选。候选返回稳定 ID、版本、双状态、强度、原因、显示名和
更新时间，不返回其他家庭数据。

## Attempt and Create Protocol

浏览器为一次新增意图生成一个 idempotency key，并用它调用 preflight 和 create；服务端由同一 key
确定性推导 resource ID。同 attempt 的超时、断线或未知结果重试继续使用原 key：若顶层记录已提交，返回
同一记录；不得创建第二条。非空 preflight 候选会附带 `duplicateConfirmation`，即绑定资源类型、
家庭成员、attempt ID、规范草稿与候选投影（含版本）的固定长度摘要。create 仅在收到明确的
`createAnyway=true` 且摘要与当前候选集一致时继续。成功被页面确认后清除该 attempt；用户再次明确
新增时生成新 key，因此允许相同 ISBN/产品建立另一独立实体。

重复面板中的“查看旧记录”只切换详情，不清空新增编辑器快照；返回新增视图时恢复草稿和原 attempt。
“仍然新增”只确认用户核对过的候选集，不把旧资源内容或 nested history 复制到新记录。服务端 create
在家庭写事务内重新计算候选摘要，候选新增、移除或版本变化时拒绝旧确认。Web 用原 attempt 刷新候选，
保留草稿，并等待用户重新操作。已提交的同 attempt、同载荷重放先返回原记录，不依赖候选当前状态。

## Security, Privacy, and Operations

持有、购买、ISBN/条码和名称仍位于 PAF2 payload，复用 FORCE RLS、家庭 authority、stop-use、purge 和
离线恢复边界。搜索、preflight 和 create 不调用 generation、catalog、OCR、照片或知识 provider；不记
录查询正文、候选 payload、金额或家庭身份到日志。历史 retained/deleted/WAL/backup 语义不变。

开发与独立 QA 只使用合成数据和 WI 隔离 worktree。候选代码不得加载到共享 `127.0.0.1:3444`、共享
数据库或卷；真实 provider 和真实儿童数据不在本变更验收范围。

## Rejected Alternatives

- 用数量列聚合同款：无法隔离不同获得/出售时间及历史。
- 把 sold/gifted 映射为 archived：混淆实物持有和应用生命周期，也无法独立筛选。
- 新增明文搜索列或 SQL migration：扩大隐私面且超出批准范围。
- 只在浏览器查重：并发、旧客户端和未知网络结果无法保证幂等。
- 更新旧资源并清空历史后复用：破坏历史事实与审计语义。
