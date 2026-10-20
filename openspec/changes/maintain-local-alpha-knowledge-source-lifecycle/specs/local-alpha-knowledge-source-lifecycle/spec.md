## ADDED Requirements

### Requirement: 受管目录模式 SHALL 在首次可能写入远端前永久保持

系统 SHALL 把是否启用产品白名单与当前 published 数量分离。已有 published/superseded 映射的 v1 目录
升级后 SHALL 启用治理模式。首次受管发布 SHALL 先通过本地 revision 与远端 Workspace 只读预检，再在
任何远端 mutation 前持久化 `publish_pending` 并启用治理；启用后 SHALL NOT 自动关闭。

#### Scenario: 错误 Workspace 在发布前被拒绝

- **WHEN** exact revision 有效，但配置的 Workspace 不存在或凭据无法完成只读验证
- **THEN** 草稿保持普通可删除状态，governanceEnabled 不因该请求改变
- **AND** 系统不上传、不挂载，也不创建 publish_pending fence

#### Scenario: 上传结果未知后安全重试

- **WHEN** publish_pending 的远端上传可能已完成，但本地发布映射尚未提交
- **THEN** 页面不允许删除该草稿或切换绑定目标，并允许按同一 revision/Workspace/managed identity 重试
- **AND** 唯一候选已挂载时不重复更新 embeddings；完成后提交精确映射

#### Scenario: 撤回最后一份当前资料

- **WHEN** 管理员撤回目录中最后一份 published 资料
- **THEN** 新预览和新会话不再采用该资料
- **AND** 系统返回零个受管候选，而不是采用 AnythingLLM 中的手工或未知文档
- **AND** superseded 旧版不自动复活

### Requirement: 管理员 SHALL 能永久删除未发布草稿

系统 SHALL 只允许管理员以 exact version/revision 和明确确认删除从未开始发布的普通 draft。
`publish_pending` SHALL NOT 走草稿删除。普通草稿删除 SHALL NOT 调用知识引擎；内容对象只在没有其他
目录版本引用时回收。

#### Scenario: 删除误传草稿并重新录入

- **WHEN** 管理员确认删除一个当前 revision 的 draft
- **THEN** 目录不再返回该版本，AnythingLLM 没有收到请求
- **AND** 无引用原件被回收，共享原件仍保留
- **AND** 同一 sourceKey 和 versionLabel 可以重新创建

#### Scenario: 陈旧页面或非管理员删除

- **WHEN** revision 已变化、目标不是 draft，或当前成员不是管理员
- **THEN** 系统拒绝操作且不修改目录、不回收原件、不调用 AnythingLLM

### Requirement: 撤回 SHALL 先停止本地采用再清理外部副本

系统 SHALL 允许管理员撤回 published/superseded 版本。系统 SHALL 先持久化 withdrawn，使新检索立即
拒绝该版本，再按精确映射从 Workspace 脱离并从 AnythingLLM 永久删除。

#### Scenario: 外部清理全部成功

- **WHEN** 管理员确认撤回当前 revision，精确远端文档可验证、可脱离并可永久删除
- **THEN** 记录进入 cleanup_complete，且不再参与新回答
- **AND** 无其他引用时本机原件被回收
- **AND** 页面不展示远端坐标、本机路径或 Key

#### Scenario: 上游超时或成功后无法复查

- **WHEN** 本地撤回已提交，但外部清理超时、失败或无法确认终态
- **THEN** 记录保持 withdrawn，并显示外部清理待重试/失败
- **AND** 新回答仍不得采用该版本
- **AND** 系统不得宣称完全删除，也不得改删相似或未知文档

#### Scenario: 重启后重试外部清理

- **WHEN** 管理员明确确认对 cleanup_pending/failed 记录在服务重启后再次清理
- **THEN** 系统只使用持久化的 exact engine mapping 幂等重试
- **AND** 严格复查确认 already absent 时可完成，不创建或删除其他文档

### Requirement: 当前发布版本 SHALL 支持同步检查和索引重建

系统 SHALL 允许管理员检查受管远端文档状态，并允许仅对当前 published 版本从哈希校验通过的本机原件
重建索引。检查和重建 SHALL NOT 创建产品新版本或修改来源事实。

#### Scenario: 当前文档缺失后重建

- **WHEN** 同步检查确认当前 published 远端文档缺失，管理员确认重建
- **THEN** 系统复核本机原件哈希，复用唯一受管文档或重新上传并挂到当前 Workspace
- **AND** 成功后记录为 indexed 并保存新的精确映射

#### Scenario: 远端候选有歧义

- **WHEN** 同一 managed title/文件前缀存在多个候选或元数据与映射不一致
- **THEN** 检查记录 ambiguous，重建/删除失败关闭
- **AND** 系统不猜测、不批量删除，也不覆盖产品映射

#### Scenario: 重建恢复唯一的未提交远端候选

- **WHEN** 已保存 exact mapping 缺失，但同 managed title/文件前缀只有一个候选
- **THEN** 重建可复用并按需挂载该候选，再以 CAS 保存新的精确映射
- **AND** 撤回清理仍不得把该候选当作 exact identity 删除

### Requirement: 知识资料 mutation SHALL 使用服务端权限与 CAS

所有发布、草稿删除、撤回、清理重试、同步检查和重建 SHALL 要求活动管理员、CSRF 和 exact record revision。
浏览器 SHALL 隔离账号与请求生命周期。

#### Scenario: 活动生命周期期间修改知识目标

- **WHEN** 仍有 published/superseded、publish_pending 或 cleanup_pending/failed 记录绑定现有目标
- **THEN** 系统拒绝切换知识引擎或 Workspace，并返回可识别冲突
- **AND** 原发布恢复、检索或外部清理能力不因配置变化丢失

#### Scenario: 操作期间切换账号

- **WHEN** 管理员发起长操作后退出、会话失效或切换账号
- **THEN** 页面中止并分离旧操作
- **AND** 迟到响应和旧 finally 不得修改新账号的目录、提示或 busy 状态

#### Scenario: 两个页面同时操作同一版本

- **WHEN** 第一个页面提交成功后第二个页面用旧 revision 提交
- **THEN** 第二个请求返回冲突并要求刷新
- **AND** 不重复外部 mutation，也不覆盖新状态

### Requirement: v1 目录升级 SHALL 保留现有资料和检索边界

系统 SHALL 原子升级现有 v1 catalog，保留每个版本的不可变来源元数据、哈希、原件和 engine mapping。

#### Scenario: 启动含一个已发布版本的现有环境

- **WHEN** 新版本服务打开合法 v1 catalog
- **THEN** 目录升级为 v2，每条记录获得初始 revision 和同步状态
- **AND** 原 published 版本仍是唯一 current，既有检索映射继续有效
- **AND** governanceEnabled 为 true
