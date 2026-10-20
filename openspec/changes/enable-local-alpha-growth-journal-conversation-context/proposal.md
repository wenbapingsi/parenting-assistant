## Why

E1.1B1 已把兴趣、偏好和作息从宝宝稳定身份中拆成独立、可按日期维护的加密成长日志，但对话仍只读取
旧版已确认 profile 的最新观察。这会让刚维护的原生日志在“最近喜欢什么”“上次成长日志记录了什么”
等问题中不可见，也可能让旧兴趣或作息被误当作当前事实。E1.3 需要建立一条显式意图、有界读取、逐轮
可核对且可重放的原生日志问答链路。

## What Changes

- 增加只覆盖成长日志查询的本地意图门禁，区分兴趣、作息和综合历史；写入、健康判断、ASQ、体检、
  玩具/图书和推荐问题保持零日志读取。
- 仅读取当前家庭的活动原生日志：“上次”最多一条，“最近/变化”最多五条，并按观察日期稳定排序。
- 把日志日期、兴趣和作息作为独立最小生成上下文；命中原生日志时不再并列发送旧 profile 中的兴趣与
  作息，避免新旧阶段事实冲突。
- 保存本轮状态、是否到达生成适配器以及精确 journal ID/version/date 和有界显示摘要到加密 turn
  provenance；旧 turn 不反向补造来源。
- 无匹配和 repository 不可用由本机确定性回答，分别保存 `no_match` 与 `unavailable`，且不调用模型或
  知识库。
- WebUI 在回答旁显示中文成长日志来源徽标、日期、回答时版本和可打开的当前记录；当前记录更新、归档
  或删除时明确说明，不按日期或相似内容替换来源。
- 带成长日志来源的既有 turn 不进入普通 provider 历史。无主题追问只能精确重读原 ID/version；版本漂移
  或生命周期变化时 fail closed。

## Capabilities

### New Capabilities

- `local-alpha-growth-journal-conversation-context`：成长日志意图、active-only 有界读取、最小生成投影、
  精确逐轮来源和中文来源展示。

### Modified Capabilities

- `local-alpha-conversation-workspace`：加密 turn envelope 增加向后兼容的成长日志 provenance。
- `local-real-text-alpha`：回答旁增加成长日志检索和使用状态。
- `local-child-profile-alpha`：明确命中原生日志时旧 profile 阶段观察不再作为并列生成事实。

## Non-goals

- 根据兴趣或作息诊断发育、判定达标、生成 ASQ 分数或自动形成长期趋势结论
- 从聊天自动新增、修改、归档、恢复或删除日志
- 把原生日志写入 AnythingLLM、RAGFlow、OCR、catalog 或其他知识/联网服务
- 在本阶段迁移、解密重写或删除旧 profile observation
- 自动把旧对话来源更新成日志的当前版本

## Dependencies

- E1.1B1 独立加密成长日志 repository、活动/归档生命周期和家庭权限
- 现有成员私有 conversation workspace、PAF2 turn envelope、幂等重放和来源面板
- 现有 Agent safety、健康、ASQ、体检和成长资源的独立上下文字段

## Rollout Assumptions

- 当前仍是 attended、单家庭、单宝宝、loopback Alpha，`productionReady=false`。
- 本阶段优先保证资料来源真实、可核对；回答质量仍需用真实模型和真实家庭记录做人工验收。
- 原生日志是家长按日期记录的观察，不是临床量表或宝宝当前状态的持续证明。

## Breaking-change Impact

新 turn 可保存一个加密、可空的成长日志来源对象；旧 envelope 解码为 null，不读取当前日志补写历史。
会话 API 增加严格的删减来源投影，WebUI 同步校验。该变更不新增 SQL migration，也不改变成长日志 CRUD
或家庭清除范围。只有明确日志查询命中时，当前已选 generation provider 才可能收到最小日志投影。
