## Context

D2.1 的本地分类器适合“最近读过哪些书”这类集合问题，但无法可靠解析“这个玩具”，也不应仅凭名称
猜测两个同名实物中的哪一个。资源详情已持有服务端返回的 ID 和版本，因此 D2.2 采用显式坐标，而不是
新增会话级隐式记忆。精确目标还允许在单资源边界内安全读取 D1 已保存的能力关联、挑战或目标。

## Goals

- 从资源详情到对话建立显式、可取消、逐 turn 的精确对象选择。
- 仅对精确目标读取有界能力/挑战/目标，并把 catalog 陈述与家庭事件证据分开。
- 由代码计算可复验的阶段摘要，让模型只负责解释和提出不写回的观察建议。
- 保存足以支持幂等、历史来源和当前详情定位的加密 provenance。
- 在归档、删除、版本变化、账号切换和迟到响应下 fail closed。

## Decisions

### Selection is per turn, not per conversation

请求可选携带 `childResourceTarget`：`kind`、UUIDv7 `resourceId` 和正整数 `version`。浏览器只把“当前
分析对象”保持到该轮成功返回；失败重试继续使用冻结坐标，成功后立即清空。服务端不得从 conversation
的上一轮推断目标，连续追问需要重新选择。首轮和续轮使用同一规则。

同一 idempotency key 的重放必须比较归一化文字、既有 ASQ 绑定语义和进入资源上下文的有效 target。保存
的非空 `childResourceContext.target` 与请求不一致时返回 replay conflict；没有显式 target 的 D2.1 turn
保存 `target=null`。本地安全、写操作或无资源意图使 `childResourceContext=null` 时，浏览器提交的 target
不生效也不持久化，重放不应因这个已忽略坐标冲突。

### Exact target is server-authoritative and active-only

repository 只按服务端 session principal、kind、ID 和 exact version 读取。资源不存在、已归档、版本不符
或不属于当前家庭时不得回退到名称搜索，也不得泄露是哪一种情况。API 返回统一的 target unavailable/
version-conflict 产品错误；Web 清除选择并要求重新打开当前档案。

文字分类与 exact target 冲突时，以显式 target 的 kind 限定读取，不能因为问题提到另一个名称而读取第二
个资源。普通安全门禁仍先执行；风险、写操作或无资源分析意图的请求不能借 target 扩大生成能力，其资源
context 为 null。

### Projection widths remain distinct

D2.1 文字检索继续只读 active resource identity 和日期事件，最多五资源/五事件。D2.2 exact target 固定
一个资源，并最多读取五条日期事件，同时最多读取该资源有界的能力关联/挑战或目标。玩具能力关联只表示
“可能支持练习”，不能作为宝宝表现；挑战/目标只表示家长定义的观察框架，只有日期事件、事件阶段和理解
信号才是实际观察证据。

provider 投影不含资源/子记录/事件 ID、catalog URL、未采用记录或完整资料库。家庭资料永不送入知识
引擎；公开知识检索仍是独立来源，不能覆盖家庭事实。

### Deterministic summary precedes generation

应用代码在五条已采用事件内计算：

- 首次与最近一次实际发生日期；
- 首次与最近阶段，以及二者是否变化；
- 被采用事件实际关联到的挑战/目标；
- 图书事件中实际记录的理解信号；
- 当前有界挑战/目标中尚没有采用事件证据的项目。

摘要不得跨未读取历史推断长期趋势，不得把事件次数变成“掌握”或把能力关联变成表现。模型输出应分为
已记录表现、在当前窗口内的变化、证据不足处和下一步可尝试的玩法/共读/观察点。建议只是文字，不产生
领域写操作。

### Provenance and source navigation

加密 turn envelope 在既有 intent/status/disclosure/sources 上增加 `target`。精确读取成功时 target 与唯一
source 的 kind/ID/version 必须一致；无 target 的 D2.1 来源保持 null。即时响应、精确重放、刷新和重启
恢复保存值，不根据当前资源反推。

公开来源仍返回 kind、资源坐标、保存时显示名/版本和采用事件坐标，供同源页面定位；UI 文本不显示内部
ID。点击来源时页面重新走当前 principal 的详情 API：资源仍存在则打开当前详情并按事件 ID 高亮仍可见
的采用记录；当前版本不同要同时说明“回答引用 vN / 当前 vM”；删除或无权读取只显示不可用，不回退到
其他同名资源。来源面板本身继续展示保存时的事件日期，因此旧事件已删除时仍能解释回答当时采用范围。

### Browser lifecycle

当前对象只保存在页面内存，不进 localStorage/sessionStorage。登出、会话过期、快速账号切换清空；选择
对象被本页归档或删除后立即清空。发送中的请求冻结当次 target，取消页面选择不能改变已经发出的请求；
所有详情跳转和响应都受 session generation fence 约束，旧账号迟到结果不得渲染到新账号。

## Failure handling

- exact target 无效、已归档或版本变化：不做模糊回退，清除页面选择并提示重新打开档案；
- repository / provider 配置不可用：普通 D2.1 可持久 repository unavailable 语义；D2.2 精确目标读取失败，或当前/对话固定的 generation provider 配置在提交前无法绑定，则整轮中止、不持久化 turn 且不调用模型，Web 保留冻结目标供同请求重试；
- generation 失败：保留 target/source provenance 和真实 disclosure，沿用固定 provider fallback；
- 来源详情已删除：历史回答和名称/日期快照仍显示，但详情按钮只报告当前不可读；
- 深链加载时切换账号：丢弃迟到结果，不使用旧 source 坐标请求新账号数据。

## Privacy and safety

- 浏览器只能提交 kind/ID/version，household/member 永远来自 session；
- API schema 拒绝未知字段、非 UUIDv7、非正版本和额外嵌套值；
- UI 不显示 ID，provider 和 knowledge provider 均不接收 ID；
- ability/challenge/goal 与 event 仍受五事件和既有 envelope 字节上限保护；
- 日志不得记录 target ID、资源名、挑战/目标正文、事件日期或家庭观察。

## Alternatives

### 把当前资源绑定到整段 conversation

拒绝。用户可能在同一对话比较不同资源，隐式绑定容易让后续普通问题继续披露旧对象。

### 只把资源名称自动填入输入框

拒绝。名称不是唯一坐标，同名实物/版本会产生歧义，也不能建立 exact-version 幂等合同。

### 让模型自行统计全历史

拒绝。它扩大披露且难以复验。D2.2 只使用本地代码在最多五条已选择事件内生成确定性摘要。

### 点击来源直接使用永久事件 URL

暂不采用。当前 Alpha 没有公开路由和事件独立详情；同源认证后打开资源详情并高亮足以完成核对。
