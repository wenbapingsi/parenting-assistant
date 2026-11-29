# ADR-0003 以本地 Alpha 作为唯一产品后端

2026-11-26 已采纳。

## 背景与决策

宝宝档案、成长记录、报告、玩具、图书、知识库和家庭会话都已在本地 Alpha 使用。原有微信服务只验证过合成数据。继续维护两套入口和数据库会让新功能需要重复接入，也容易误用迁移或启动命令。

保留 `apps/pilot-api`、`packages/local-alpha-core` 和 PostgreSQL 的 pilot 数据库，作为以后部署到云服务器的同一套后端。现有网页管理和本机测试继续使用它。将来的网页后台和家庭自用的 TestFlight iOS 客户端都通过服务端 API 访问资料。

## 这次移除什么

- 微信回调 API、异步 worker、模拟渠道、演示应用、BullMQ 队列和专用的本地运维命令。
- 上述服务独占的数据库代码、合成测试、Compose 环境和云端冒烟工作流。
- 原主线 0001–0012 SQL 移入 `legacy/db-migrations-mainline/`。FastAPI 原型移入 `legacy/python-prototype/`。两者仅供查阅。

保留只读命令 `pilot:preflight`、本地 Alpha 和隔离合成测试所需的基础设施、Docling 与 AnythingLLM。已有 pilot 迁移、家庭数据、字段加密、家庭行级隔离及每次外发前的同意规则沿用现有实现。

## 如何找回旧实现

标签 `pre-unification` 指向重构前的 `a88a388`。运行 `git ls-tree pre-unification:apps` 可查看旧应用目录。需要浏览整套源码时，运行 `git worktree add --detach ../parenting-assistant-before-unification pre-unification` 可创建独立目录。回退本次代码改动可撤销对应 PR，无需处理家庭数据库。

## 后续顺序

先拆分 API 路由，再梳理配置、日志、健康检查、API 版本和数据库角色。云端认证、文件存储和数据迁移各自经过设计确认后实施。客户端开发排在底层架构之后。

API 拆分期间，`apps/pilot-api/src/app.ts` 仍负责组装 Fastify，保留原有插件、钩子和路由的注册顺序。各路由共用的请求校验、会话与 CSRF、来源检查、错误映射和响应格式位于 [http/](../../apps/pilot-api/src/http/)。后续移动路由时，用拆分前的[路由快照](../../apps/pilot-api/src/fixtures/pilot-kernel-routes.json)核对各运行模式下的请求方法、路径和注册顺序。

供应商管理组件启用时，[后台路由入口](../../apps/pilot-api/src/routes/admin/index.ts)在同一 Fastify 实例上依次注册运行状态、质量诊断、模型设置、成长资源查询和知识资料接口。成长资源查询与照片预填沿用现有面向成员的路径。每个接口继续独立检查成员或管理员身份。

本地真实文字 Alpha 的待办收件箱、宝宝档案与成长日志、ASQ-3、健康体检、文档导入、玩具和图书由各自的[资料路由模块](../../apps/pilot-api/src/routes/)管理。入口按原顺序向同一 Fastify 实例注册这些接口并传入依赖。配置 OCR 时才注册 ASQ-3 识别、体检解析和文档导入的状态或预览接口，报告本身的增删改查独立于 OCR。

认证、私有会话和家庭删除请求分别由对应的路由模块注册。各模式都提供凭证登录、单轮问答的提交与查询，以及家庭删除请求。真实文字 Alpha 另提供登录选项、会话续期与退出，启用快速登录后才注册本地身份登录接口。私有会话工作区依赖供应商管理组件，用当前成员的身份访问会话、追加问答及提交反馈。

服务先提供结构化请求日志和两个健康检查。日志仅记录服务端请求编号、方法、路由模板、状态码、耗时和可选错误码。`/healthz` 报告进程存活，`/readyz` 通过现有运行时连接池检查 PostgreSQL 连通性。阶段 2 的 Web 认证支持显式配置家庭域名与通行密钥所属域名，浏览器通过同机 HTTPS 反向代理访问回环服务。

B1/B3 将监听地址、浏览器来源、运行数据库坐标、日志级别和信任的代理纳入同一部署配置。启动器与服务使用同一份解析结果，原有安装继续沿用回环默认值。只有显式信任的代理可为按 IP 限流的接口提供客户端地址，网页 Host、Origin 和通行密钥的域名继续独立核对。[部署规格](../../openspec/changes/configure-pilot-server-deployment/specs/server-deployment/spec.md)

客户端可通过 `/v1/*` 调用现有 API。Fastify 在路由匹配前将该前缀转换成 `/pilot/v1/*`，两个入口共用同一个处理函数、会话、限流和幂等检查。现有管理网页继续使用原路径。应用错误响应携带服务端生成的 `requestId`，客户端可用它关联请求日志，并从公共契约包读取支持的错误码。[客户端接口契约](../../openspec/changes/add-pilot-versioned-api/specs/pilot-versioned-api/spec.md)

托管 PostgreSQL 17 由平台预置专用数据库、空模式和四个直接登录账号。离线工具先验证交接条件，再以迁移账号执行结构迁移，运行时 API 只使用运行账号。交付证据包括预置后的成功迁移、租户自行建角触发拒绝的反例及中断恢复。目标云服务的实际操作权限需要在选型时单独验证。[已批准的托管初始化设计](https://github.com/wenbapingsi/parenting-assistant/pull/25) · [验收场景](../../openspec/changes/verify-managed-postgres-migrations/specs/managed-postgres-migrations/spec.md)

家庭成员的关系、家庭角色和系统管理职责分别记录。API 在每次宝宝档案操作时读取数据库中的有效角色，服务端与页面分别判断档案身份编辑、观察记录、确认、停用和丢弃草稿。体检与 ASQ-3 共用报告动作表。读取结构化结果时按家庭隔离，读取或沿用已保存原件时另行验证监护人资格。两类报告分别校验逻辑类型、状态与版本。成长日志、玩具、图书及事件的列表和详情提供按操作计算的权限。仓储在事务内核对家庭角色，数据库策略和触发器约束删除与生命周期变更。成员管理独立于登录与家庭资料业务，授权变更经受控的数据库函数执行。家庭版本同时保护成员操作和主监护人交接，普通管理账号无直接写授权字段的权限。[角色设计](0004-member-roles-and-permissions.md)

自迁移 0023 起，数据库用独立账号标识绑定原家庭与成员。业务和私聊继续使用原成员标识，运行服务沿用现有登录。新账号由成员生命周期维护，供后续多端认证使用。[账号架构](0005-accounts-devices-and-authentication.md)

首次领取从离线签发入口开始。迁移 0024 为每个待领取账号保存最新的码摘要、期限和代次，服务端按原成员归属判断资格。部署操作者独立直连数据库完成交付，浏览器登记凭据与会话签发在后续批次接入。[账号认证](0005-accounts-devices-and-authentication.md)

Web 管理后台的 localhost 入口通过 WebAuthn 在既有成员账号上登记通行密钥，成员数据继续由同一套家庭权限和私聊范围约束。[账号与设备设计](0005-accounts-devices-and-authentication.md)

后台私聊人工查阅复用已登记的管理员职责。专用数据库入口核验成员与家庭并记录访问，后台在内存中解密本页候选并匹配关键词。普通对话仓储仍按本人行级权限读取；查阅结果只返回操作页面。[ADR-0004](0004-member-roles-and-permissions.md#管理员人工查阅与模型检索)

阶段 3.5 的 B7 将文档解析、知识引擎和运维探针的本机地址纳入部署配置。Web、报告后台写入服务与运维命令读取同一组地址，各适配器继续负责自己的固定 API 路径。知识库凭据及受管资料按引擎、服务地址与工作区识别。管理页面从已认证的后端读取实际地址。[B7 规格](../../openspec/changes/configure-sidecar-endpoints/specs/server-deployment/spec.md)

阶段 3.5 的 B5 设计允许同一公开来源的多个 Web 进程使用 PostgreSQL 共享现有限流窗口。应用复用 PAF2 的带密钥指纹接口，以独立用途计算来源与限流键的摘要，数据库只需保存摘要、计数及到期时间。本地单进程保留现有默认设置。验收范围见 [B5 规格](../../openspec/changes/share-web-rate-limit/specs/server-deployment/spec.md)。
