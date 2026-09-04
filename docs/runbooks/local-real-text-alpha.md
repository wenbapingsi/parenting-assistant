# 本地真实文字 Alpha 手册

更新日期：2026-09-04

适用范围：单机、单家庭、两位成年成员、受监督的本地文字 Alpha

运行状态：**可用 fresh-only bootstrap、无 Key 启动、本地快速登录、供应商后台、手工宝宝档案、
Web UI 和备用 CLI；始终 `productionReady=false`**

## 现在能做什么

这条独立入口会创建 `parenting_alpha_v1` 空数据库和两位成年成员，为严格登录测试给每人生成一份
单次 proof，然后在 `https://127.0.0.1:3444` 提供文字问答。输入先经本地
safety，普通非医疗文字才会发给后台明确选择的 OpenAI、MiniMax、Qwen、GLM 或 Kimi；
回复通过严格结构和本地二次 safety 后，以 PAF2 加密形式存入该成员的私有 turn。

当前 Web UI 由同一个 loopback HTTPS 进程在固定地址提供。正常使用 `alpha:web` 时，用户直接选择
“丈夫 / 管理员”或“妻子”建立十分钟短会话，即可管理或查看供应商并测试聊天；不再要求导入 proof。
页面会区分 provider、本地 safety、本地 policy、provider fallback 和幂等重放。服务可以在没有任何
provider Key 时启动；未配置并选择供应商前，对话发送保持禁用。proof 导入保留在页面高级入口中，
CLI 仍保留为故障排查入口。

页面还提供一个宝宝基本资料表单：夫妻都能保存草稿，妻子确认后，后续新问题才会使用昵称、按 UTC
日历计算的月龄、兴趣和作息备注。出生日期只在本机用于计算月龄，不会发送给模型。

快速登录只是受监督本机测试的便利开关：它证明的是“操作者选择了哪个本地身份”，**不证明操作者
持有该成员的 proof**。任何能访问这台机器上服务的人或进程都可能选择两个身份之一，包括丈夫/admin。
它不适合共享主机、LAN、无人值守或生产使用。严格认证测试仍使用一次性 proof；proof 过期或消费后
可按成员离线补发。该 Alpha 没有微信、语音/图片、工具/Skills、主动消息、普通医疗回答或远程访问。

## 启动前必须由人确认

只有在以下事项都真实完成后才输入家庭文字：

1. 丈夫和妻子都明确同意这次测试，知道自己的当前请求、已确认宝宝资料投影与回复会被所选 provider
   处理，且
   知道当前没有备份或生产可用性保证；动态供应商模式目前不会把既存 turn 作为上下文发送，
   所以连续页面展示不代表模型拿到了历史对话；
2. 本地管理员针对准备使用的每一家 provider，分别核对训练、保留、删除、子处理方、账户/
   Project 与模型配置，并确认其确实允许当前请求及昵称、月龄、兴趣、作息备注这一
   `family_sensitive` 投影；
3. 在 Web UI 保存该 provider 时选择与复核记录一致的 `none` 或 `contractual`，并确认家庭数据
   批准。endpoint 中的 `cn`、`beijing` 或供应商域名只是代码固定的网络坐标，不是数据驻留证明；
4. 接受当前只是产品学习用 Alpha，而非生产、医疗或紧急服务。不要用它作诊断、用药或紧急
   求助决策；运行快速登录时还要确认这是受监督的可信单用户机器，没有不受信任的本机用户或进程。

后台会使用代码固定的 approval ID；这个坐标、勾选框和连接成功状态都只能证明配置一致，
**不能代替上述人工复核**。

## 1. 准备本地 PostgreSQL 与私有路径

从仓库根目录执行本手册。使用仓库固定的 Node.js 24/npm 11，并确保 `/usr/bin/openssl` 可用。
PostgreSQL 17 必须只在 `127.0.0.1:5432` 可达；bootstrap、版本升级和 proof 补发要求一个仅供离线
管理操作使用的本地 PostgreSQL superuser。

以下两种 PostgreSQL 方式只能选择一种：

- 如果此前的 `npm run local:up` 仍在运行，先用 `npm run local:status` 确认其中的 `postgres` 和
  loopback `gateway` healthy，然后直接复用该 `127.0.0.1:5432`；不要再启动第二个 PostgreSQL。
- 如果 local-durable 没有运行，且没有其他进程占用 `127.0.0.1:5432`，只启动仓库的本地
  PostgreSQL，并等待 healthcheck 完成：

```bash
docker compose -f infra/compose/docker-compose.yml up -d --wait postgres
```

两种方式都使用仓库固定的本地管理员账户；对应的精确 bootstrap DSN 是：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://parenting:parenting-local-only@127.0.0.1:5432/postgres'
```

若改用自己的 PostgreSQL，DSN 仍必须是 `postgresql://`、字面量 `127.0.0.1:5432`、`/postgres`
maintenance database，且不得带 query 或 fragment；用户名必须是小写 PostgreSQL identifier，密码中的
URL 保留字符必须百分号编码。该角色必须是本地 superuser，并具有 `CREATEDB` 和 `CREATEROLE` 属性。

接下来先创建一个新的、专用的 `0700` 私有父目录。把下例中的 macOS 用户名替换为当前用户名；
不要在引号中写 `~`，也不要使用 macOS 上会解析到 `/private/tmp` 的 `/tmp` symlink。`pwd -P` 会把
父目录固定为 bootstrap 接受的 canonical 绝对路径：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT='/Users/<your-macos-user>/.parenting-assistant-alpha-private'
mkdir -m 700 "$PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT"
export PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT="$(cd "$PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT" && pwd -P)"
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT="${PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT}/alpha-secrets"
export PA_LOCAL_REAL_TEXT_ALPHA_PROOF_ROOT="${PA_LOCAL_REAL_TEXT_ALPHA_PRIVATE_PARENT}/alpha-proofs"
```

`alpha-secrets` 和 `alpha-proofs` 必须互不包含且都尚不存在；bootstrap 会创建它们。父目录必须已经
存在、不是 symlink，也不能通过 symlink 路径到达。不要使用同步盘、仓库目录、备份目录或其他用户
可读目录。

管理员 DSN 只用于 bootstrap、版本升级和 proof 补发，不得写入 `.env`、提交到仓库、截图或转贴到
issue。

## 2. 只初始化一次

```bash
npm run alpha:bootstrap
```

bootstrap 只接受 fresh boundary：目标 `parenting_alpha_v1`、固定的 migrator/issuer/maintenance/runtime
四个 Alpha role 和两个输出目录必须先前都不存在。它若发现其中任意一项已存在就失败，不会 adopt、
overwrite、drop 或把旧 Alpha 当成可升级环境。
它也不会读取、迁移、覆盖或删除现有的 `parenting` 数据库。

成功后，runtime secret 根目录中是加密 keyring、proof/session/request-ID key、TLS certificate/key
和 runtime DSN；proof 根目录中是：

```text
husband.proof
wife.proof
```

两个根目录权限为 `0700`，其中的固定文件权限为 `0400`。命令 stdout 只给出路径和 proof
过期时间，不会输出密码、key 或 proof 内容。proof 在 bootstrap 后 15 分钟过期；它的截止时间只影响
严格登录和 CLI，不影响 Web UI 快速登录。bootstrap 完成后，从当前 shell 清除管理员 DSN：

```bash
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

不要对同一数据库重新运行 bootstrap。

### 从旧版 Alpha 安全升级

如果这个数据库是在宝宝档案功能加入前初始化、迁移账本停在 `0003`，先停止正在运行的
`alpha:web`，然后在仓库根目录的 Node.js 24 终端中执行：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://parenting:parenting-local-only@127.0.0.1:5432/postgres'
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
npm run alpha:upgrade
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

升级命令只接受固定的 `parenting_alpha_v1` 数据库、Alpha roles/schema 和账本状态：旧状态必须恰好为
`0001`–`0003`，当前状态必须恰好为 `0001`–`0004`。前者只向前应用 `0004`，后者是经过完整 runtime
契约校验的安全 no-op；其他前缀、checksum 漂移或 catalog 漂移都会停止。命令不会删除或改写现有
turn、proof、成员和家庭记录，也不会输出管理员/runtime DSN、任何口令、secret root 或宝宝资料。
它只在升级期间为 migrator 安装随机临时口令，并在成功或失败后再次轮换为另一个未知随机值。

成功后可重新运行 `npm run alpha:doctor` 和 `npm run alpha:web`。这个命令只用于既有数据库升级；全新
安装仍只运行一次 `alpha:bootstrap`，不要在旧数据库上重跑 fresh-only bootstrap。

### 仅在验证严格登录时补发 proof

快速登录不依赖 proof；会话过期或丢失后，回到页面重新选择身份即可。只有需要验证一次性 proof 的
严格登录路径或备用 CLI 时才需要补发。不要重建数据库。保留 `alpha:web` 运行也可以，在另一个位于
仓库根目录的 Node.js 24 终端中重新设置三个离线输入，并只补发需要登录的成员：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL='postgresql://parenting:parenting-local-only@127.0.0.1:5432/postgres'
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
export PA_LOCAL_REAL_TEXT_ALPHA_PROOF_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-proofs'
npm run alpha:proof:reissue -- husband
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

参数只接受 `husband` 或 `wife`。命令复用现有数据库和 signing key，登记一份最长 15 分钟有效的
一次性 proof，并原子替换对应文件；stdout 只显示成员、文件名和过期时间。若该成员仍有一份未消费且
未过期的 proof，命令会拒绝制造第二份有效 bearer；等待旧 proof 过期或先正常登录后再补发。
管理员 DSN 和临时 issuer 凭据不会进入 Web 进程、proof 文件或 runtime secret bundle。

## 3. 启动 loopback HTTPS Alpha

正常 Web UI 启动只需要 bootstrap 输出的 secret root。不要在 shell 或 `.env` 中注入 OpenAI、
MiniMax、Qwen、GLM 或 Kimi 的 Key；登录后由本地管理员在同源后台页面中保存。`alpha:web` 会从
private bundle 读取 runtime DSN，并自动使用与 secret root 相邻的 owner-only provider vault。

```bash
: "${PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT:?请设置为本次 bootstrap 输出的 secretRoot}"
npm run alpha:doctor
```

`alpha:doctor` 是只读预检：它核对 Node.js 24/npm 11、secret root、私有 runtime bundle 的文件和
权限、TLS 证书、固定 runtime 数据库身份及 `127.0.0.1:3444` 端口。它不要求已存在 provider
配置，不会调用 provider，也不会打印 API key、runtime DSN 或 proof。

检查通过后，用一个命令启动 Web UI：

```bash
npm run alpha:web
```

这个入口会再次执行同一组检查，从私有 `database-url` 文件直接读取 runtime DSN，并自动固定
`GENERATION_PROVIDER=local_admin`、端口、profile、mock channel、所有关闭的高风险能力，以及显式的
`PA_LOCAL_REAL_TEXT_ALPHA_QUICK_LOGIN=true`。快速登录只允许出现在这个 exact
`real_text_alpha_https`、literal-loopback composition；不能被 synthetic、demo、unlistened、durable、
production、LAN 或其他端口复用。入口不会把 bootstrap 管理员 DSN、旧式 provider Key 或
provider-review 环境变量传入服务进程。无需再手工导出 `DATABASE_URL` 或一长串固定开关。高级故障
排查仍可使用原始 `alpha:start`，但正常浏览器测试应使用 `alpha:web`。

启动成功只输出固定地址 `https://127.0.0.1:3444`。服务不允许绑定 LAN 或更换端口。从 IDE 或聊天中的
链接进行顶层页面导航受支持，但地址必须保持为这个不带 query 的精确 `/` 入口；脚本、样式和 API 仍只
接受同源请求。首次打开时浏览器可能提示本地自签名证书；只继续到地址栏严格为该固定 loopback 地址的
页面，不要导入系统级信任或改用其他 hostname。

## 4. 快速登录并配置模型供应商

保持服务终端运行，在浏览器打开 `https://127.0.0.1:3444`，然后：

1. 根据准备测试的成员点击“丈夫 / 管理员”或“妻子”。浏览器只提交严格的 `husband` 或 `wife`
   枚举；服务端映射固定 household/member principal，并先从 PostgreSQL 检查其 active authority。页面
   提交的 UUID、角色、管理员标记或权限不会参与授权；
2. 会话 cookie 是 `HttpOnly`；页面刷新时只要同一 cookie 仍在十分钟有效期内，就会通过同源
   session 恢复接口轮换 CSRF token。过期或结束登录后，回到页面重新选择身份；
3. 首次启动没有已选 provider，对话区会保持禁用。先选择丈夫/admin，由其在
   “配置并选择模型供应商”区完成下面的设置。

这条快捷路径复用 proof 登录后的同一套短会话、secure HttpOnly cookie、CSRF、恢复、退出和业务路由
授权，但不执行 proof 持有验证。loopback TLS、same-origin 和 CSRF 不能证明实际操作者是谁；不要把按钮
选择当作成员认证证据。

需要单独验证严格认证时，展开页面中的 proof 高级入口，选择 bootstrap 或最近一次补发生成的
`husband.proof` 或 `wife.proof`。页面只在内存中读取 proof，并只发送到原有同源 proof 登录接口，不写入
浏览器持久存储，也不发送给 provider。原接口仍执行签名/claims 检查、数据库原子单次消费、过期与重放
拒绝；proof 失败不会自动降级为快速登录。

两位成员都能看到固定 catalog、是否已配置、非秘密 model 和当前选择；页面和接口不会返回完整或部分
API Key。只有丈夫/admin 可以保存、执行合成连接测试或选择 provider。妻子登录时这些控件为只读；
浏览器提交的角色或成员 ID 不参与授权。

| Provider | 固定 endpoint                                                        | 默认 model                | 额外配置                                                     |
| -------- | -------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------ |
| OpenAI   | `https://api.openai.com/v1/responses`                                | `gpt-5.4-mini-2026-03-17` | 无                                                           |
| MiniMax  | `https://api.minimax.cn/v1/chat/completions`                         | `MiniMax-M3`              | 无                                                           |
| Qwen     | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` | `qwen3.7-plus`            | 可选 Beijing Workspace ID；填写后只会使用固定 workspace host |
| GLM      | `https://open.bigmodel.cn/api/paas/v4/chat/completions`              | `glm-5.2`                 | 无                                                           |
| Kimi     | `https://api.moonshot.cn/v1/chat/completions`                        | `kimi-k3`                 | 无                                                           |

对准备使用的 provider 依次执行：

1. 输入完整 API Key；首版使用表内固定 model，以确保结构化输出参数与模型能力匹配。不能配置其他
   model、URL、header、tool、web/file access、streaming 或 fallback；
2. 选择与人工复核一致的 `none` 或 `contractual`，勾选该 provider/account/model 获准处理本次家庭
   数据，然后保存。Key 只随这次同源请求进入本机后端，原子写入 owner-only vault，随后从表单清空；
3. 点击“合成连接测试”。它只向这一家 provider 发送固定合成 fixture，不读取聊天、数据库家庭资料或
   其他成员内容。成功只证明 Key、网络与响应契约可用，不证明 family-data 合规；
4. 点击“设为当前模型”。保存或连接测试不会自动选择；只有已配置且明确选中的 provider 才能接收
   新的普通文字请求。

API Key 不进入 `localStorage`、`sessionStorage`、PostgreSQL family turn 或普通日志。provider vault
会跨服务重启保留；结束浏览器会话不会删除它。更新 Key 时必须重新输入完整新 Key，旧 Key 不会回显。

## 5. 手工录入并确认宝宝基本资料

本阶段只支持手工表单，不支持 PDF、Word、图片、相机、OCR 或批量上传。这样可以先验证“资料经家庭
确认后确实被助手记住并使用”的最小闭环，不把文件保管、提取来源和 OCR 校对混进同一次测试。

支持的字段只有：

- 昵称：去除首尾空白后不能为空，最多 64 个 UTF-8 字节；
- 出生日期：有效且不晚于今天的 `YYYY-MM-DD` 日期；
- 兴趣：最多 12 项，去除首尾空白后不能重复，每项最多 80 个 UTF-8 字节；
- 作息备注：最多 2000 个 UTF-8 字节，适合填写午睡、阅读或活动习惯，不要填写诊断、用药或紧急
  医疗信息。页面会按 UTF-8 实际字节数校验，中文通常不等同于一个字节。

推荐按下面的顺序走查：

1. 使用丈夫/admin 或妻子身份，在“宝宝基本资料”区填写四项内容，点击“保存草稿”。夫妻都可以保存，
   保存只写入本地加密数据库，不会调用或测试任何 provider；
2. 确认页面显示“待妻子确认”的草稿版本。草稿不会进入回答上下文；如果已有较早的已确认版本，保存
   新草稿也不会在确认前替换它；
3. 结束当前登录，改用妻子身份进入同一页面，复核草稿后点击“确认并用于后续回答”。只有服务端固定的
   妻子/家庭主理人身份能确认，丈夫/admin 点击或直接调用确认接口都会被拒绝；
4. 确认后检查页面显示的已确认版本，再发送一条新的普通非医疗问题，例如“根据宝宝现在的年龄和兴趣，
   推荐一个十分钟活动”。不要用模型恰好复述某个词作为唯一验收依据；页面的已确认状态与自动化请求
   投影测试才是资料边界的确定性证据。

每个后续新请求都会在数据库权限检查通过后读取最新已确认版本。出生日期仍以 PAF2 加密形式保留在
本地，只按当前 UTC 日期计算完成月龄；发给当前所选 provider 的资料只有昵称、月龄、兴趣和作息备注。
版本号、确认人/时间、原始出生日期和任何未确认草稿都不会进入模型请求。供应商的“合成连接测试”也
始终使用固定合成内容，不读取这份档案。

若两人修改了同一草稿，旧页面提交会收到版本冲突。此时重新加载当前状态、复核内容，再明确保存或
确认；系统不会静默覆盖或自动选择某一版本。

## 6. 在 Web UI 中测试真实文字

配置并选择 provider 后，在对话框中输入文字，然后：

1. 每个新的生成请求在开始时固定一份当前 provider 配置。管理员切换 provider 后，下一条新请求使用
   新选择；已经在处理的请求不会改道；
2. 所选 provider 出现鉴权失败、限流、超时或非法输出时，只使用固定本地 fallback，**不会把同一请求
   再发送给另一家 provider**。对于本次新生成的 fallback，页面会显示鉴权、额度/限流、超时、请求
   被拒、结构化响应无效或本地校验不通过等固定诊断，不显示 provider 原始错误或响应正文；
3. 检查每条回复旁的来源：`provider` 表示完成真实 provider 调用，`local_safety` 和
   `local_policy` 表示未调用 provider 的本地分流，`provider_fallback` 表示所选 provider 失败后使用
   固定本地 fallback，`stored_replay` 只表示按相同幂等键取回既存结果，**不能追溯该结果最初由哪条
   路径生成**。

页面收到 `provider_fallback` 后会保留原输入，但该结果已经按本次请求保存。修正 Key、额度、网络或
模型状态后再次点击发送会创建一个新的请求标识并重新生成；复用旧标识只会读取已经保存的 fallback。

本阶段动态 provider 请求只携带当前规范化输入和代码控制的 context：如果宝宝档案已经确认，会包含
上节所述的最小资料投影；不会包含未确认草稿、出生日期或数据库中先前 turn 文字。页面可以连续展示
多条消息，但不要把它理解为 provider 具备多轮对话记忆；持久化 provider provenance 与
provider-scoped history 是后续能力。

刷新后的页面可恢复认证会话，但当前不提供持久化的对话列表；刷新前的页面展示不等于数据库历史查看。
换浏览器/profile、清除 cookie 或会话过期后，快速模式可重新选择身份。若上一会话来自严格入口，已
消耗的 proof 仍不能再次使用。

同一 origin 的 cookie 会在普通浏览器标签页之间共享，所以一个 browser profile 同一时间只能测试一位
成员。切换成员前点击页面中的“结束本次登录”：这只清除浏览器 cookie 和当前页面视图，**不会删除**
已经写入数据库的 turn。确需并行测试两位成员时，必须使用 cookie 相互隔离的独立 browser profile 或
普通/隐私窗口，不能只新开一个普通标签页。

快速模式切换成员不需要补发 proof；退出后选择另一身份即可。两个 proof 仍是 bearer secret，不要
打印、复制到聊天记录、拖入其他网页或与另一人共用。一旦通过严格入口成功换取 session，该 proof 就
不能再用。只有继续验证严格路径或使用 CLI 时才按成员运行 `alpha:proof:reissue`；不要直接对现有 Alpha
重跑 fresh-only bootstrap。

### 备用 CLI

若 Web UI 无法加载，可在第二个终端中设置相同的 secret 根路径和成员 proof 路径，使用原始 CLI
定位问题。CLI 仍走严格 proof 登录，不提供快速登录或供应商后台；首次运行仍须先由丈夫/admin 在
Web UI 配置并选择 provider：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
export PA_LOCAL_REAL_TEXT_ALPHA_PROOF_FILE='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-proofs/husband.proof'
npm run alpha:ask
```

CLI 会互动读取一行文字，因此输入不会进入命令行历史；成功后只在当前终端显示回复。继续
输入下一行即可在同一会话问下一轮，直接回车则关闭客户端。CLI 关闭后会丢失本地会话，不能用同一
proof 重新登录；所以不要为了“先试一下”而消费仍要用于严格认证测试的 proof。

当前 `alpha:ask` 不提供跨进程会话恢复、历史查看、同意撤回、删除或保留状态的
操作界面。

## 7. 停止与当前限制

在服务终端按 `Ctrl+C`。这会停止 API 和 provider 新请求，但**不会删除数据库、runtime secret、
proof 文件、provider vault 或已保存的宝宝档案**。

当前切片尚未实现 OpenSpec 中的自动短保留、同意撤回、面向用户的物理 purge 操作界面、readiness
record 和受支持的 Alpha teardown。所以：

- 不要把“运行成功”记为真实数据发布门槛完成；
- 在没有明确的专用数据销毁流程前，不要输入你无法承担继续保留的内容；
- 如果决定结束试验，先停止服务，再由可信操作者仅针对专用的 `parenting_alpha_v1`、四个
  `parenting_alpha_*_v1` role、两个 bootstrap 私有目录和相邻 provider vault 执行经复核的手工处置；
  严禁把 `parenting` 或其卷作为目标。

本手册不提供破坏性删除命令；专用、可验证的 teardown/purge 是下一阶段产品工作，不应靠复制
一条泛化 shell 命令来替代。

## 故障时的固定检查顺序

- `alpha:bootstrap` 失败：先检查 PostgreSQL 是否只在 `127.0.0.1:5432` 可达、管理员是否为本地
  superuser、目标 database/roles 是否已存在，以及两个路径是否为全新的绝对 sibling 路径。
- `alpha:doctor` 失败：按输出的固定错误码检查 Node/npm、secret root、PostgreSQL、私有目录权限或
  `3444` 端口；命令不会显示出错的 secret 值，也不要求 provider Key。
- `alpha:web` 失败：先重新运行 `alpha:doctor`。若 doctor 通过而启动失败，确认没有另一进程抢占固定
  端口，并检查构建输出；不要绕过 wrapper 手工拼接一个较宽松的运行环境。
- 首页直接显示 `{"code":"forbidden","message":"Request forbidden"}`：确认打开的是不带 query 的精确
  `https://127.0.0.1:3444/`，然后重新加载。正常浏览器地址栏以及 IDE/聊天链接的顶层导航均受支持；
  iframe、跨站脚本/样式和跨站 API 请求按设计仍会返回 403。
- 快速登录不可用：确认使用 `npm run alpha:web` 而非原始 `alpha:start`，地址严格为
  `https://127.0.0.1:3444`，并确认页面的登录能力探测成功。不要把 quick-login flag 接入其他
  composition 或放宽 host/port；若成员已 revoked 或家庭进入 deleting/stopped，登录按设计失败。
- `alpha:proof:reissue` 失败：它不影响正常快速登录。仅在验证严格入口或 CLI 时，确认成员参数严格为
  `husband` 或 `wife`、三个离线路径/DSN 与本次 bootstrap 一致，并确认该成员没有仍未消费且未过期的
  proof；不要打印 proof 或重跑 bootstrap。
- provider 设置读取或保存失败：保持聊天禁用，确认使用丈夫/admin 会话、同源页面和当前 CSRF，且
  provider vault 是当前 macOS 用户所有的普通文件/目录；不要放宽权限、打印 vault 或复制 Key 排查。
- 宝宝档案保存失败：确认仍在有效会话中、日期没有晚于今天、字段未超限，并重新载入页面取得当前
  version 后再明确保存；不要用重复提交绕过版本冲突。确认按钮只对妻子身份开放，保存草稿本身不会
  调用 provider。
- 合成连接测试失败：只核对所选 provider 的账户、model、Qwen workspace（若使用）及网络可达性；
  测试使用完整 Alpha 响应形状，因此“返回内容不符合当前模型的结构化输出契约”也会在这里暴露。
  失败不会自动尝试另一家。若要切换，必须显式选择另一份已经人工复核的配置。
- 对话出现 provider fallback：按页面固定提示处理；认证失败时重新保存 Key/核对模型权限，限流时检查
  额度，超时时稍后重试，结构化响应无效时重新发送或显式切换 provider。页面只显示分类，不包含供应商
  原始错误正文。MiniMax M3 的当前 Chat 路径没有协议级 JSON Schema 保证；服务已固定低随机性、完整
  输出示例和单响应 wrapper 规范化，但无法安全恢复的缺失/额外字段仍会按设计回退，且不会隐藏地再次
  调用模型。
- `alpha:ask` 失败：检查 HTTPS 进程仍在运行、路径为绝对路径、目录权限为 `0700`、文件为
  同一用户所有的单硬链普通文件且权限为 `0400`/`0600`，以及 proof 是否已使用或过期。

公开错误故意只提供固定错误码。排查时不要打印 DSN、API key、proof、家庭文字、provider
请求/响应或密文。
