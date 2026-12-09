## Why

当前玩具库和图书库能保存家庭资源及其成长历史，但还不能区分“记录仍可编辑/已归档”与“实物仍在手/
已出售/已转赠”。同款玩具或同 ISBN 图书再次获得时，家庭需要把每一件实物作为独立记录管理；仅靠名称、
ISBN 或现有生命周期既会误阻断再次新增，也会让旧实物的阅读、玩耍和目标历史错误地附着到新实物。

购买渠道和实付金额也需要进入加密资源 payload。该增强必须兼容已落盘的 v1 密文和仍按旧合同发送完整
PATCH 的客户端，且不得借机增加 SQL migration、扩大 provider 披露或加载候选代码到共享 Alpha。

## What Changes

- 为玩具和图书增加与 `active | archived` 生命周期正交的 `holdingStatus=held|sold|gifted`；
- 增加购买渠道、规范十进制定点字符串金额和大写 ISO-4217 币种，金额与币种同空或同有；
- 继续读取 `child-toy/v1`、`child-book/v1` 密文，新建及后续写入使用 v2 payload；旧客户端更新 v2
  记录时合并并保留其未认识的持有/购买字段；
- 在家庭权限边界内支持跨生命周期和持有状态的全文搜索，并支持独立组合生命周期、持有状态筛选；
- 新增服务端 preflight 查重：等价 ISBN、条码、品牌加完整型号为强匹配，同名/同书名为弱提示，
  “玩具”等泛称不构成有效重复；
- preflight 与 create 绑定同一 attempt/idempotency key；同 attempt 重试返回同一结果，只有新 attempt
  才能再建一份；
- Web 重复提示允许打开旧记录并返回，期间保留当前草稿；用户明确选择“仍然新增”后创建新的独立实体；
- 新记录不复制或重挂旧记录的阅读、玩耍、目标、挑战、能力关联或事件历史。

## Capabilities

### Modified Capabilities

- `local-alpha-child-resource-library`：增加独立实物持有状态、购买信息、家庭内跨状态搜索、查重与幂等
  再次新增流程，以及 v1/v2 加密 payload 兼容。
- `local-real-text-alpha`：在既有玩具库/图书库 Web 工作区展示双状态、持有筛选、搜索和重复确认。

## Non-goals

- 数量聚合、存放位置、借还流程、新照片采集或电商订单同步
- SQL migration、iOS 交付或多家庭共享
- 改变既有事件/目标/挑战/能力关联数据模型或把历史迁移到新记录
- 真实 provider、真实儿童数据、共享 Alpha/数据库/卷写操作
- push、PR、merge、tag、release 或 deploy

## Rollout Assumptions

- 本变更在既有资源表的 PAF2 payload 内演进，不新增明文列或数据库 migration。
- 既有 v1 payload 读出时在内存中补 `held` 和空购买字段；只有后续显式 mutation 才写 v2。
- 搜索与查重先在同一 household transaction 内读取受容量上限约束的候选并解密，再执行规范化匹配；
  不把名称、ISBN、条码、品牌、型号或购买字段复制到明文索引。
- 本地实现、合成自动化和 OpenSpec strict 通过不等于真实数据或浏览器 attended 验收，也不授权发布。

## Breaking-change Impact

对旧客户端保持兼容：旧请求可以省略四个新增字段，服务端在创建时使用默认值，在更新既有 v2 记录时
保留原值。新响应始终返回完整字段。新客户端必须把金额作为规范字符串而不是浮点数；金额与币种不成对、
币种不是大写有效 ISO-4217、或只发送部分持有扩展字段时，服务端失败关闭。不存在 SQL schema 变更。
