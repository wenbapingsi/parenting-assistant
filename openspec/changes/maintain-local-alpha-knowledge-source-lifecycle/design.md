## Context

产品目录和 AnythingLLM 是两个独立持久系统，不能用一次跨系统“事务”假装原子删除。AnythingLLM 还
区分“从 Workspace 移除向量”和“从 My Documents 永久清除解析文档”；只做前者仍会保留原件与缓存。

## State and ownership

catalog v2 继续以产品为唯一来源权威，并新增：

- catalog `governanceEnabled`：首次受管发布在本地 CAS 与只读 Workspace 预检通过后、任何远端 mutation
  之前永久为 true；与当前 published 数量无关；
- 每个版本 `recordRevision`：所有危险 mutation 都以 exact revision 做 CAS；
- 业务状态 `draft | published | superseded | withdrawn`；
- 外部状态：首次发布中的 draft 为 `publish_pending`，活动版本为
  `indexed | remote_missing | ambiguous | unavailable`，撤回版本为
  `cleanup_pending | cleanup_failed | cleanup_complete`；
- 最近检查/尝试时间和精确既有 engine binding。公开响应不包含 document location/name、managed title、
  本机对象名或 Key。

v1 自动升级规则是确定性的：draft 保持 draft；published/superseded 映射标为 indexed；每条 revision 从
1 开始；只要存在历史 engine mapping 就启用治理模式。升级以同目录临时文件、fsync 和原子 rename 完成。

## Publication fence

服务端先以 exact revision 做本地只读预检，再只读验证当前 AnythingLLM Workspace 存在且凭据可用；任一
步骤失败都不改变 draft、不启用治理且不发起远端 mutation。预检通过后，catalog 在上传前原子记录固定
Workspace、managed filename/title 与 `publish_pending`，同时永久开启治理。远端结果未知时保留该 fence，
禁止删除草稿或切换目标；重试沿用相同身份。唯一候选已挂载时直接完成，不重复调用 update-embeddings；
唯一候选未挂载时才挂载。远端完成而本地提交失败时，重试复用候选并完成精确映射。

## Draft deletion

管理员提交 exact `versionId + expectedRevision` 和字面确认。只有从未进入发布 fence 的普通 draft 可删；
`publish_pending` 必须通过相同身份重试确认结果。服务端先从 catalog 原子移除普通 draft，再检查
剩余记录是否还引用相同内容对象；零引用才 unlink。若进程在 rename 后、unlink 前退出，重开 catalog 时
只扫描受限 objects 目录中的普通单链接内容寻址文件，并回收目录未引用的 orphan；不跟随符号链接。

draft 从未发送到 AnythingLLM，所以该路径禁止调用 provider。删除后同一 `sourceKey + versionLabel`
可以重新创建。

## Withdrawal and external cleanup

published/superseded 撤回采用固定顺序：

1. CAS 把本地记录持久化为 withdrawn/cleanup_pending；resolver 从此立即拒绝该版本；
2. 用已保存的 exact Workspace、location、name、managed title 检查远端对象；
3. 从原 Workspace 执行 `update-embeddings` deletes，并复查不再附着；
4. 调用 `DELETE /api/v1/system/remove-documents` 永久删除解析文档，并复查对象不存在；
5. CAS 标为 cleanup_complete，再在零引用时回收本机原件。

任一步超时、鉴权失败、无效响应、元数据不匹配或无法复查，都保留 withdrawn；页面显示外部清理待重试
或失败。重试只使用原 exact mapping；already absent 经严格 inventory 复查后可作为幂等成功。多个匹配、
同名但 title/location 不符、exact 缺失但仍有唯一前缀候选或未知文档永远不猜删。撤回 current 不自动把
superseded 版本改回 published。

## Check and rebuild

同步检查只针对有 engine mapping 的 published/superseded 版本，并持久化删减状态。当前 published 可执行
重建：先复核本机原件大小和 SHA-256，再使用既有 managed title/受管文件名前缀调用 upload-and-embed。
唯一现有文档被复用并按需挂载；不存在时重新上传；exact 旧映射缺失但只有一个同 managed title/文件前缀
候选时，重建可把它作为 commit-unknown 恢复并更新精确映射；多个候选或 exact 元数据不符时失败关闭。
成功后以 CAS 更新当前 Workspace 映射和 indexed 状态，不创建产品新版本、不修改来源元数据。
superseded 只允许检查或撤回，不能重建为 current。

存在 published/superseded、`publish_pending` 或尚未 `cleanup_complete` 的撤回记录时，知识引擎类型与
Workspace 目标被现有生命周期绑定；配置/重定向不得静默切走。目标迁移留给独立生命周期设计。

## API and browser concurrency

- 所有 mutation 要求活动 admin、CSRF 和 exact revision；发布、删除、撤回、外部清理重试与重建还要求
  明确确认，非破坏性的同步检查不弹确认框。陈旧 revision 返回 409 并要求刷新。
- 浏览器以独立 AbortController 和总时限管理检查、重建、删除/撤回；离开、退出、会话失效或账号切换先
  detach controller 再 abort，迟到响应和旧 finally 不得污染新账号状态。
- API/日志/toast 使用固定错误词汇，不回显 API Key、远端坐标、本机路径或上游正文。
- GET 对妻子保持只读；按钮可见性不是权限边界。

## Retrieval invariant

`governanceEnabled=false` 才允许 C2 legacy 检索。它一旦变为 true，provider 结果始终经过产品目录映射；
当前没有 published 版本时返回零候选。撤回、superseded、draft、unknown 和手工文档都不能进入新回答。
既有 turn 保存的来源不改写，也不静默映射到 successor。

## Failure semantics

- 本地撤回提交成功、外部调用失败：返回可识别的部分完成结果，资料已停止用于回答，允许重试清理。
- provider 宣称成功但复查不确定：保持 cleanup_failed/unavailable，不能标 complete。
- 本地 CAS 或只读 Workspace 预检失败：不写 publication fence、不发起外部 mutation。
- publication fence 持久化失败：不发起外部 mutation；远端结果未知则保留 `publish_pending` 并安全重试。
- 重建上游成功但本地映射提交失败：下一次重试按 managed title/文件前缀复用唯一远端文档。
- 原件哈希不符：拒绝重建和下载，不向 provider 发送损坏内容。

## Deferred work

持久批量审核队列、自动后台对账、跨设备通知、旧 profile 观察迁移、页码级 citation 和修正整链删除均
留给独立阶段。
