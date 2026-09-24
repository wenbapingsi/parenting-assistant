## ADDED Requirements

### Requirement: 系统 SHALL 通过可替换 adapter 接入成熟开源知识引擎

本地 Alpha SHALL 通过 provider-neutral retrieval contract 接入 RAGFlow，而不是把 RAGFlow 的
assistant、用户权限或数据模型变成产品 Agent 与知识治理事实源。adapter SHALL 使用官方检索 API 的
有界子集，并拒绝不属于已配置 Dataset 的片段。

#### Scenario: RAGFlow 返回有效检索片段

- **WHEN** 已配置的本地 RAGFlow 对问题返回同一 Dataset 的有效 chunks
- **THEN** adapter 输出有界的文档 ID、文档名、正文和相似度候选
- **AND** 不生成答案、不执行写操作、不把 RAGFlow 状态解释为产品审核状态

#### Scenario: RAGFlow 返回另一个 Dataset 的片段

- **WHEN** 任一 chunk 的 Dataset ID 与本地配置不一致
- **THEN** adapter 拒绝整个响应并返回固定无效输出错误
- **AND** 不向页面或模型暴露部分片段

### Requirement: 本地 Alpha SHALL 私密配置并测试 RAGFlow

丈夫/admin SHALL 能保存本地 RAGFlow API Key 与 32 位 Dataset ID。Key SHALL 只保存在后端私有
vault，任何 state/API/页面/日志 SHALL NOT 回显。连接测试 SHALL 只发送固定合成检索词，不读取家庭
资料。当前 endpoint SHALL 固定为 canonical loopback origin。

#### Scenario: 管理员保存有效配置

- **WHEN** 丈夫/admin 提交 Key、Dataset ID 和本地知识资料确认
- **THEN** 系统原子保存配置并只返回 `configured=true`、固定 endpoint 和 Dataset ID
- **AND** 页面立即清空 Key 输入，响应不包含 Key

#### Scenario: 妻子尝试修改配置

- **WHEN** 妻子身份调用配置或连接测试 mutation
- **THEN** 系统返回 forbidden 且不改变 vault
- **AND** 妻子仍可查看删减状态和执行只读检索预览

### Requirement: C1 检索 SHALL 只作为人工预览

已登录成员 SHALL 能输入测试问题并查看最多六条 RAGFlow 召回片段。C1 SHALL NOT 把这些片段自动
加入聊天、保存为家庭知识、写入宝宝资料或声明为可信引用。页面刷新、退出或切换成员 SHALL 清除预览。

#### Scenario: 预览公开儿童健康标准的召回效果

- **WHEN** 成员提交一个测试问题且 RAGFlow 返回有效 chunks
- **THEN** 页面显示文档名、相似度和有界片段正文
- **AND** 对话上下文、宝宝档案和产品知识版本保持不变

#### Scenario: RAGFlow 不可用

- **WHEN** 本地引擎未启动、超时、鉴权失败或返回无效结构
- **THEN** 页面显示固定失败状态且不切换其他知识服务
- **AND** 现有聊天、报告和档案功能继续可用
