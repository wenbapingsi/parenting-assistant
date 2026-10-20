## 0. 范围与合同

- [x] 0.1 冻结 E1.4 首批为 identity-only 首档、三个资料模块列表优先与客户端即时待办快照
- [x] 0.2 明确排除报告修正版链、知识删除/重建索引、持久队列和新的工作台聚合 API

## 1. Identity-only 基础资料（`local-child-profile-alpha`）

- [x] 1.1 增加 canonical v3 identity-only protected envelope 与严格联合类型，并保留 v1/v2 只读兼容
- [x] 1.2 让 `identity-draft` 在空活动状态下接受当前历史高水位（含 0）创建草稿，并覆盖确认、冲突、
      退休后重建、未知字段、加密 reveal 和零 provider 调用测试
- [x] 1.3 更新 Web 首次建档：基础资料直接保存 identity-only 草稿、妻子可独立确认，不再暂存身份或强制
      创建第一条成长日志
- [x] 1.4 使 response schema、历史/兼容时间线、月龄投影和原生成长日志入口正确处理无 legacy observation
      的 revision，且不制造空观察或隐式迁移

## 2. 列表优先资料维护（`local-alpha-management-console`）

- [x] 2.1 为 ASQ-3 增加独立 list/create 视图状态、显式新增/导入与取消动作，直达/刷新默认权威列表
- [x] 2.2 为健康体检增加独立 list/create 视图状态、显式新增/导入与取消动作，失败保留输入且不覆盖列表
- [x] 2.3 为知识资料增加独立 list/create 视图状态、显式新增/导入与取消动作，并继续隔离系统设置中的
      知识引擎配置
- [x] 2.4 统一三个模块的 loading/empty/error/ready 呈现、ARIA/键盘行为、路由恢复、账号切换清理和
      stale-response 防护，不改变既有 OCR/确认/发布合同

## 3. 即时待办工作台（`local-alpha-management-console`）

- [x] 3.1 从现有 profile state、ASQ list、health list 和授权 knowledge list 响应派生有界分类计数，
      不新增持久状态或聚合 endpoint
- [x] 3.2 在工作台分别呈现 idle/loading/ready/error 与真实零待办，并为每类待办提供规范工作区入口
- [x] 3.3 在登录、退出、会话失效、账号切换和相关成功 mutation 后清理/失效/重算快照，覆盖部分失败与
      旧账号晚响应测试

## 4. 文档、验证与发布门

- [x] 4.1 更新产品架构、管理后台需求、运行手册、数据保留说明和实现追踪，明确 v3 回滚边界与非持久待办
- [x] 4.2 增加/更新 repository、API、Web 资产与浏览器状态回归，运行 format、typecheck、lint、focused/
      full tests 和 strict OpenSpec validation
- [x] 4.3 使用 Node 24 重启本地 Alpha，验证 `#/overview`、`#/child/basic`、`#/child/asq`、
      `#/child/health` 与 `#/knowledge` 可加载且旧资料仍可读
- [ ] 4.4 在 attended 浏览器中用夫妻两账号完成首次 identity-only 保存/确认、三个模块 list/create/cancel、
      工作台零/非零/失败状态、刷新/后退与账号切换验收

## 5. 明确后续

- [x] 5.1 另行设计 ASQ-3/体检不可变修正版链、差异复核和会话来源更新语义
- [x] 5.2 另行设计知识资料删除、AnythingLLM 外部删除/重建索引与失败对账
- [ ] 5.3 另行评审统一持久导入审核队列、后台文档作业和通用 DocumentTypeAdapter
