# 本地 Compose 配置

三份配置均可独立使用，各自拥有独立的 Compose 项目名。

| 配置                                                      | 用途                                              | 本机默认端口     |
| --------------------------------------------------------- | ------------------------------------------------- | ---------------- |
| [local-pilot](docker-compose.local-pilot.yml)             | 使用合成数据验证 HTTPS 服务、数据库和隔离恢复流程 | `127.0.0.1:3443` |
| [local-docling](docker-compose.local-docling.yml)         | 用本地 Docling 解析上传的文档                     | `127.0.0.1:5002` |
| [local-anythingllm](docker-compose.local-anythingllm.yml) | 检索用户许可的参考资料                            | `127.0.0.1:3001` |

更换同机回环地址或宿主端口时，使用对应启动命令并设置 `PA_DOCLING_ORIGIN` 或 `PA_ANYTHINGLLM_ORIGIN`。自定义映射需 Docker Compose 2.24.4 或以上版本。[地址配置](../../docs/runbooks/local-real-text-alpha.md#配置同机文档解析与知识服务)

本地 Alpha 的文档解析和知识库配置步骤见[本地真实文本测试手册](../../docs/runbooks/local-real-text-alpha.md)。微信栈的历史配置可以从 `pre-unification` 标签找回。
