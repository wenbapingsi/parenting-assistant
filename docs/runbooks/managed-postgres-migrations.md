# 托管 PostgreSQL 17 数据库初始化

用于平台已经交付的专用空库。此流程建立数据库结构，家庭档案、凭证签发及已有数据搬迁由各自流程处理。CI 的平台预置模拟使用合成数据，选定云产品后还需在相同版本的临时实例验证平台实际能交付这些权限。[架构决策](https://github.com/wenbapingsi/parenting-assistant/pull/25)

## 平台准备

- 提供专用数据库、空的业务模式和四个独立登录账号。迁移账号拥有数据库与业务模式。运行、签发和维护账号的库级权限为不可转授的 `CONNECT`。
- 四个账号均禁止超级用户、绕过 RLS、创建数据库或角色、继承和复制权限。涉及它们的角色成员关系应为空，包括只有 `ADMIN` 的授权。收紧数据库与 `public` 模式对 `PUBLIC` 的默认权限，检查迁移账号对新建对象的默认授权，防止业务表意外继承其他账号的权限。
- 把目标信息、数据库 CA 和各自的凭据交给运维人员。运行 Web 服务时只配置运行账号的数据库凭据。

## 操作

在使用 Node.js 24.18.0 且已执行 `npm ci --ignore-scripts` 的仓库根目录运行。通过私有环境或凭据管理工具给离线进程注入以下变量。

| 环境变量                                                               | 值                                               |
| ---------------------------------------------------------------------- | ------------------------------------------------ |
| `PA_MANAGED_PG_HOST`、`PA_MANAGED_PG_PORT`                             | 目标 PostgreSQL 主机名、端口                     |
| `PA_MANAGED_PG_DATABASE`、`PA_MANAGED_PG_SCHEMA`                       | 预期数据库名、业务模式名                         |
| `PA_MANAGED_PG_MIGRATOR_ROLE`、`PA_MANAGED_PG_MIGRATOR_PASSWORD`       | 离线迁移账号及对应密码                           |
| `PA_MANAGED_PG_RUNTIME_ROLE`、`PA_MANAGED_PG_RUNTIME_PASSWORD`         | 运行账号及对应密码                               |
| `PA_MANAGED_PG_ISSUER_ROLE`、`PA_MANAGED_PG_ISSUER_PASSWORD`           | 签发账号及对应密码                               |
| `PA_MANAGED_PG_MAINTENANCE_ROLE`、`PA_MANAGED_PG_MAINTENANCE_PASSWORD` | 维护账号及对应密码                               |
| `PA_MANAGED_PG_CA_FILE`                                                | 可选的 CA 证书文件。远端连接校验证书链和主机名。 |

先做只读预检，确认连接到预期数据库、账号身份与交接权限正确。

```sh
npm run db:managed:migrate -- --preflight
```

预检通过后执行迁移。

```sh
npm run db:managed:migrate
```

首次安装应报告 `applied=21`、`committed=21`，重跑应报告 `applied=0`、`committed=21`。迁移后使用三个服务账号分别核对权限与身份。仅在隔离回环测试中可显式使用 `PA_MANAGED_PG_TLS=loopback-test` 配合 `127.0.0.1`。

已有数据库先停写、备份并验证恢复。正常升级到 0021 时，0019 库应用两项，0020 库应用一项，最终账本为 `committed=21`。0021 更新八张成长记录表的删除策略，并在修改生命周期状态时核验角色。0020 调整体检和 ASQ-3 的授权、列权限和原件读取函数。核对既有报告的版本链、原件和确认状态后再启动配套应用。旧版归档由与其账本匹配的工具读取。

## 故障与恢复

预检失败时按输出的阶段和错误码核对连接目标、角色关系、所有权及实际 ACL。PG17 普通建角账号会自动获得新角色的管理权，单纯取消继承或切换角色权限仍会留下这条关系。请平台修正后重新预检。

中断后保留已提交的迁移账本。重新预检后，工具可以从结构和校验和均匹配的已知版本继续。若结构、所有权或账本校验和不一致，暂停操作并由运维核查，避免手工改写账本。将故障上报时只提供阶段、固定错误码和迁移数。
