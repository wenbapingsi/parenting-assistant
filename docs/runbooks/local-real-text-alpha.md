# 本地真实文字 Alpha 手册

更新日期：2026-09-03

适用范围：单机、单家庭、两位成年成员、受监督的本地文字 Alpha

运行状态：**可用 fresh-only bootstrap 和本地 CLI 运行；始终 `productionReady=false`**

## 现在能做什么

这条独立入口会创建 `parenting_alpha_v1` 空数据库和两位成年成员，为每人生成一份
单次登录 proof，然后在 `https://127.0.0.1:3444` 提供认证的文字问答。输入先经本地
safety，普通非医疗文字才会发给固定 OpenAI Responses model；回复通过严格结构和本地
二次 safety 后，以 PAF2 加密形式存入该成员的私有 turn。

当前 CLI 每次从终端读取一行文字，在同一个进程和短会话内可以连续问多轮，直到输入空行
退出。每个 proof 只能成功登录一次；关闭 CLI 后不能通过重用同一 proof 启动新会话。它没有
Web UI、微信、语音/图片、工具/Skills、主动消息、
普通医疗回答或远程访问。

## 启动前必须由人确认

只有在以下事项都真实完成后才输入家庭文字：

1. 丈夫和妻子都明确同意这次测试，知道自己的请求、最多四条同成员上下文与回复会被
   provider 处理，且知道当前没有备份或生产可用性保证；
2. 操作者核对 provider 的训练、保留、删除、子处理方和账户/Project 配置，并确认其确实
   允许这一 `family_sensitive` 投影；
3. 记录本次复核使用的保留类型和 region 标识。`PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION`
   **只是该复核的元数据**；当前 adapter 仍请求
   `https://api.openai.com/v1/responses`，代码不声称 region-specific routing 或数据驻留；
4. 接受当前只是产品学习用 Alpha，而非生产、医疗或紧急服务。不要用它作诊断、用药或紧急
   求助决策。

把代码固定的 approval ID 填入环境变量，只能证明配置一致，**不能代替上述人工复核**。

## 1. 准备本地 PostgreSQL 与私有路径

从仓库根目录执行本手册。使用仓库固定的 Node.js 24/npm 11，并确保 `/usr/bin/openssl` 可用。
PostgreSQL 17 必须只在 `127.0.0.1:5432` 可达；bootstrap 要求一个仅供该步骤使用的本地 PostgreSQL
superuser。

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

管理员 DSN 只用于 bootstrap，不得写入 `.env`、提交到仓库、截图或转贴到 issue。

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
过期时间，不会输出密码、key 或 proof 内容。proof 在 bootstrap 后 15 分钟过期；应在 stdout
显示的截止时间前启动服务并让两位成员各自完成登录。bootstrap 完成后，从当前 shell 清除管理员
DSN：

```bash
unset PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL
```

不要对同一数据库重新运行 bootstrap。

## 3. 启动 loopback HTTPS Alpha

在启动前通过可信的本地 secret 机制注入 `OPENAI_API_KEY` 和人工复核中记录的
`PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION`；不要把 key 写入命令历史或本文件。region 值必须是小写、
至少包含一个连字符，只含字母、数字和连字符，并且任何一段都不能是 `auto`、`default`、`global`、
`unknown` 或 `unspecified`。`eu-west-1` 只是语法示例，不代表 OpenAI region、数据驻留或本项目批准；
必须使用实际复核记录中的标识。如果真实记录无法满足此格式，应停止并统一代码与复核记录，不能编造
一个能通过 gate 的值。

以下两条检查不会输出 secret；缺少任意注入值时会在启动前停止。然后设置固定环境：

```bash
: "${OPENAI_API_KEY:?请先通过可信的本地 secret 机制注入 OPENAI_API_KEY}"
: "${PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REGION:?请先注入已复核的 provider region 标识}"
export NODE_ENV=development
export PORT=3444
export PA_LOCAL_DEMO=false
export PA_LOCAL_DURABLE=false
export PA_LOCAL_REAL_TEXT_PILOT=false
export PA_PERSISTENT_SYNTHETIC=false
export PA_OPENAI_SYNTHETIC_SMOKE=false
export PA_LOCAL_REAL_TEXT_ALPHA=true
export PA_LOCAL_REAL_TEXT_ALPHA_PROVIDER_REVIEWED_APPROVAL_ID=openai-responses-family-sensitive-alpha-reviewed-v1
export LOG_LEVEL=silent
export WECHAT_ADAPTER=mock
export WECHAT_PRODUCTION_VERIFIED=false
export WECHAT_OUTBOUND_ENABLED=false
export GENERATION_PROVIDER=openai
export GENERATION_PROVIDER_RETENTION=none
export GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA=true
export OPENAI_MODEL=gpt-5.4-mini-2026-03-17
export ASR_PROVIDER=mock
export OCR_PROVIDER=mock
export ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA=false
export ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA=false
export HEALTH_ANSWERS_ENABLED=false
export PROACTIVE_MESSAGES_ENABLED=false
export VOICE_ENABLED=false
export OCR_ENABLED=false
export WEB_RETRIEVAL_ENABLED=false
export DATABASE_URL="$(<"${PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT}/database-url")"
npm run alpha:start
```

上例的 `GENERATION_PROVIDER_RETENTION=none` 只适用于复核结果确实是该值时；若复核记录的是
`contractual`，应使用后者。不允许使用 `unreviewed`。`DATABASE_URL` 必须与 secret 根目录的
`database-url` 字节一致，并指向
`parenting_alpha_runtime_v1@127.0.0.1:5432/parenting_alpha_v1`；不要把它打印到终端或日志。

启动成功只输出固定地址 `https://127.0.0.1:3444`。服务不允许绑定 LAN 或更换端口。

## 4. 每份 proof 启动一次交互会话

保持服务终端运行，在第二个终端中设置相同的 secret 根路径，然后为要测试的成员选择
对应 proof：

```bash
export PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-secrets'
export PA_LOCAL_REAL_TEXT_ALPHA_PROOF_FILE='/Users/<your-macos-user>/.parenting-assistant-alpha-private/alpha-proofs/husband.proof'
npm run alpha:ask
```

CLI 会互动读取一行文字，因此输入不会进入命令行历史；成功后只在当前终端显示回复。继续
输入下一行即可在同一会话问下一轮，直接回车则关闭客户端。妻子测试时改为 `wife.proof`。两个 proof
都是 bearer secret，不要打印、复制到聊天记录或与另一人共用。一旦成功换取 session，该 proof 就
不能再用。会话默认在 10 分钟后过期；关闭 CLI 也会丢弃本地会话，同一 proof 无法再开新会话。

登录发生在第一条文字提交之前。因此，如果登录成功后 provider 或 turn 请求失败，当前 CLI 会退出、
本地 session 会丢失，而该 proof 已经消耗。当前版本没有 proof 补发或 session 恢复；不要用另一成员的
proof 绕过故障，也不要直接重跑 fresh-only bootstrap。停止服务并按下节保留专用数据库和两个私有目录
供可信操作者判断；只有在其完成精确的专用 Alpha 处置、再次确认 fresh boundary 后，才能进行一次新的
bootstrap。这是当前实现的恢复边界，不是自动恢复流程。

当前 `alpha:ask` 不提供跨进程会话恢复、历史查看、proof 补发、同意撤回、删除或保留状态的
操作界面。

## 5. 停止与当前限制

在服务终端按 `Ctrl+C`。这会停止 API 和 provider 新请求，但**不会删除数据库、secret 或
proof 文件**。

当前切片尚未实现 OpenSpec 中的自动短保留、同意撤回、物理 purge、readiness record 和受支持的
Alpha teardown。所以：

- 不要把“运行成功”记为真实数据发布门槛完成；
- 在没有明确的专用数据销毁流程前，不要输入你无法承担继续保留的内容；
- 如果决定结束试验，先停止服务，再由可信操作者仅针对专用的 `parenting_alpha_v1`、四个
  `parenting_alpha_*_v1` role 和两个私有目录执行经复核的手工处置；严禁把 `parenting` 或其卷作为目标。

本手册不提供破坏性删除命令；专用、可验证的 teardown/purge 是下一阶段产品工作，不应靠复制
一条泛化 shell 命令来替代。

## 故障时的固定检查顺序

- `alpha:bootstrap` 失败：先检查 PostgreSQL 是否只在 `127.0.0.1:5432` 可达、管理员是否为本地
  superuser、目标 database/roles 是否已存在，以及两个路径是否为全新的绝对 sibling 路径。
- `alpha:start` 失败：检查固定 model/port/profile 值、provider 复核元数据、key 是否已注入、
  `DATABASE_URL` 是否与 `database-url` 文件一致，以及私有目录/文件权限是否未被修改。
- `alpha:ask` 失败：检查 HTTPS 进程仍在运行、路径为绝对路径、目录权限为 `0700`、文件为
  同一用户所有的单硬链普通文件且权限为 `0400`/`0600`，以及 proof 是否已使用或过期。

公开错误故意只提供固定错误码。排查时不要打印 DSN、API key、proof、家庭文字、provider
请求/响应或密文。
