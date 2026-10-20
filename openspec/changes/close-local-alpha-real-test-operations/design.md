## Context

Alpha Web、AnythingLLM 和 Docling 已分别具有本地 lifecycle，但它们没有共同的操作入口，也没有一个
面向产品测试者的组合状态。C2.5 只收敛操作和可观察性，不改变三者的数据所有权或业务编排。

## Lifecycle design

- `up` 在 Node.js 24 下先确保 AnythingLLM 就绪，再启动并运行 Docling 合成 canary，最后启动受管理
  Alpha Web；三项固定端点全部可达后才报告测试栈就绪。
- `restart` 幂等确保两个依赖运行，然后只重启受管理 Alpha Web，避免无意义重建知识索引或 Docling。
- `stop` 按 Alpha Web → Docling → AnythingLLM 顺序逐项尝试。一个组件失败不能阻止其余停止，但命令
  最终必须返回非零并报告失败数量。已有命令不带 volume 删除参数，因此资料和配置保留。
- `status` 始终给出三项诊断且不因某项不可用返回失败；`doctor` 要求三项均 ready，否则返回非零。
- 如果 `up/restart` 中途失败，已经启动的组件保持运行并明确提示操作者检查首个错误或执行统一 stop；
  不猜测它们是否由本次命令创建，也不做可能停止既有工作负载的自动回滚。

## Loopback TLS lifecycle

Alpha 预检 SHALL 使用与实际 HTTPS host 相同的证书合同，避免文件可读但证书已过期时误报成功。显式
`alpha:tls:renew` 只在 3444 未监听且证书不足七天有效期时运行，用固定 OpenSSL 参数生成 365 天
127.0.0.1 server certificate。替换前在同文件系统私有临时目录保留旧 pair，生成和替换后都验证证书、
私钥、SAN、EKU、算法与期限；失败时恢复旧 pair。命令不读取管理员 DSN，不改变数据库、proof、PAF2
keyring、session/request key 或 provider vault。

## Readiness boundary

CLI 对 Alpha Web 只检查固定 `127.0.0.1:3444` TCP listener；对 AnythingLLM 和 Docling 分别检查固定
`/api/ping` 与 `/ready`。认证后的 Web API 由已响应请求本身证明 Alpha Web ready，并并发检查后两项，
单项 1.5 秒超时。响应只含 code-owned ID、label、endpoint、`ready|unavailable` 和 optional 标志。

这个状态证明端点可达，不证明模型 Key、Workspace 文档、OCR 真实准确率、数据库内容或完整验收通过。
模型与知识引擎原有合成连接测试继续承担更深一层验证。

## WebUI behavior

建立或恢复本地会话后读取一次状态；用户可手工刷新。退出、切换身份或会话失效时立即清除页面状态，
并用 generation counter 丢弃迟到响应。状态不进入 localStorage/sessionStorage。

## Alternatives

- 把 AnythingLLM/Docling 隐式放进 `alpha:web`：会把可选能力变成基础对话的硬依赖，也混淆数据系统。
- 从浏览器直接请求 3001/5002：会引入 CORS、浏览器网络差异和更多暴露面；选择后端固定端点探测。
- 根据 Docker 容器状态判断：容器 running 不等于应用 ready；选择真实 readiness endpoint。
