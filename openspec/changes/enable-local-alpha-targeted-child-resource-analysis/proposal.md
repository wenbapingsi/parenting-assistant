## Why

D2.1 已能根据文字意图有界检索玩具和图书，但用户仍需在问题里准确重复名称，“这个玩具”“这本书”
没有可靠的当前对象。D1 已保存的能力关联、挑战、阅读/理解目标也尚未进入分析，因此回答只能复述近期
事件，无法把实际表现与家长定义的目标进行有证据的对照。D2.2 需要把资源详情页、逐轮对话选择和可核对
的阶段变化连成闭环，同时继续禁止模型自动判定“掌握”或修改家庭资料。

## What Changes

- 玩具和图书详情增加“让助手分析”，为下一轮请求提交一个服务器校验的精确资源坐标；选择只作用于逐
  turn 请求，不绑定整段 conversation，也不依赖模糊名称匹配。
- 精确目标只读取当前 principal 下仍为 active 的同版本资源，并有界纳入玩具能力关联/挑战或图书阅读/
  理解目标，以及最多五条日期事件；D2.1 的纯文字检索保持原有最小投影。
- 本地代码基于实际采用的事件计算首次/最近观察、阶段变化、已记录信号和仍缺观察证据的目标，再把这份
  确定性摘要交给模型生成解释与下一步观察建议。
- 加密 turn provenance 增加可空的精确 target 坐标，并把它纳入幂等冲突判定；响应来源继续使用保存时
  的名称、版本和事件日期快照。
- WebUI 显示当前分析对象，可取消；来源项可打开当前资源详情，并高亮仍可读取的本轮事件。当前档案已
  更新时明确区分当前版本与回答引用版本，已删除时只报告来源不可读取。
- 登出、身份切换、目标归档/删除和迟到响应清除或拒绝复用选择；任何建议仍不得自动写回挑战、目标或
  成长事件。

## Capabilities

### New Capabilities

- `local-alpha-targeted-child-resource-analysis`：逐 turn 精确对象选择、目标/挑战证据对照、确定性阶段摘要
  与来源详情定位。

### Modified Capabilities

- `local-alpha-child-resource-conversation-context`：在 D2.1 文字检索之外增加精确目标读取，并严格区分两种
  投影宽度。
- `local-alpha-conversation-workspace`：保存逐 turn target provenance，并把 target 纳入精确重放合同。
- `local-real-text-alpha`：增加详情页分析入口、composer 当前对象和来源详情定位。

## Non-goals

- 自动创建、修改或完成挑战、阅读目标、理解目标和成长事件
- 把联网 catalog 能力陈述当作宝宝已经表现出的能力
- 根据阶段变化诊断发育、生成 ASQ 分数、判断年龄达标或自动宣称“已掌握”
- 构建跨资源评分、排行榜、标准常模或完整历史统计仓库
- 为每个历史事件提供可分享 URL；D2.2 只定位到当前资源详情并高亮本轮采用事件
- 将家庭资源、选择坐标或事件发送到 AnythingLLM/RAGFlow

## Dependencies

- D1.1 玩具/图书独立领域、能力/挑战/目标和日期事件
- D2.1 active-only 有界检索、provider-safe 投影、加密来源和历史隔离
- 成员私有 conversation workspace、请求幂等和 provider/model 固定绑定

## Rollout Assumptions

- 当前仍是 attended、单家庭、单宝宝、loopback Alpha，`productionReady=false`。
- 自动化合同证明选择、边界和回放一致性，不替代真实家庭数据与真实 generation provider 的人工验收。
- 只有用户在详情页明确选择 exact target 才扩大到能力/挑战/目标；普通 D2.1 文字问题不扩大读取面。

## Breaking-change Impact

conversation POST body 增加可选严格 `childResourceTarget={kind,resourceId,version}`。新 turn 的加密资源
provenance 增加可空 target；旧 turn 解码为 null，不做资料库回查或补写。相同 idempotency key 若改变
target 必须冲突，而不是返回另一选择生成的旧回答。Web 来源跳转使用已认证的同源 API，不生成公开链接。
