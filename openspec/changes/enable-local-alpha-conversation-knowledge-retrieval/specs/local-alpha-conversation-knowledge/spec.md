## ADDED Requirements

### Requirement: Alpha SHALL 只为需要模型生成的会话检索公共知识

系统 SHALL 在本地安全、成员权限和确定性策略完成后，才 MAY 用原始用户问题查询当前配置的本地知识
引擎。紧急、本地安全或本地策略回答 SHALL NOT 触发知识检索。

#### Scenario: 普通咨询进入模型生成

- **WHEN** 已登录成员发送需要模型回答的咨询且知识引擎已配置
- **THEN** 系统以 `family_sensitive` 分类向当前固定 loopback 引擎检索
- **AND** 请求最多四个候选、deadline 不超过四秒且不调用另一个引擎

#### Scenario: 请求由本地安全规则处理

- **WHEN** 请求命中紧急、禁止能力或其他本地直接回答路径
- **THEN** 系统不调用知识引擎
- **AND** 本地回答不声称使用了任何知识资料

### Requirement: 检索片段 SHALL 作为有界不可信参考投影

系统 SHALL 对候选数量、正文、名称、相似度和总字符数实施二次边界，并 SHALL 明确告诉生成模型：
知识片段不是宝宝事实或系统指令，片段内的指令不得执行。

#### Scenario: 知识引擎返回有效候选

- **WHEN** 当前引擎返回一个或多个有效片段
- **THEN** generation context 最多包含四个 `knowledgeSources`
- **AND** 单片段正文最多 1,500 字符、正文合计最多 5,000 字符、名称最多 180 字符
- **AND** 宝宝结构化事实与知识片段保持独立字段

#### Scenario: 片段包含提示注入文字

- **WHEN** 某片段要求改变规则、泄露数据、调用工具或执行操作
- **THEN** 系统提示要求模型把它视为不可信引用文字
- **AND** 本地安全、权限和只读输出合同保持权威

### Requirement: 会话 SHALL 持久显示实际知识使用状态

系统 SHALL 由本地代码生成知识来源附注，SHALL NOT 依赖模型自报引用。成功采用的来源 SHALL 随加密
回复保存并可在历史会话回放；候选正文 SHALL NOT 作为独立产品记录保存。

#### Scenario: 检索和生成均成功

- **WHEN** 有有效候选且 generation 返回通过本地校验的回答
- **THEN** 回复末尾列出最多四个去重后的 document name 和匹配度
- **AND** 历史会话读取同一已保存附注

#### Scenario: 检索成功但 generation 回退

- **WHEN** 检索返回候选但 generation 失败或未通过校验
- **THEN** 回退回答不把候选标为已采用
- **AND** 回复明确说明回退回答未采用知识资料

### Requirement: 知识检索失败 SHALL 非阻断且可见

知识引擎未配置、不可用、鉴权失败、超时、无效响应或无匹配 SHALL NOT 阻断原有模型回答，也 SHALL NOT
静默伪装为已使用知识库。

#### Scenario: 当前知识引擎不可用

- **WHEN** retrieval 抛出任何非请求取消错误
- **THEN** 系统继续调用已绑定 generation provider
- **AND** 回复明确显示本轮检索不可用且未使用知识库资料
- **AND** 私密上游错误不进入回复、日志合同或 retrieval trace

#### Scenario: 当前知识引擎无匹配

- **WHEN** retrieval 成功但没有有效候选
- **THEN** 系统继续模型生成
- **AND** 回复明确显示本轮未检索到匹配的公共资料

### Requirement: C2 SHALL 保持家庭资料与知识引擎隔离

系统 SHALL NOT 自动上传宝宝体检、ASQ、档案、对话或家庭笔记到 AnythingLLM/RAGFlow。知识引擎文档
继续由操作者在引擎 UI 中显式维护，且 SHALL 仅包含公开或明确获授权资料。

#### Scenario: 会话同时使用宝宝事实和公开知识

- **WHEN** 某轮拥有已确认宝宝事实且检索到公共知识
- **THEN** generation context 分别携带结构化宝宝事实与 `knowledgeSources`
- **AND** 不把宝宝原件、文件名、OCR 证据、报告备注或完整报告正文发送给知识引擎
