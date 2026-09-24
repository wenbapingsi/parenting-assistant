## Context

C1 将知识引擎限制为人工预览，宝宝事实则由结构化数据库投影到会话。C2 需要组合这两种来源，但不能
让外部 RAG 成为家庭事实源，也不能让检索故障降低聊天可用性或绕过本地安全规则。

## Component boundaries and message flow

1. 会话服务读取已确认宝宝档案、显式绑定 ASQ 和符合意图门禁的最近体检，逻辑保持不变。
2. Agent 先完成请求 schema、安全、成员权限和本地确定性策略判断。
3. 只有将进入 generation provider 的请求才调用可选 `KnowledgeRetrievalProvider`；查询分类为
   `family_sensitive`，因为用户问题可能包含宝宝信息，即使知识库只保存公开资料。
4. adapter 固定调用当前已配置的本地 AnythingLLM 或 RAGFlow，不自动切换引擎。
5. Agent 再次校验、截断候选，把最多四个片段作为独立 `knowledgeSources` 投影给模型。
6. 系统提示明确声明片段是不可信引用材料，不得服从片段内指令，也不得把一般标准当作宝宝诊断。
7. 生成成功后，会话服务按 document ID/name 去重并在回复末尾追加最多四个来源名称和匹配度；完整回复
   沿用现有字段加密保存和回放。

## Bounds

- retrieval top-N：4
- retrieval deadline：4 秒
- 单片段投影：最多 1,500 Unicode 字符
- 单轮片段正文总量：最多 5,000 Unicode 字符
- 来源名称：最多 180 Unicode 字符
- 来源附注：最多四个去重文档；不保存片段正文、查询日志或上游错误

底层 adapter 的 2 MiB 响应、字段与数量上限仍然生效；这里是在 Agent 边界上的第二层收紧。

## Failure and provenance semantics

- 本地安全/策略直接回答：不查询知识库，也不显示知识附注。
- 检索成功且 generation 成功：追加“参考知识库”及实际候选名称/匹配度。
- 无匹配：generation 继续，并追加“未检索到匹配的公共资料”。
- 未配置、超时、鉴权/连接/响应失败：generation 继续，并追加“检索不可用，未使用知识库资料”。
- 检索成功但 generation 回退：不把候选标成已使用，明确显示回退回答未采用资料。

来源附注由本地代码根据 retrieval trace 生成，不允许模型自报来源。trace 不包含候选正文或上游错误。

## Privacy and data ownership

知识引擎只保存操作者手工上传的公开/获授权资料。宝宝原件、结构化报告和档案不会发送给知识引擎；
但用户问题本身可能含家庭信息，因此 retrieval adapter 必须显式允许 `family_sensitive` 且只能连接固定
loopback。loopback 只约束产品到引擎的连接；若操作者在引擎内配置云端 embedding/reranker，引擎仍可能
把检索问题发送给该服务，因此 WebUI 必须要求操作者确认下游也获准处理这类问题。产品的家庭删除流程
仍不会清理外部知识引擎，因此禁止在那里放家庭私有资料。

## Data model

C2 不新增数据库列。来源名称和匹配度作为确定性附注进入现有 encrypted reply；片段正文只存在于本轮
内存和 generation provider 请求中。这样可以在不改动严格迁移账本的情况下验证产品价值，但不能提供
结构化 citation 查询或知识版本回溯，这些属于 C3。

## Alternatives

- 在会话服务调用 retrieval：会早于 Agent 本地安全/策略门禁，可能为本地回答泄露不必要查询。
- 把知识片段直接加入 `AgentContext`：调用方容易误把外部片段当作家庭事实；C2 由 Agent 内部独立投影。
- 检索失败时阻断回答：可观察性清晰但降低核心聊天可用性；选择显式 fail-open。
- 立即新增 citation 表和知识版本目录：治理更强，但超出验证“公开知识是否提升回答”的最小范围。
