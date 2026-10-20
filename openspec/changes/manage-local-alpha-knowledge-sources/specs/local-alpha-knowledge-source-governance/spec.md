## ADDED Requirements

### Requirement: Alpha SHALL 在本机保存公开知识资料的不可变版本

系统 SHALL 只接受 PDF、Markdown 或纯文本公开/获授权资料，单份不超过 8 MiB。每次上传 SHALL 创建
不可编辑 draft，保存来源元数据、原件 SHA-256 和内容寻址对象；上传草稿 SHALL NOT 调用知识引擎。

#### Scenario: 管理员上传有效官方标准

- **WHEN** 管理员提交有效原件、稳定 sourceKey、标题、版本、发布机构和公开资料确认
- **THEN** 系统在本机创建状态为 draft 的新版本
- **AND** 返回版本 ID、来源元数据和 SHA-256，但不返回本机对象路径
- **AND** AnythingLLM 没有收到文件

#### Scenario: 同一版本重复或原件无效

- **WHEN** sourceKey 与 versionLabel 已存在，或文件格式、大小、签名、元数据不合法
- **THEN** 重复版本返回专用冲突错误，其他情况返回固定无效资料错误
- **AND** 不修改已有版本且不调用 AnythingLLM

#### Scenario: 页面再次保存已经存在的资料版本

- **WHEN** 当前目录已经包含相同 sourceKey 与 versionLabel
- **THEN** WebUI 在读取文件字节和发起请求前提示该版本及其当前状态，无需重复保存
- **AND** 提示上传新版时保留 sourceKey、填写新的 versionLabel
- **AND** 并发或过期页面绕过前端检查时，后端仍返回 `knowledge_source_version_exists`

### Requirement: 发布 SHALL 是管理员逐份确认的 AnythingLLM 动作

系统 SHALL 只允许管理员发布 draft，并 SHALL 要求显式发布确认。发布 SHALL 只支持当前已配置的本机
AnythingLLM，使用私有 vault Key 调用官方文件上传 API并加入当前 Workspace。发布前 SHALL 通过
Workspace 列表确认配置的是实际存在的 Slug；显示名称不能代替 Slug。

#### Scenario: draft 发布成功

- **WHEN** 管理员确认发布且 AnythingLLM 返回一个有效上传文档
- **THEN** 系统记录 Workspace 和外部文档映射并将该版本标为 published
- **AND** 浏览器响应不包含 API Key、catalog 路径或原件字节

#### Scenario: 引擎未配置、不是 AnythingLLM 或上传失败

- **WHEN** 管理员发布但没有可用 AnythingLLM，或上游鉴权、限流、超时、连接、响应失败
- **THEN** 系统不把版本标为 published
- **AND** 返回固定删减错误且保留 draft 供人工排查

#### Scenario: Workspace Slug 不存在

- **WHEN** 管理员发布 draft，但当前 Slug 不在 AnythingLLM Workspace 列表中
- **THEN** 系统在上传原件前拒绝发布并提示核对 Slug，而不是显示名称
- **AND** draft 保持不变且 AnythingLLM 不新增文档

#### Scenario: 当前 AnythingLLM 上传响应没有 name

- **WHEN** 上传成功响应包含一个有效 `custom-documents/<name>` location 和匹配的 managed title，但省略 `name`
- **THEN** adapter 从受限 location 派生 name，并完成产品发布提交
- **AND** 不因可选响应字段缺失误报结构化输出错误

#### Scenario: 上次上传已接受但产品尚未提交

- **WHEN** 重试发布时 `custom-documents` 已存在与该版本 managed title 和受管文件名前缀唯一匹配的文档
- **THEN** 系统把现有 location 加入已校验 Workspace 并完成发布
- **AND** 不再次上传同一原件；零个匹配时才上传，多个匹配时失败关闭

#### Scenario: 当前检索响应包含空 chunkSource

- **WHEN** AnythingLLM 返回非空 title、有效 chunk 与 score，同时把可选 `chunkSource` 返回为空字符串
- **THEN** adapter 使用非空 title 作为文档身份并接受该候选
- **AND** title 与 chunkSource 都为空时仍失败关闭

### Requirement: 管理员 SHALL 能仅修正知识目标而不重新输入 Key

系统 SHALL 允许管理员为当前已配置知识引擎修改 Workspace Slug 或 Dataset ID，并 SHALL 从私有 vault
复制现有 Key 到原子替换，不向浏览器返回 Key。更换引擎仍 SHALL 要求重新输入对应 Key。

#### Scenario: 修正当前 AnythingLLM Workspace Slug

- **WHEN** 管理员保持当前 AnythingLLM、API Key 留空并提交一个有效新 Slug
- **THEN** 系统只更新 targetId，保留原 Key，并清空页面 Key 输入框
- **AND** 后续合成连接测试与发布使用新 Slug

#### Scenario: 留空 Key 同时切换知识引擎

- **WHEN** 管理员选择另一个知识引擎但不输入新 Key
- **THEN** 页面和后端拒绝配置变化
- **AND** 原引擎、targetId 与 Key 保持不变

### Requirement: 草稿元数据识别 SHALL 是瞬时且仅供预填的建议

系统 SHALL 能在保存 draft 前从 PDF、Markdown 或纯文本识别资料类型、标题、版本、发布机构、文号、
发布日期和实施日期，并 SHALL 从文号或标题派生稳定 `sourceKey`。PDF SHALL 只先发往固定 loopback
Docling，且元数据预填 SHALL 只解析前 4 页并关闭表格结构模型；文本文件 SHALL 在本机读取。只有管理
员显式同意时，有界提取文字才可发送给当前所选模型。
识别 SHALL NOT 创建或修改目录版本、调用知识引擎发布、覆盖已有表单输入或把建议视为已审核事实。

#### Scenario: 官方标准被识别并预填

- **WHEN** 管理员确认资料公开并对 `WS/T 423—2022` 原件执行元数据识别
- **THEN** 系统建议 `ws-t-423`、官方标准、标题、2022 版本、发布机构和原文可证日期
- **AND** 页面只填写当前为空的字段，管理员可在保存 draft 前修改

#### Scenario: 未同意模型辅助

- **WHEN** 管理员未同意模型辅助
- **THEN** 原件和提取文字不发送给模型
- **AND** 页面仅保留本机规则建议或手工输入

#### Scenario: 模型辅助失败

- **WHEN** 管理员已同意，但当前模型不可用、超时或返回无证据字段
- **THEN** 原件不发送给模型，页面保留本机规则建议
- **AND** 不创建 draft、不自动发布且不覆盖已有输入

#### Scenario: PDF 本机解析超过普通 API 期限但仍在文档期限内

- **WHEN** 管理员识别 PDF，Docling 解析耗时超过普通 API 的 30 秒但未超过 90 秒
- **THEN** 元数据识别操作继续完成，而不是提前返回请求已取消
- **AND** 整个流程仍受 125 秒服务端总期限和 155 秒浏览器期限约束

#### Scenario: 大 PDF 使用封面快速通道

- **WHEN** 管理员对大 PDF 执行资料元数据识别
- **THEN** Docling 只解析第 1–4 页且不运行表格结构模型
- **AND** 保存草稿或发布时仍使用未经裁剪的完整原件
- **AND** 页面明确该范围，前 4 页没有的字段保持为空并允许手工填写

### Requirement: 新发布版本 SHALL 替代同一资料的旧发布版本

同一 `sourceKey` 新版本发布成功后，系统 SHALL 将原 published 版本改为 superseded；两个版本的原件、
哈希和来源元数据 SHALL 保留。

#### Scenario: 2022 版替代 2013 版

- **WHEN** `ws-t-423` 的 2013 版已发布且管理员发布 2022 版
- **THEN** 2022 版成为唯一 published 版本
- **AND** 2013 版显示为 superseded 且不再进入检索上下文

### Requirement: 已发布目录 SHALL 成为 Alpha 检索白名单

首份受管资料发布后，预览和会话 SHALL 只采用可映射到当前 published 产品版本的 AnythingLLM 候选。
系统 SHALL 过滤手工文档、draft、superseded 和未知候选，并 SHALL 使用产品标题与版本显示来源。

#### Scenario: 引擎同时返回手工文档和当前发布版本

- **WHEN** AnythingLLM 返回一个未受管手工文档和一个当前 published 版本
- **THEN** Alpha 只把当前 published 版本投影给预览或 generation
- **AND** 来源显示产品标题与版本，并用产品 versionId 作为 documentId

#### Scenario: 尚无受管发布版本

- **WHEN** catalog 为空或只有 draft
- **THEN** 系统保持 C2 legacy 检索行为，便于迁移既有测试资料
- **AND** 页面明确目录尚未启用发布白名单

### Requirement: C3.1 SHALL 保持家庭私有资料隔离

知识资料上传确认 SHALL 明确禁止宝宝体检、ASQ、档案、家庭对话和个人笔记。现有家庭删除流程 SHALL
NOT 声称删除 AnythingLLM 或公开知识 catalog。

#### Scenario: 家庭报告继续由产品数据库管理

- **WHEN** 用户保存或删除宝宝体检、ASQ 或档案
- **THEN** 系统不创建知识来源版本且不调用 AnythingLLM 文档上传 API
