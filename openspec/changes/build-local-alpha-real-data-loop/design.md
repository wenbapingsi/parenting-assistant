## Context

现有会话层无条件读取最新已确认体检，并把它放进 agent context。agent 又无条件把该字段放进
供应商上下文。与此同时，健康关键词主要覆盖急性症状，因此“宝宝现在的发育情况如何”会走
普通咨询和真实模型。这既是产品准确性问题，也是最小披露边界问题。

## Decision 1: 意图与安全使用同一组发育语义

`health_description` 与本地安全规则都覆盖明确的宝宝发育、生长测量、出牙和“上次体检/最近健康检查”
表达。历史体检问法可同时命中 `query_memory`，但仍必须在存储读取前进入健康门控。规则保持
保守，不把所有包含“高、重、牙”的普通句子归为健康请求。健康能力关闭时由 safety control
plane 在鉴权和供应商调用前返回固定本地回答。

## Decision 2: 在读取存储前决定是否需要体检上下文

会话层先对本轮文本做确定性意图分类。只有同时满足以下条件才读取最新已确认体检：

1. 运行组合显式开启健康回答；
2. 本轮包含 `health_description`；
3. 配置了体检只读仓储。

agent 层再做第二道最小化：只有安全评估也确认本轮是健康相关且能力已开启，才把体检投影
交给 provider。这样普通咨询不会访问体检仓储，也不会因为上层误传 context 而泄露。

## Decision 3: 体检来源保存在既有加密 request envelope

turn 新增 `healthExamContext = { examId, version, usedForGeneration }`。新 envelope v3 使用固定
数组形状同时承载可选 ASQ 与体检来源；v1/v2 保持只读兼容。repository 的请求 fingerprint、
重放一致性和输入校验均包含该来源，避免相同 request ID 下悄悄漂移版本。

`usedForGeneration=true` 仅表示本轮进入 provider/provider_fallback 路径且该体检确实被选中；
本地 safety/policy 回答不允许标记为已使用。API 仅公开 ID、版本和使用状态，不公开测量值。

## Decision 4: 统一资料导入只解析一次并复用 schema adapter

后续统一入口按 `extract -> classify -> map -> evidence -> review -> persist` 分层。Docling、
PaddleOCR、本地 OCR 或云多模态模型只负责生成带位置/页码的证据；业务 schema adapter 负责
别名、类型、范围和保存目标。ASQ-3 与体检是首批 adapter，不再让解析供应商直接写数据库。

`POST /pilot/v1/documents/intake-preview` 对一份原件只调用一次当前所选 parser，再把同一份瞬态
OCR/RawDocument evidence 同时交给 ASQ-3 与体检 adapter 做分类。Qwen 文档解析一次接收两个已注册
schema 的字段说明；解析失败只按原有边界回退一次本机 OCR。自动分类失败时返回 `unknown`，不选择
保存目标；用户可在同一入口手工指定 ASQ-3 或体检 schema 后重新解析。

WebUI 的“导入资料”只把建议值填入目标表单的空字段，不勾选原件核对，也不调用保存 API。字段级
证据文字只在本次登录的内存预览中显示；页面刷新、退出或切换账号即清除。用户可把每个字段标为
接受、修改或拒绝并下载 `local-document-intake-feedback/v1` JSON，文件不包含原件二进制，服务器不
自动持久化这批反馈。这样可用真实测试结果优化 alias/schema，同时避免默认积累新的家庭资料副本。

## Decision 5: 本地 Alpha 默认开启实验性普通健康回答

`alpha:web` 将 `PA_LOCAL_REAL_TEXT_ALPHA_HEALTH_ANSWERS_ENABLED` 规范化为严格布尔值，未设置时默认
`true`，显式设置 `false` 可恢复原来的本地健康能力关闭提示。该开关只存在于
`PA_LOCAL_REAL_TEXT_ALPHA=true` 的 loopback composition；通用 `HEALTH_ANSWERS_ENABLED`、合成环境、
默认应用和生产门槛保持关闭。

启动组合必须把同一个布尔值同时绑定到 conversation 与公开状态，避免页面显示和实际执行漂移。
开启后仍先执行本地输入 safety：只有普通发育/生长/健康意图可以进入所选 provider；急症、诊断、
处方、剂量等既有升级/禁止边界不因开关改变。体检仓储仍仅在健康意图时读取，并只投影最小字段。

## Decision 6: MiniMax 只允许一次同供应商格式修复

MiniMax M3 当前 Chat 路径没有协议级 JSON Schema 保证。适配器先按原合同解析 wrapper、JSON 与严格
业务 schema；只有响应正文可达但 JSON 解析或 schema 校验失败时，才在同一 `AbortSignal` 和总超时内
向同一 MiniMax 配置补发一次。补发继续使用原始 user input/context/schema，只追加固定的格式纠正说明，
不会把第一次被拒正文放回 prompt，也不会改投其他供应商。第二次仍失败时保持现有 content-free
`invalid_output` 与持久本地 fallback。HTTP、鉴权、限流、超时、响应 envelope 和大小错误不做该补发。

## Failure Handling

- 健康语义命中且健康回答关闭：本地固定回答，不调用 provider，不读取体检。
- 已开启健康回答但没有已确认体检：允许生成，但来源为空。
- envelope v3 非规范、来源 ID/版本无效或重放来源漂移：固定 persistence/validation error。
- UI 缺少新字段：response schema 校验失败，不静默伪装成“未使用”。
- parser 失败：保持原有单次本机回退；仍失败则返回固定错误，绝不换云供应商。
- 分类未知：不选择 storage target、不自动预填；允许用户明确选择 schema 后重试。
- 实验开关值不是 `true|false`：启动前固定拒绝；关闭时保持零体检读取、零 provider 调用。
- MiniMax 首次 JSON/schema 不合格：同一总超时内补发一次固定格式修复；第二次不合格后固定回退，
  不反射失败正文、不放宽 schema、不切换供应商。
