## Context

E1.1B1 已把新成长日志从 profile revision 中拆出，基础资料页面也只编辑昵称和出生日期；但首次建档仍
沿用旧五字段 bootstrap，形成“界面已经拆开、持久化仍要求第一条观察”的最后耦合。UI-A/UI-B 已建立
稳定路由和部分列表/编辑状态，ASQ-3、体检、知识资料却仍把大型表单放在列表之前。工作台同时只是静态
导航，不能可靠提示现有草稿。

本变更只做资料维护收口。它不引入新的业务聚合、持久队列或通用文档平台，并复用已经过授权与隔离验证的
repository、API 和客户端请求边界。

## Goals

- 空家庭可以只保存并确认宝宝昵称与出生日期，随后再独立维护成长日志；
- 旧 profile revision 继续可读、可审计，不伪造迁移后的成长日志；
- ASQ-3、体检、知识资料直达时先回答“已经保存了什么”，再进入新增/导入；
- 工作台能显示当前已授权资料中可行动的草稿，并诚实呈现未加载、加载中、失败与零待办；
- 复用现有权威读取，不新增跨聚合持久状态或隐含后台处理。

## Component Boundaries

### Child-profile repository

`packages/db` 继续拥有 profile normalization、canonical protected envelope、乐观版本、确认/停用与历史读取。
新写 identity-only revision 使用 canonical v3 envelope，仅包含 `nickname` 与 `birthDate`。v1（无观察日期）和
v2（含观察日期）仍由 reader 兼容；读取 v1 时保留既有日期派生规则，读取任何 legacy revision 都不得回写
ciphertext 或创建原生日志。

repository 的公开 profile data 成为 identity-only 与 legacy-complete 的严格联合类型。业务代码在读取
`observedAt`、`interests` 或 `routineNotes` 前必须显式判定 legacy observation 存在，不能用空数组、空字符串
或当前日期补齐 v3。成长日志、玩具和图书事件在按出生日期校验事件日期时复用同一个 canonical envelope
decoder；不得只凭 envelope tag 与一个形似日期的 `birthDate` 绕过主资料的 exact-key、类型和规范序列化校验。

### API

现有 `PUT /pilot/v1/child-profile/identity-draft` 成为当前首档和身份修正的统一窄入口。它接受当前历史高水位
作为 `expectedVersion`，包括全新家庭的 `0` 以及全部活动 revision 已退休后的非零高水位。空活动状态可由
它创建 identity-only draft；有活动状态时仍按现有版本替换规则生成新草稿，但 payload 始终只取请求中的
昵称与出生日期，不从 v1/v2 source 复制旧观察。`POST .../confirm` 无需观察字段即可确认该 draft，旧观察
仅留在原 revision 历史中。

旧完整 `PUT /pilot/v1/child-profile/draft` MAY 为旧客户端保留，但只能在 draft 与 confirmed 都不存在的
空活动状态使用，必须遵守当前全局高水位，且当前 Web MUST NOT 再调用它完成首次建档。观察窄接口不能向
identity-only profile 合并出新的 legacy profile observation；新的阶段记录继续走独立 growth-journal API。

ASQ-3、体检和知识资料沿用现有 list/state 与 mutation API。工作台不增加聚合 endpoint。

### Web management console

基础资料编辑器在空档案与已有档案中都提交同一个 identity-only 请求。成功后回到查询/草稿审阅状态；
妻子可以直接确认。成长日志页面只在确认身份存在后开放原生日志创建，并对“尚未确认基础资料”给出明确
引导，不要求基础资料页面暂存或拼装第一条观察。

ASQ-3、体检、知识资料各自使用小型页面状态机：

```text
route/login -> list.loading -> list.ready | list.error
list.ready  -> explicit create/import -> editor
editor      -> cancel -> list.ready
editor      -> successful save -> authoritative reload -> list.ready
editor      -> validation/service failure -> editor with input retained
```

直达或刷新不自动选择文件、不启动 OCR/Docling/模型、不上传、不保存、不确认、不发布。已有 draft 的编辑/确认
仍通过原有详情动作进入；create/editor 只是呈现状态，不是权限判断。

工作台为每个现有权威来源维护独立 `idle | loading | ready | error` 状态，并从已经成功返回的当前账号响应中
有界推导：待确认 profile draft、ASQ-3 draft、体检 draft，以及当前成员有权读取时的知识资料 draft。聚合器
只输出删减后的分类计数、状态和规范路由，不保存报告/版本 ID 或资料正文。任一来源失败不得把该分类显示为
`0`；其他已成功分类仍可显示并操作。

## Message Flow

### 首次 identity-only 建档

```text
基础资料编辑 -> identity-draft(expectedVersion=当前高水位, nickname, birthDate)
             -> 加密 v3 draft -> 权威 profile state
             -> 妻子 confirm(exact draft version)
             -> confirmed identity -> 可创建独立成长日志
```

保存和确认都不调用 generation、OCR、知识引擎或联网服务。并发写入继续由 exact expected version 冲突，
客户端重新读取后由用户决定是否重做。

### 列表优先与工作台快照

```text
login / refresh / relevant mutation
  -> existing profile state + ASQ list + health list
  -> existing knowledge list only when caller already has that authority
  -> per-source loading/ready/error
  -> in-memory bounded pending summary
  -> dashboard cards link to canonical workspaces
```

这些读取不形成单一数据库事务；快照代表各响应到达时的当前页面观察。相关成功 mutation 必须使对应分类
失效并从其权威响应重算。退出、会话失效或账号切换必须先提升 request generation，再清除所有计数与状态，
使旧响应不能写入新账号工作台。

## Data Model and Compatibility

identity-only canonical payload 为：

```json
[3,{"birthDate":"2024-11-01","nickname":"小蛮"}]
```

字段顺序、UTF-8 限制、日期合法性、PAF2 purpose/context、ciphertext 列、版本元数据、actor、确认时间、
retirement reason 和历史上限保持不变。v3 没有可选 observation 键；absence 表示该 revision 从未承载旧
阶段观察，不得解释成“兴趣为空”或“作息为空”。

v1/v2 revision 仍作为 legacy-complete profile 返回，以支持历史、兼容展示和旧 turn 语义。新 identity
revision 替换旧 confirmed 后，旧 revision 的原始确认/retirement 证据继续保留；本变更不复制其观察到
`local_pilot_child_growth_journals`。

工作台没有持久 data model。计数是当前浏览器内由权威、受限集合响应派生的 presentation state；刷新即可
重建，不具备任务 ID、领取人、已读、完成或审计含义。

## Security and Privacy

- 所有读取与 mutation 继续要求现有 authenticated session、active authority、same-origin/CSRF 规则；
- 工作台只能消费当前成员已经获准读取的响应，不得为无权限成员额外请求或泄露知识目录数量；
- overview state、编辑器模式和首次 identity 输入不得写入 localStorage、IndexedDB、URL 或日志；
- 客户端 request generation/abort 边界覆盖 profile、ASQ、体检、知识与工作台派生状态，阻止跨账号晚响应；
- 工作台只显示业务名称、计数和动作，不显示内部 ID、文件名、正文、API Key 或 provider 原始错误；
- identity-only 改动不扩大模型披露：birth date 仍只在本机派生月龄，provider 只收到既有允许的最小投影。

## Provider and External-service Boundary

本变更不新增 provider adapter，也不改变模型、OCR、Docling、联网书目或 AnythingLLM 的调用条件。打开路由、
列表、工作台或切换 create/list 视图均不得调用这些服务。只有用户在现有表单内执行既有显式动作并满足原有
逐次同意时，外部调用才可发生。

## Failure Handling

- profile v3 normalization、保护或 reveal 失败继续 fail closed，不返回部分身份；
- identity save 的 stale high-water/version 返回冲突，不覆盖当前 draft/confirmed/history；
- 旧 runtime 不能解析 v3 时不得尝试把它降格为 v1/v2 或空观察；部署/回滚必须保留 v3 reader；
- 列表加载失败显示可重试错误，不显示权威空状态，也不自动打开 create 表单；
- 工作台某一来源失败时只把该分类标记为不可确认，保留其他 ready 分类，不合计一个误导性的“全部为 0”；
- 保存失败保留当前 editor input，成功后只有权威 reload 能更新列表和待办计数；
- 会话失效立即清空页面内快照和私有表单，不等待用户确认继续使用失效凭据。

## Observability

现有结构化请求结果可记录路由、删减错误码、耗时与状态，不得记录 identity 字段、报告内容、知识元数据、
文件名、内部对象 ID 或客户端派生计数明细。自动测试分别断言每个来源的 idle/loading/error/zero 状态，避免
仅靠日志推断界面真值。

## Deployment and Migration

无 SQL migration。部署顺序是：先确保 repository/API/Web bundle 同时包含 v3 reader 与联合 response schema，
再允许浏览器写入 identity-only revision。升级后重启本地 Alpha，使用现有 runtime attestation 验证数据库
schema；不新增环境变量、服务、端口或容器。

回滚 UI 可以恢复旧列表布局，但运行时仍必须保留 v3 reader。若要完全回滚到不认识 v3 的二进制，必须先
证明数据库中不存在 v3 revision；本变更不提供破坏性转换工具。

## Alternatives Considered

### 继续让首次身份在浏览器内等待第一条日志

无需 envelope 演进，但会把稳定身份与阶段观察继续耦合，并诱导用户在只有出生资料时制造不真实记录，
因此不采用。

### 把 identity 和 legacy observation 拆成两张 profile 表

边界更纯，但现有 revision 已能以版本化 ciphertext 兼容联合类型，新增表和迁移会扩大删除、RLS、历史和
确认变更面。本阶段采用 v3 identity-only envelope，原生日志继续使用已经存在的独立聚合。

### 新增服务端 dashboard 聚合 API

可以得到单次响应，但会重复已有授权/list 逻辑，并容易被误解为持久待办读模型。本阶段数据量和集合均有界，
采用现有权威响应的客户端聚合；需要事务快照或任务生命周期时再单独设计。

### 建设持久审核队列

能支持负责人、已读、通知和跨设备同步，但超出当前单机资料维护闭环，也会引入新的 retention 与权限模型，
明确延期。

### 默认继续展示新增表单

少一次点击，但会让用户难以确认已保存内容、重复导入，并把高成本 OCR/发布控件当作页面主状态，因此改为
列表优先。

## Validation

- repository/API 测试覆盖 v3 canonicalization、v1/v2 read compatibility、空档案/非零高水位 identity save、
  妻子确认、冲突、未知字段与 provider 零调用；
- Web 静态/状态测试覆盖首档不再要求观察、ASQ/体检/知识默认列表、显式 create/cancel、失败输入保留；
- 工作台状态测试覆盖各来源 idle/loading/ready/error、真实零、部分失败、账号切换晚响应和成功 mutation 重算；
- 运行 format、typecheck、lint、focused/full tests 与 strict OpenSpec validation；
- attended 浏览器走查覆盖两位账号、首次建档确认、三个列表空/非空/错误状态、待办增减、刷新/后退与服务重启。
