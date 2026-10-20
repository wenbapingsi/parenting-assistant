## Context

宝宝稳定身份与随阶段变化的兴趣、偏好和作息已经分开维护。原生日志拥有独立 ID、乐观版本、观察日期和
生命周期；旧 profile observation 只读兼容。E1.3 只把原生日志接入明确查询，不把两套阶段记录混成一个
无来源的“当前档案”。

## Goals and non-goals

目标是让“最近喜欢什么”“最近作息怎样”“上次成长日志是什么”“这段时间有什么变化”等只读问题获得
有界家庭事实，并让即时回答、精确重放和历史恢复显示同一来源。兴趣和作息不能被升级为医学判断、年龄
标准或自动趋势评分。写入型对话、全历史分析和旧 profile 迁移不在本阶段。

## Intent and read boundary

本地分类器只输出 `interests | routine | all` 范围以及 `latest | recent` 窗口：

- 明确“上次/最近一条成长日志”读取最多一条；
- “最近/近期/变化”读取最多五条；
- 兴趣问题只选择有兴趣内容的活动日志，作息问题只选择有作息内容的活动日志，综合日志问题可选择二者；
- 新增、记录、修改、删除、归档、上传和导入等写操作不读取；
- 发育是否正常、诊断、ASQ、体检、报告、玩具/图书进度和推荐问题继续走各自链路或零读取。

读取始终使用服务端当前 principal，固定 active-only、观察日期倒序和稳定 tie-break。浏览器不能提交家庭、
成员或日志坐标。无匹配保存 `no_match`；读取故障保存 `unavailable`，两者都以本机固定文案回答且 knowledge
和 generation 调用为零。

## Provider projection and factual boundary

只有 `retrieved` 进入 Agent。provider 看到独立 `growthJournalContext`，每项只含观察日期、兴趣列表和可选
作息备注，不含 journal ID、版本、出生日期、归档状态或未采用日志。命中该上下文时，`confirmedChildFacts`
只保留昵称和当前月龄，不再发送旧 profile 的观察日期、兴趣和作息。

系统提示必须声明：每项都是某日的家长观察，不是持续有效的当前事实、诊断或达标证据；只有至少两个不同
观察日期时才可用“从记录看有变化”这类有限表述，并必须带日期。公开知识与家庭日志结构隔离，公开资料
不能改写或制造家庭观察。

## Turn provenance

加密 request envelope 演进为 v7，并增加可空 `growthJournalContext`：

- `status`: `retrieved | no_match | unavailable`；
- `usedForGeneration`: 该上下文是否到达 generation adapter 调用边界；
- `sources`: 最多五项，每项为 journal ID、回答时版本、观察日期、兴趣条数和是否存在作息记录。

显示摘要是固定小字段，不复制兴趣或最长可达 2000 字的作息正文，避免超过 turn envelope 上限。全部坐标
和摘要随 request ciphertext 加密。旧 v1-v6 turn 解码为 null；精确幂等重放、刷新和重启只返回已保存来源，
不重读日志或调用模型。

`usedForGeneration=true` 只证明上下文进入本地生成适配器，不证明远端成功接收或逐项采用。provider 后续
失败仍保留真实来源，但回退文案不得冒充已经基于日志形成回答。

## Follow-up, lifecycle and deletion

含成长日志来源的 turn 不进入普通 recent provider history，防止日志在后续不相关问题中绕过本轮门禁。
无主题“详细一点/为什么”只能按原 journal ID/version 精确重读活动记录；任一记录版本改变、归档、删除或
无权时，返回本地“原来源已变化，不能继续沿用”的提示，不用当前版本或相似日期记录替换。

日志归档和永久删除阻止其进入新请求，但不会改写已经保存的成员私有会话来源。删除当前日志不等于删除
WAL、备份、导出或旧会话；删除对应会话或家庭 purge 才移除该会话副本。

## API and WebUI

每个 workspace turn 响应包含必有、可空、严格校验的 `growthJournalContext`。公共投影保留 status、
`provider_context | not_disclosed` 和有界来源摘要，不返回 `usedForGeneration` 字段或在可见文字中公开 UUID。

WebUI 显示：

- retrieved：`成长日志 · N 条`；
- no-match：`成长日志 · 暂无匹配记录`；
- unavailable：`成长日志 · 暂时无法读取`。

展开面板逐项显示自然日期、回答时兴趣条数/是否有作息和“回答时采用第 N 版”。“查看当前记录”只按精确
ID 打开；若当前版本不同、已归档或已删除，明确说明差异，绝不按日期或内容找替代。动态内容使用
`textContent`，退出、会话过期、账号切换、重试和迟到响应沿用现有清理/epoch 栅栏。

## Security, privacy and observability

- 原生日志不进入 AnythingLLM/RAGFlow、OCR、catalog 或联网搜索；
- repository、Agent、turn envelope 和 API 都复验条数、日期、字符串、版本及总字节边界；
- 日志只允许 intent、status、数量、耗时区间和固定错误码，不记录正文、ID、日期或模型输入；
- 急症、诊断、处方和健康边界仍由既有本地 safety 优先处理；
- stop-use/purge 延续覆盖日志行、turn 和 provenance，不新增外部删除协调者。

## Alternatives

### 继续只发送最新 profile observation

拒绝。它会忽略新维护的原生日志，并让兴趣和作息的来源、日期与生命周期不可核对。

### 把全部日志加入每轮宝宝资料

拒绝。它会让无关请求读取私有阶段记录、扩大 token 和隐私范围，也会把历史观察误当当前事实。

### 只存日志坐标、不存显示摘要

不采用。日志更新或删除后旧回答仍需解释回答时引用的日期、版本和大致资料形态；固定的兴趣条数与作息
存在标记足够展示，且不会复制正文。
