## 0. 产品确认

- [x] 0.1 完成独立玩具/图书领域、联网候选、阶段边界和 OpenSpec 初稿
- [x] 0.2 用户确认两个子模块、能力维度、联网触发/来源策略、首批 provider 与 D1 连续交付范围

## 1. D1.1 独立领域与权限

- [x] 1.1 定义 toy/ability-link/challenge/play-event v1 严格合同
- [x] 1.2 定义 book/goal/reading-event v1 严格合同
- [x] 1.3 增加两组有序迁移、FORCE RLS、窄 grants、索引、容量和回滚
- [x] 1.4 实现两组 repository、PAF2、幂等、乐观版本和稳定分页
- [x] 1.5 把七类关系纳入 stop-use、purge、offline archive/quarantine/restore 与数据库 attestation
- [x] 1.6 实现目标引用门禁、事件删除和玩具/图书原子级联删除
- [x] 1.7 修复成长事件读取已确认 profile 时的丈夫 + RLS 行锁假阴性；保留 active confirmed 与 `occurredOn` 门禁
- [x] 1.8 增加 `0013` 精确迁移，只恢复七表 owner 的 `SELECT`、`DELETE`、`UPDATE(id)` 供 PostgreSQL FK RI trigger 使用，不放宽 runtime/RLS
- [x] 1.9 规范化 node-postgres 返回的本地午夜 `Date`，保持 PostgreSQL `date` 与 `occurredOn` 的本地日历日一致

## 2. D1.1 API 与 WebUI

- [x] 2.1 实现玩具 CRUD、归档/恢复、能力关联、挑战和玩耍事件 API
- [x] 2.2 实现图书 CRUD、归档/恢复、阅读/理解目标和阅读事件 API
- [x] 2.3 增加独立一级“成长资源”入口及玩具库/图书库页面状态，并从宝宝档案移除重复资源切换项
- [x] 2.4 增加玩具筛选、能力/挑战详情、快速玩耍记录和时间线
- [x] 2.5 增加图书筛选、版本/目标详情、快速阅读记录和时间线
- [x] 2.6 覆盖登出、切换账号、陈旧请求、并发冲突、归档与删除后的页面清理
- [x] 2.7 将玩耍/阅读事件持久化错误映射为 `503 child_resource_unavailable`，使用非模型 Web 文案并保持失败事务零写入

## 3. D1.2 联网候选导入

- [x] 3.1 定义独立 catalog_lookup capability、provider snapshot 和严格候选合同
- [x] 3.2 扩展后台，展示玩具/图书 provider 的 model、region、readiness、retention，并支持显式选择与 Google Books 独立 Key 配置
- [x] 3.3 实现 Qwen 联网玩具查询、最多 5 个候选和受控能力维度映射
- [x] 3.4 实现免 Key 的 Open Library 与管理员单独配置 Key 的 Google Books 书目适配器
- [x] 3.4a 规范化 Open Library 出站中文查询副本中的 OCR 词间空白，但不改写表单、evidence 或持久值
- [x] 3.5 实现用户显式选择的 Qwen 中文书目补全，禁止静默 fallback
- [x] 3.5a 对符合条件的照片中文 title-only 线索显示带 provider 名称的 Qwen 推荐，保护手工选择，并让 Open Library 零候选只提供显式重查动作
- [x] 3.6 实现字段级来源、候选/差异确认、人工覆盖保护和有界 provenance
- [x] 3.7 实现超时、取消、响应上限、严格解析、无半成品和 request-generation 清理
- [x] 3.7a 收敛 30 秒 provider / 35 秒 API / 45 秒浏览器分层期限，浏览器 watchdog 覆盖响应体读取，并让所有终态释放 busy/controller、恢复控件
- [x] 3.7b 让带 request signal 的 catalog/resource-photo 只读调用可取消等待 provider-admin mutation barrier，且取消前不调用上游、不遗留未处理 rejection

## 4. D1 验证与文档

- [x] 4.1 增加合同、repository、migration、API、Web、purge/offline 测试
- [x] 4.2 增加 provider 模拟、披露最小化、无静默降级和不覆盖人工字段测试
- [x] 4.3 更新 README、产品架构、traceability、保留政策、provider matrix 和本地验收手册
- [x] 4.3a 加固真实 provider 稀疏响应、具体版本作者、UTF-8/URL/ISBN/条码与 provenance 合同
- [x] 4.3b 加固按发生日期分页、归档只读、账号切换 fence 与候选取消回滚
- [x] 4.3c 增加响应体停滞、取消、非 2xx、终态清理与照片线索 handoff 的 Web 合同测试和文档
- [x] 4.3d 增加配置写入未完成时取消玩具/图书 lookup 和照片理解的 provider-admin barrier 回归测试
- [x] 4.3e 覆盖 Qwen ready/unavailable、ISBN、手工 provider 优先、点击前零请求/点击后单请求及 Open Library 零候选显式重查
- [x] 4.3f 覆盖丈夫/妻子创建与更新玩耍/阅读事件、无确认资料 409 和发生日期边界的 profile 门禁回归
- [x] 4.3g 覆盖 driver-shaped date、`0013` owner 最小 ACL、夫妻共享事件写入及 `child_resource_unavailable` API/Web 错误语义，并同步需求、设计、spec、traceability 与 runbook
- [x] 4.4 通过完整 repository check 与严格 OpenSpec 校验
- [ ] 4.5 升级到 `0013` 后用真实中国大陆玩具和中文童书完成联网、断网、重启、账号切换和删除验收，并复测丈夫/妻子在同一确认资料下创建与更新两类事件、日期不漂移和数据库失败专属错误

## 5. 后续阶段

- [x] 5.1a D1.3A：一至三张瞬态本机照片经独立视觉模型形成有证据的身份锚点候选，只填空字段并显式衔接 catalog
- [ ] 5.1b D1.3B：加密本机主图/相册、缩略图、EXIF 清理和媒体删除/purge/export 生命周期
- [ ] 5.1c D1.3C：摄像头条码/ISBN、批量录入、重复提醒和数据导出
- [x] 5.2a D2.1：明确玩具/图书意图、active identity + 日期事件的有界 assistant context、turn provenance 和来源渲染
- [x] 5.2b D2.2：能力/挑战/目标读取、确定性趋势、详情深链和更细粒度引用
- [ ] 5.3 独立评审多宝宝、候选自动记录、资源轮换和购买建议
