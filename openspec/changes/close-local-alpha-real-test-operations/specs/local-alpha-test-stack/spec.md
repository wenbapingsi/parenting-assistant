## ADDED Requirements

### Requirement: 本地测试栈 SHALL 提供统一且有序的生命周期

系统 SHALL 提供固定 Node.js 24 的 `up/status/doctor/restart/stop` 命令。启动 SHALL 先使知识引擎和
文档解析 sidecar ready，再启动 Alpha Web；停止 SHALL 反向尝试所有组件且不删除持久资料。

#### Scenario: 启动完整真实数据测试栈

- **WHEN** 操作者在仓库根目录运行统一 `up`
- **THEN** 命令依次启动 AnythingLLM、Docling 和受管理 Alpha Web
- **AND** 三个固定端点都 ready 后才报告完整测试栈就绪

#### Scenario: 某个组件无法停止

- **WHEN** 统一 `stop` 的某一组件失败
- **THEN** 命令继续尝试停止其余组件并最终返回非零
- **AND** 不删除数据库、AnythingLLM storage、provider vault、日志或私有 runtime bundle

### Requirement: Alpha SHALL 在启动前验证并可显式续签本地 TLS

Alpha 预检 SHALL 使用与实际 HTTPS host 相同的证书有效期、SAN、用途、算法和 key-pair 合同。系统 SHALL
提供显式续签命令，只替换固定私有 bundle 中的 loopback certificate/key，并 SHALL NOT 修改其他私有
凭证、数据库或家庭资料。

#### Scenario: 本地证书已经过期

- **WHEN** 操作者启动 Alpha 且证书已过期或不符合固定 host 合同
- **THEN** 预检在打开数据库和创建 listener 前返回 `ALPHA_TLS_CERTIFICATE_INVALID`
- **AND** 提示运行显式 `alpha:tls:renew`，不再先误报证书有效

#### Scenario: 操作者续签临期证书

- **WHEN** 3444 未监听且现有 pair 有效期不足七天
- **THEN** 命令生成并验证固定 127.0.0.1 server certificate 后替换 TLS pair
- **AND** 失败时恢复旧 pair，且数据库、proof、PAF2/session/request key、provider vault 与家庭资料不变

### Requirement: 状态检查 SHALL 只探测固定 loopback 服务

系统 SHALL 只检查 code-owned 的 `127.0.0.1:3444`、AnythingLLM `/api/ping` 与 Docling `/ready`，
SHALL NOT 接受用户提供的探测 URL、跟随重定向或显示上游响应正文。

#### Scenario: 可选组件没有运行

- **WHEN** Alpha Web 可达但 AnythingLLM 或 Docling 不可达
- **THEN** `status` 分别显示真实 ready/unavailable 状态且仍完成诊断
- **AND** `doctor` 返回非零，不把页面可达解释为完整栈就绪

### Requirement: WebUI SHALL 显示认证后的组合运行状态

系统 SHALL 在有效 Alpha 成员登录后显示 Alpha Web、AnythingLLM 与 Docling 的状态、固定地址和核心/
可选属性。退出、切换身份或会话失效 SHALL 清除已载入状态。

#### Scenario: 成员登录并读取状态

- **WHEN** 有效成员建立或恢复会话
- **THEN** WebUI 调用认证后的只读状态接口并显示三项结果
- **AND** API 响应不包含密钥、容器元数据或上游响应正文

#### Scenario: 可选服务不可用

- **WHEN** AnythingLLM 或 Docling 状态为 unavailable
- **THEN** 页面明确显示未就绪及其可选属性
- **AND** 不把不依赖该组件的基础对话和手工资料维护错误标记为不可用

### Requirement: 自动化就绪 SHALL NOT 代替真实数据人工验收

系统 SHALL 把端点 readiness、合成连接测试和真实数据质量验收视为不同证据。

#### Scenario: 三个端点全部 ready

- **WHEN** 统一 doctor 和 WebUI 状态均显示 ready
- **THEN** 系统只声明本地组件可达
- **AND** 阶段出口仍要求人工验证真实 ASQ-3、真实体检、无关文档 unknown 和公开知识会话来源
