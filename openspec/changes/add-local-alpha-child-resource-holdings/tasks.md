## 1. Versioned repository payload

- [x] 1.1 增加通用版本化 PAF2 envelope reader/writer，严格兼容资源 v1 并让新写入使用 v2
- [x] 1.2 为玩具/图书规范化持有状态和购买字段，旧 PATCH 合并保留 v2 扩展字段
- [x] 1.3 增加跨生命周期/持有状态搜索、独立筛选和家庭内全库 preflight
- [x] 1.4 让并发 create 与同 attempt 重试收敛到相同确定性记录，不复制 nested history

## 2. API and Web

- [x] 2.1 扩展玩具/图书请求与完整响应 schema，保持旧客户端请求兼容
- [x] 2.2 增加 preflight 路由，并在 create 时重新核对候选和明确 `createAnyway`
- [x] 2.3 增加双状态展示、跨状态搜索、持有筛选和购买字段编辑
- [x] 2.4 增加查看旧记录/返回草稿/“仍然新增”流程，同一 attempt 复用 idempotency key

## 3. Verification

- [x] 3.1 覆盖 v1 读取、v2 写入、旧 PATCH 保留扩展字段和无 SQL migration
- [x] 3.2 覆盖 ISBN 等价、玩具强/弱/泛称匹配及首屏外跨状态候选
- [x] 3.3 覆盖转赠旧书后再建同 ISBN 新书、held 筛选和两份历史隔离（第 1 代隔离 managed PostgreSQL 场景已通过，返工候选另行验收）
- [x] 3.4 覆盖同 attempt 重放/未知结果重试不重复、新 attempt 可以再建一份
- [x] 3.5 运行受影响测试、`npm run check` 和 OpenSpec strict；第 1 代隔离运行已完成，返工候选以对应 handoff 回执记录结果
- [x] 3.6 回归候选集合或版本变化时拒绝旧确认，Web 保留原 attempt 和草稿并要求重新核对

## 4. Documentation

- [x] 4.1 同步产品需求、架构路线、数据保留、实现追踪和本地 Alpha runbook
- [x] 4.2 记录无 SQL migration、隐私边界、非范围和独立 QA 复现矩阵
