## Why

本地 Alpha 已能分别维护宝宝基础资料、成长日志、ASQ-3、体检和知识资料，但三个基础交互断点仍会
妨碍真实数据测试：首次建档必须先虚构一条兴趣/作息观察；ASQ-3、体检和知识资料打开后先出现大型
新增表单而不是已经保存的资料；工作台只有静态入口，无法区分“确实没有待处理资料”和“资料尚未加载
或加载失败”。

E1.4 首批只收口这些日常资料维护路径。它让固定身份先独立成档，让资料模块从权威列表开始，并用现有
状态/列表响应在浏览器内形成即时待办快照，不提前建设持久任务系统或扩大报告生命周期。

## What Changes

- 将新写入的宝宝基础资料升级为 identity-only 受保护 envelope，只包含 `nickname` 与 `birthDate`；
  首次保存直接形成可确认草稿，不再要求或制造第一条成长日志。
- 允许既有 `identity-draft` 合同从空档案的当前历史高水位（包括 `0`）创建 identity-only 草稿，并继续
  使用妻子确认、乐观版本、加密、历史与停用边界。
- 保持旧版四/五字段 profile envelope 只读兼容；旧兴趣与作息不被静默复制为原生成长日志，也不阻止
  新 identity-only 档案与后续独立日志使用。
- 将 ASQ-3、健康体检和知识资料工作区改为列表优先：直达/刷新先显示已保存资料、空状态、加载状态或
  错误状态，只有显式“新增/导入”后才显示表单。
- 将工作台升级为授权后的即时待办快照：复用现有宝宝资料、ASQ-3、体检和知识资料权威响应，在客户端
  有界聚合草稿数量和目标入口，并严格区分 `idle`、`loading`、`ready`、`error` 与真实零待办。
- 在登录、退出、账号切换和相关成功写入后失效/重算页面快照；不新增待办表、任务消费状态、后台队列、
  轮询或新的工作台聚合 API。

## Capabilities

### Modified Capabilities

- `local-child-profile-alpha`：支持 identity-only 首次草稿、确认、历史读取和模型最小投影，同时保留旧
  envelope 兼容。
- `local-alpha-management-console`：为工作台增加非持久即时待办快照，并让 ASQ-3、体检和知识资料采用
  列表优先、显式新增/导入的维护流程。

## Non-goals

- ASQ-3 或体检的已确认报告修正版链、差异复核或通用文档纠错模型
- 知识资料删除、AnythingLLM 外部文档删除、重建索引或目录迁移
- 持久待办/审核队列、任务负责人、已读/完成状态、通知、轮询、推送或跨设备实时同步
- 统一文档收件箱、批量导入、后台 OCR 作业、可恢复异步处理或 schema registry 扩展
- 旧 profile 观察自动迁移到原生成长日志，或修改既有成长日志、会话来源与回答逻辑
- 将静态前端一次性迁移到新框架，或把客户端显隐当作服务端权限边界

## Dependencies

- 现有本地 Alpha session、CSRF、家庭/成员 authority 和账号切换清理边界
- 现有加密 child-profile revision、妻子确认、历史高水位和 legacy v1/v2 envelope reader
- 现有独立成长日志及其“必须已有确认基础资料”的日期校验
- 现有 ASQ-3、体检和知识资料权威 list/state API 与既有集合上限
- 现有管理后台 hash 路由、generation fence、dirty/busy 状态和 same-origin CSP

## Rollout Assumptions

- 仍是 loopback-only、单家庭、单宝宝、两位固定成人的受监督本地 Alpha。
- identity-only envelope 写入现有受保护 ciphertext 列，不需要 SQL migration；运行时先部署兼容 reader，
  再启用新 Web 流程。
- 工作台快照只代表各权威响应完成时的页面内状态，不是事务一致的跨聚合读模型，也不承诺后台实时更新。
- 知识资料待办只对已经有权读取知识目录的当前成员可见；其他成员不得通过工作台推断目录数量。

## Breaking-change Impact

数据库 schema 与既有 URL 不变。新的 child-profile 写入可能产生只含身份字段的 v3 protected envelope，
因此旧 runtime 若不认识该 envelope 将无法读取新 revision；回滚前必须确认 runtime 仍包含 v3 reader，不能
把回滚当作数据库降级。当前 Web 不再通过完整 profile bootstrap 创建首档，但服务端可在空活动状态下保留
该旧合同作为兼容入口。ASQ-3、体检和知识资料的默认视图从新增表单变为已保存列表；写入、确认、OCR、
发布、权限和 retention 语义不变。
