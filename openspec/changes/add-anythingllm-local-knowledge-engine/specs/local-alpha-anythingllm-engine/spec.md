## ADDED Requirements

### Requirement: 本地 Alpha SHALL 在统一合同后提供可切换知识引擎

系统 SHALL 以 AnythingLLM 作为 ARM64 本地默认知识引擎，并 SHALL 保留 RAGFlow 作为显式高级选项。
两者 SHALL 归一为同一有界 retrieval contract，且 SHALL NOT 把外部 chat/agent 或审核状态当作产品事实。

#### Scenario: 默认配置尚不存在

- **WHEN** 已登录成员首次读取知识引擎状态
- **THEN** 页面显示 AnythingLLM、固定 loopback endpoint 和未配置状态
- **AND** RAGFlow 仍作为可选引擎显示

#### Scenario: 操作者切换到 RAGFlow

- **WHEN** 丈夫/admin 选择 RAGFlow 并保存有效 Key 与 Dataset ID
- **THEN** 后续测试和预览只调用 RAGFlow adapter
- **AND** 系统不复制 AnythingLLM 文档、不自动回退或同时调用两个引擎

### Requirement: AnythingLLM adapter SHALL 使用官方 Workspace 检索 API 的严格子集

adapter SHALL 只调用固定 loopback AnythingLLM Workspace `vector-search` endpoint，并 SHALL 对查询、
数量、超时、响应字节、片段字段和相似度实施上限。Key SHALL 只进入 Authorization header。

#### Scenario: Workspace 返回有效候选

- **WHEN** 已配置 Workspace 对有界问题返回有效 results
- **THEN** adapter 输出有界 document name、content、similarity 与确定性候选标识
- **AND** 不生成答案、不持久化预览、不声明候选已审核

#### Scenario: 上游返回无效或过量内容

- **WHEN** response 非 JSON、过大、字段缺失、相似度越界或结果数超过请求上限
- **THEN** adapter 拒绝整个响应并返回固定无效输出错误
- **AND** 不向页面或模型暴露部分结果或原始上游错误

### Requirement: 本地 runtime SHALL 可复现且只暴露 loopback

仓库 SHALL 提供按不可变 digest 固定的官方多架构 AnythingLLM Compose profile，并 SHALL 只发布
`127.0.0.1:3001`。正常停止 SHALL 保留本地配置和知识资料，且 SHALL NOT 隐式影响 `alpha:web`。

#### Scenario: 操作者启动默认引擎

- **WHEN** 操作者运行 `alpha:anythingllm:up` 且 Docker 与镜像可用
- **THEN** 命令准备 gitignored 本地状态、等待健康检查并报告固定 UI 地址
- **AND** 操作者可在 AnythingLLM UI 完成 Workspace、公开资料和 Developer API Key 设置

#### Scenario: 操作者正常停止引擎

- **WHEN** 操作者运行 `alpha:anythingllm:down`
- **THEN** 只停止专用 Compose 资源且不请求 volume deletion
- **AND** 下次启动仍可使用已有本地资料和设置

### Requirement: C1 预览 SHALL 与家庭私有数据和回答隔离

配置测试 SHALL 只发送固定合成查询。检索预览 MAY 发送用户输入的公开知识问题，但 SHALL NOT 读取或
上传宝宝档案、报告、对话或家庭笔记，且 SHALL NOT 自动把片段加入模型回答。

#### Scenario: 知识引擎不可用

- **WHEN** 当前引擎未启动、未配置、鉴权失败、超时或返回无效响应
- **THEN** 页面显示固定失败状态且不切换到另一个引擎
- **AND** 宝宝档案、报告和聊天功能继续可用

#### Scenario: 成员完成一次检索预览

- **WHEN** 页面显示最多六条候选片段后发生刷新、退出或成员切换
- **THEN** 当前页面清除问题和预览结果
- **AND** 产品数据库、聊天上下文和宝宝档案均没有新增该检索内容
