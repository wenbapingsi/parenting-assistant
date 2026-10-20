## Why

当前生成链路虽然要求“简短”，但所有问题共用同一套回答指令和近似无限的正文空间。模型容易在清单、
最近记录回顾和普通建议中同时重复问题、上下文、来源和通用免责声明；这会掩盖用户真正需要的结论，也
让玩具/图书来源面板、宝宝资料徽标和知识库确定性来源附录已经承载的明细在正文中再次出现。

家庭对话需要把“默认简洁”和“可以继续深聊”同时做成稳定能力：系统根据当前问题场景选择回答密度，
用户需要更多信息时直接在下一句话中要求详细解释，而不是寻找按钮或预先配置永久偏好。健康和紧急
信息的完整性高于字数目标，不能通过字符串截断获得表面上的短答。

## What Changes

- 新增确定性的五档回答策略：`direct`、`brief`、`guided`、`safety` 和 `detailed`。已保存清单、数量、
  状态、日期等事实查询使用 `direct`；资料或近期记录回顾、一般育儿建议、健康安全回答分别默认进入
  `brief`、`guided` 和 `safety`。“什么时候开始”“是否可以”“有哪些活动适合”等需要判断或建议的
  问法使用 `guided`，不能因句式较短而降为事实短答；只有当前消息明确要求
  “详细解释/详细分析/展开讲讲/具体分析/逐项说明/多说一点/给出依据”的非健康请求才进入
  `detailed`。健康/风险场景始终使用 `safety`，显式详细意图只能要求在安全约束内多解释。
- 为五档设置可见中文正文目标和逻辑完整 JSON token 护栏：正文目标依次为 30–80、80–160、
  120–240、180–320、300–600 个中文字符附近；逻辑预算依次为 1024、1024、1024、1024、1536。
  该预算约束完整 JSON，不等同于正文字符数，也不能代替本地结构校验。MiniMax 与 Kimi 的 completion
  transport 仍使用 4096-token floor，以容纳模型推理和协议开销；transport floor 不改变回答档位、可见
  字符目标、槽位限制或本地超限处理。
- 本阶段 generation prompt family 固定为 `21`–`29`：按基础、ASQ-3、体检、宝宝资料、知识检索、
  玩具/图书上下文及精确对象组合选择版本；回答档位只调整同一族内的结构指令与输出预算。
- prompt 要求只回答所问：可选解释、行动、观察和升级字段在没有必要时保持空；事实回顾最多保留两条
  关键事实和一个必要观察建议，普通建议最多三个行动项，不重复问题、来源明细和通用免责声明。
- 玩具/图书来源继续由回答旁的徽标与既有折叠来源面板展示；知识库目前没有折叠来源面板，而由本机在
  回复后追加紧凑、确定性的来源附录，显示采用文档或不可用/无匹配状态。模型正文只在回答问题所必需
  时概括来源含义，不逐项复述版本、日期和内部坐标。
- 健康升级条件、紧急行动和固定安全回答不执行字符级硬截断。字数目标是生成约束和验收目标；结构化
  输出仍须完整闭合并通过现有 schema 与安全校验。非健康回答超出本档硬上限时，只能按档位白名单整段
  移除低优先级 section：`brief` 依次允许移除 `observe`、`actions`，`guided` 只允许移除 `observe`，
  `direct` 与 `detailed` 不做后置 section 删除。`explanation` 在任何档位都必须保留，因为它可能否定或
  限定 `conclusion`；`direct` 中 provider 意外返回的 explanation 也保留并接受硬上限检查。允许的整段
  压缩后仍超限（包括 `conclusion + explanation` 本身已超限）时，整轮 provider 输出才作为无效结果进入
  既有 fallback。任何路径都不截取 section 内字符串；`safety` 不设字符拒绝线。
- 本阶段不新增“详细说明”按钮、回答长度设置或隐藏的第二份长答案。用户只能通过下一轮自然语言追问
  请求更多说明。严格的无主题追问包含显式详细表达，以及“为什么”“为什么呢”“那为什么呢”等完整
  短句；后者只继承主题，非健康问题仍使用 `guided`，健康问题仍使用 `safety`，不会因此进入
  `detailed`。服务端先要求最近一条已保存 turn 是相同成员、会话、provider/model 的成功 `provider`
  turn，再最多沿连续的同绑定 provider 追问链回溯 8 轮恢复根问题；遇已保存的本地回答、fallback、绑定
  不一致或找不到有界根问题即失败关闭。浏览器若刚显示一条未持久化的失败请求，会阻止新的无主题
  detail/why 追问并要求重试原问题或补充主题，不能假装服务端看得到该失败请求。旧 reply 和资料快照
  从不继承；家庭 exact 资料按当前权限和生命周期重新读取，知识库则每轮 fresh re-query，
  `no_match`/`unavailable` 继续按既有 C2 非阻断降级。若本轮显式选择玩具/图书 target，该 target 优先并
  按当前 exact version 分析；只有未提交 target 的无主题追问才允许继承上一轮资源主题。
- turn 的宝宝资料、ASQ-3、体检与成长资源使用标记，以这些数据是否实际进入 generation adapter 输入
  为准，而不是依据最终采用 provider 回答还是 fallback。未调用生成 adapter 的本地回答保持未使用；
  已经投影后供应商失败则仍保留“已带入生成请求”，但该标记不证明远端成功接收或引用。知识检索不复用
  这一持久 usage marker，而继续使用本轮 fresh retrieval 的确定性 trace 附录。
- 加密 child-resource turn envelope 非破坏升级到 v6，在内部保存
  `selectionOrigin=explicit_target | inherited_context | text_selection`；v4/v5 继续兼容读取，旧记录缺少
  origin 时只为上下文型幂等重放保留兼容，不猜测公开来源。POST turn 即时响应可选返回服务端权威计算的
  `childResourceTargetDisposition=none | applied | ignored`，Web 据此核对 exact applied target 或 ignored
  null context；历史 GET 可以缺省，公开历史与来源面板都不暴露 `selectionOrigin`。

## Capabilities

### New Capabilities

- `local-alpha-scenario-aware-answer-style`：确定性场景分档、可见长度目标、逻辑完整 JSON token 护栏、
  自然语言详细追问和健康安全完整性边界。

### Modified Capabilities

- 本地 Alpha 会话持久化与即时响应合同：加密 turn envelope 兼容升级到 v6，并为 POST turn 响应增加可选
  target disposition；历史 GET 和公开 child-resource provenance 不暴露内部 selection origin。

## Non-goals

- 增加“详细回答”按钮、永久回答长度偏好或管理后台设置
- 仅因用户单独问“为什么”就展开为详细长文
- 用字符串截取、CSS 隐藏或省略号裁掉已经生成的健康升级条件、紧急行动或未闭合 JSON
- 改写资料选择、知识检索、来源 provenance、意图、安全等级或工具调用结果
- 为每个场景生成并保存一长一短两份回答，或通过第二次模型调用做摘要
- 越过 provider fallback、本地回答、另一成员/会话/provider/model、超过 8 轮的连续追问链或旧来源
  快照恢复主题
- 追溯压缩已有历史回答

## Dependencies

- 现有本地确定性 intent、安全分流和 generation provider 结构化输出合同
- 当前 `AgentDecision` 的结论、解释、行动、观察和升级建议槽位
- 已保存 turn、成员私有多轮上下文、知识库确定性来源附录以及玩具/图书来源面板

## Rollout Assumptions

- 当前范围仍是受监督 loopback 本地 Alpha 的中文文字会话。
- 正文目标区间是面向用户的质量目标，不是字节截断线；不同标点、数字和业务名称可造成小幅偏差。
  非健康档另以目标上限两倍作为异常输出护栏：只执行档位白名单允许的整段移除，始终保留 conclusion
  与可能含否定/限定信息的 explanation，保留内容仍超限才 fallback；`safety` 无此护栏。逻辑 token 预算
  覆盖完整结构化 JSON，并为字段名、转义和闭合保留空间；
  MiniMax/Kimi 的 4096-token completion transport floor 只处理推理/协议开销，不放宽可见内容策略。
- 自动化通过多供应商模拟输出固定场景和安全边界；真实 provider 仍需在 WebUI 完成短答、自然追问和
  健康升级信息的人工验收。

## Breaking-change Impact

没有 API 或数据库 breaking change。加密 turn envelope 非破坏升级到 v6 并兼容读取 v4/v5；POST turn
响应只新增可选 disposition，历史 GET 可缺省。新生成的默认回答通常更短，可选回答槽位可能为空；
明确的非健康自然语言详细请求会得到更高预算；“为什么”类无主题追问只恢复主题并保持普通/安全档；
健康/风险请求仍固定使用 `safety` 的 1024-token 逻辑护栏，并以安全完整性高于篇幅目标。MiniMax/Kimi
仅在 completion transport 层保持 4096-token floor，不改变这些逻辑预算和可见字符规则。幂等重放仍
返回同一已保存结果；未提交 target 的上下文继承不制造伪冲突，显式提交的 target 则必须与原请求精确
一致。缺少 selection origin 的 v4/v5 记录只在旧上下文重放兼容路径中接受。已有历史回答和
provider/model 绑定保持原样，宝宝资料、ASQ-3、体检和成长资源使用标记只按本轮实际 adapter 投影写入；
知识来源仍由本轮确定性 retrieval trace 表达。
