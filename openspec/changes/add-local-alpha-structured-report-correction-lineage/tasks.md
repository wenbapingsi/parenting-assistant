## 0. 范围与合同

- [x] 0.1 冻结 E1.5 为 ASQ-3/体检已确认报告的不可变修正链、typed diff 和 current-only 读取
- [x] 0.2 冻结 `0017` 四字段、现有行独立 root 回填、服务端 source 重加密和妻子差异复核合同
- [x] 0.3 明确排除旧 profile 迁移、知识删除/重建索引、持久队列、通用文档纠错和整链删除

## 1. `0017` 与持久化不变式

- [x] 1.1 增加 exact-successor `0017_local_pilot_structured_document_lineage` up/down，包含
      `lineage_root_id` / `corrects_id` / `revision_number` / `is_current` 和 current handoff 约束
- [x] 1.2 将现有每行回填为独立 root，仅现有 confirmed 为 current，不解密、不猜测关系
- [x] 1.3 增加同 household/document type/schema 前驱约束、lineage revision 唯一性、每 root 单 current
      约束、lineage 字段不可变保护与并发草稿门禁
- [x] 1.4 更新 runtime grants、FORCE RLS、migration attestation/ledger、bootstrap/upgrade、purge、offline
      archive/quarantine/restore 和 fail-closed downgrade 合同
- [x] 1.5 扩展 ASQ-3/体检 repository 严格投影，支持 lineage/current 解码、当前 parent 锁定和
      不暴露跨家庭坐标的冲突结果

## 2. 修正草稿与 typed diff

- [x] 2.1 为 ASQ-3 和体检各增加严格 correction-create API，只接受精确 current confirmed parent、
      已修改的完整业务字段、可选替换原件、CSRF 和 principal-bound 幂等键
- [x] 2.2 在服务端解密/验证 parent payload/source，以新 child ID 的 PAF2 上下文重新保护，
      失败时不保留 child 或明文
- [x] 2.3 让 correction draft 复用既有 exact-version PATCH，支持保留 child 原件或原子替换新原件，
      且任何变更都使客户端差异复核失效
- [x] 2.4 实现 schema-specific typed diff：ASQ-3 比较阶段/日期/五领域 score+result/notes，体检比较
      日期/月龄/测量/结论/复查日期，原件只返回变化摘要
- [x] 2.5 在 correction create/PATCH 阶段拒绝 payload 和 source 都无语义差异的空修正版，并在确认时
      防御性重算；不自动运行 OCR、Docling、generation 或知识检索

## 3. 原子确认、选择与删除

- [x] 3.1 要求妻子提交 exact child version 和 `reviewedCorrectionDiff: true`，从 child `corrects_id` 锁定
      current parent，重算 diff，并原子执行 parent 仅 `is_current=false` 与 child confirmed/current；parent
      status/version/payload/confirmedAt/updatedAt 保持不变
- [x] 3.2 覆盖 exact replay、两个并发 correction create/confirm、parent 先停用/删除、child 先 PATCH/放弃、
      stale review 和跨类型/跨家庭负向路径
- [x] 3.3 使 ASQ-3 趋势、体检测量比较和 latest-confirmed 读取只选择 `confirmed + is_current`，
      保留不同 root 的同阶段复测
- [x] 3.4 禁止单行永久删除已确认修正链节点，活动 correction draft 存在时也禁止删除 parent；
      不自动复活 predecessor，家庭 purge 仍要完整清除全链

## 4. WebUI 差异复核与历史

- [x] 4.1 只在可操作的 current confirmed ASQ-3/体检卡片上提供“创建修正版”，成功后打开
      child draft，不解锁 parent
- [x] 4.2 以中文字段标签显示服务端 typed before/after diff、原件变化和“当前版/第 N 版/
      待确认修正版”，不显示 raw ID 或 fingerprint
- [x] 4.3 任何编辑、换原件、重新加载、版本冲突、路由离开、退出、会话失效或账号切换都
      清除 reviewed-diff 状态并防止迟到响应覆盖新账号
- [x] 4.4 把 correction draft 纳入既有客户端即时待处理数，但不创建任务、负责人、后台轮询或
      聚合 endpoint
- [x] 4.5 以单一端到端时限覆盖 ASQ-3/体检保存的文件读取与请求；超时保留输入并恢复按钮，账号切换
      中止并隔离旧操作，保留原件的首次修正版保存不得因空 retry 状态卡死

## 5. 对话与来源

- [x] 5.1 使新 ASQ-3 绑定、体检最新上下文和相关无主题继续只解析 current confirmed 报告
- [x] 5.2 保留旧 turn 的 exact report ID/version/disclosure；parent 被修正后历史仍可读，但不自动绑定
      successor、不用当前 lineage 回填旧 provenance
- [x] 5.3 保持 provider 最小投影不变，lineage/diff/source/internal IDs 零披露，并覆盖修正确认
      与生成并发时的 fail-closed 选择

## 6. 验证、文档与运行门

- [x] 6.1 增加 migration/repository/API/core/Web 自动化覆盖，特别包含 source 重加密可还原、ciphertext
      上下文不可复制、typed diff、单 current、删除门禁、purge/offline 和旧 turn 不变
- [x] 6.2 更新 README、产品架构、管理后台需求、实现追踪、数据保留、provider matrix 和本地运行手册
- [x] 6.3 运行 format、typecheck、lint、focused/full tests、repository/infra gates 与 strict OpenSpec validation
- [x] 6.4 使用 Node 24 升级本地 Alpha 到 `0017`、重启并验证 ASQ-3/体检旧记录全部作为独立 root 可读
- [ ] 6.5 在 attended 浏览器中用专用非真实测试报告完成两类创建修正版、编辑/换原件、差异复核、
      妻子确认、旧来源可读、新读取 current-only、删除拒绝和双账号切换验收
