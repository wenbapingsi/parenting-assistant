## Context

产品目标包含国家儿童健康发育标准、育儿理论、家庭已确认原则和可追溯引用。现有仓库已经有
PostgreSQL/pgvector 规划、Docling 文档规范化、citation contract 和家庭主理人审核角色，但没有知识
索引/召回实现。候选包括 RAGFlow、Dify、Haystack/pgvector、FastGPT 和 LlamaIndexTS。

RAGFlow 提供成熟的文档解析、切分、混合检索、rerank、引用和 HTTP API，许可证为 Apache-2.0。
Dify 的范围覆盖工作流和 Agent，重复现有编排；Haystack 是库而非完整知识系统，仍需自建较多服务；
FastGPT 的自定义许可证会给未来商业化带来额外约束；LlamaIndexTS 已归档，不宜成为新基础。

## Decision 1: RAGFlow 是可替换索引引擎，不是产品事实源

RAGFlow 负责文档解析、chunk、embedding、混合召回和检索调试。产品 PostgreSQL 在后续阶段负责：

- 来源身份、发布者、适用地区和权威等级；
- 原始内容摘要与不可变版本；
- pending/confirmed/reference/alternative/rejected/deprecated 状态；
- 家庭主理人审核、冲突裁决和体系发布；
- 最终 citation locator 与回答时的允许来源校验。

因此 provider 接口只返回“引用候选片段”，不能自行生成答案、写档案或声明某条知识已发布。未来同步
只能把产品侧已发布版本推入专用 dataset，并在模型使用前按本地版本重新校验。

## Decision 2: C1 只实现配置、连通性和只读检索预览

WebUI 允许丈夫/admin 保存 RAGFlow API Key 与 Dataset ID；妻子可查看配置状态和运行检索预览。
连接测试发送固定英文合成词，不读取聊天、宝宝档案或家庭资料。预览允许操作者输入问题，但返回片段
只显示在当前页面，不写数据库、不加入对话。

这是刻意的分阶段边界：先用真实知识资料调试 RAGFlow 的解析、chunk 和召回，再在 C2 建立本地来源/
版本/审核目录。没有本地发布记录和 citation 校验之前，不允许把外部 chunk 当成可信回答依据。

## Decision 3: 本地 Alpha 固定 loopback RAGFlow 坐标

首个 runtime 只接受 canonical `http://127.0.0.1:<port>` origin，默认
`http://127.0.0.1:9380`。页面不能设置 URL、header 或重定向。这样不需要在 C1 同时解决任意远程服务的
区域、保留、TLS 和 SSRF 审批；在其他主机运行时，操作者可使用受控端口转发映射到该 loopback 坐标。

RAGFlow 完整栈资源要求较高，官方 Docker 镜像只构建为 x86，ARM64 操作者需要自行构建兼容镜像，
因此仓库不把它加入默认 `alpha:web` 启动链路。未运行 RAGFlow 时应用仍可启动，知识面板明确显示
连接失败。

## Decision 4: 使用官方 retrieval API 的严格子集

adapter 固定调用 `POST /api/v1/retrieval`，只发送一个配置 Dataset ID，并固定：

- hybrid keyword/vector retrieval；
- 0.2 similarity threshold、0.3 vector weight；
- 最多 6 个页面预览片段（provider contract 上限 12）；
- 不启用 KG、TOC enhance、highlight 或 knowledge compilation；
- no-store、omit credentials、redirect error、15 秒本地请求超时。

响应必须是 JSON、最多 2 MiB；每个 chunk 必须带 32 位 dataset/document/chunk ID、文档名、非空有界
内容和 `[0,1]` similarity，并且 dataset ID 必须与配置完全一致。鉴权、限流、超时和无效响应映射为
固定错误，浏览器不接收上游原始消息。

## Failure Handling

- 未配置：测试和预览返回固定配置无效，现有对话/档案不受影响。
- Key 或 Dataset 错误：连接测试失败，不回显 Key 或 RAGFlow 原始消息。
- RAGFlow 未启动/超时：固定上游或超时错误，不降级到另一知识引擎。
- 返回额外 dataset、超量/超长片段或非 JSON：整体拒绝，不部分采用。
- 页面刷新、退出或切换成员：清除未持久化测试问题和预览片段。
- 检索成功：只表示 engine 能召回候选，不代表来源可信、内容已审核或可以进入模型回答。
