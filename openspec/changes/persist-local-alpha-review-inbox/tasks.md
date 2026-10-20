## 0. 范围与合同

- [x] 0.1 冻结 E1.7A / UI-B2 为四来源、最小引用、单项已读的持久审核收件箱
- [x] 0.2 明确来源域权威、零 provider/OCR/AnythingLLM 查看路径、无批量确认与部分失败不可显示 0

## 1. 持久数据与对账

- [x] 1.1 通过 `0018_local_pilot_review_work_items` 增加家庭范围的最小 review item 与逐成员已读持久模型，限制 subject/action/role/status 枚举，
      不复制正文、原件、OCR、文件名或知识引擎坐标
- [x] 1.2 从 profile、ASQ-3、health exam 和 knowledge catalog v2 幂等创建/刷新/关闭 exact-version 任务，
      保持来源读取失败时不误关任务；每次 GET 在来源读取前领取数据库家庭 generation lease，对账仅接受当前 generation
- [x] 1.3 覆盖家庭隔离、open/closed、来源版本变化、逐成员已读、stop-use/purge、migration 回退和并发旧 generation 不覆盖新投影合同

## 2. API 与权限

- [x] 2.1 实现 `GET /pilot/v1/review-inbox?limit=50`，只返回当前成员可见 open 项和来源完整性，
      真实空集合必须以所有适用来源成功且 generation 当前为前提；被取代请求必须把全部来源标记不完整
- [x] 2.2 实现 `POST /pilot/v1/review-inbox/:itemId/read` 空 JSON + CSRF 单项已读，保持 open 与来源业务
      状态不变，并对 closed/越权/跨家庭目标失败关闭
- [x] 2.3 保持七类动作与两类 required role 封闭映射；`canAct` 只供展示，目标来源继续独立授权
- [x] 2.4 证明 GET/read/对账不会调用 generation、OCR、Docling、联网目录、AnythingLLM 或 RAGFlow

## 3. UI-B2 工作台

- [x] 3.1 以服务端审核收件箱替换 E1.4 客户端即时摘要，支持未登录、loading、ready-empty、
      ready-list、error 和 partial-source 状态
- [x] 3.2 登录进入/切回 overview 自动 GET，并提供显式刷新、游标“加载更多”、单项已读和按 canAct
      区分的“去处理/查看”；后续页失败保留已加载事项
- [x] 3.3 将四类 subject/action 映射到现有基础资料、ASQ-3、体检和知识工作区，不向 hash 写入私有 ID
- [x] 3.4 覆盖离开 overview、退出、会话失效和账号切换 abort/generation fence，拒绝旧账号迟到响应
- [x] 3.5 不提供批量已读、批量确认或工作台内联业务 mutation

## 4. 文档、验证与发布门

- [x] 4.1 更新 README、产品架构、管理后台需求、实现追踪、数据保留策略与本地真实数据手册
- [x] 4.2 运行 format、typecheck、lint、focused/full tests、repository checks 与 strict OpenSpec validation
- [x] 4.3 使用 Node 24 重启本地 Alpha，确认 overview 与四个目标模块可加载且既有资料仍可读
- [ ] 4.4 用夫妻两账号完成四来源 open/已读/解决、显式刷新、服务重启、部分来源失败、真实零和
      账号切换人工验收；完成前本项保持未勾选

## 5. 明确后续

- [ ] 5.1 另行设计更多来源、任务分派、提醒/通知、跨设备实时同步和可审计处理时限
- [ ] 5.2 另行设计通用文档收件箱、批量导入、后台 OCR/解析作业与 schema 扩展
- [ ] 5.3 若未来需要批量能力，先按风险和来源域分别设计；当前任务不得放宽为批量确认
