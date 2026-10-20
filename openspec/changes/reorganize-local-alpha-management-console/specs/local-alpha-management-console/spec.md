## Purpose

定义本地 Alpha 从长页面测试台渐进演进为管理后台时的信息架构、管理/测试分区、深链恢复和现有业务
边界，使日常资料维护与技术测试均可继续进行而不互相遮蔽。

## ADDED Requirements

### Requirement: Authenticated Alpha SHALL expose one stable management-console shell

已认证本地 Alpha SHALL 提供一个包含固定侧栏、顶部栏、当前页面标题和主内容区的后台外壳。主导航 SHALL
按顺序提供工作台、AI 助手、宝宝档案、成长资源、知识资料、测试实验室和系统设置七个入口，并 SHALL
用可访问语义标识当前入口。

后台外壳 SHALL 复用既有服务端会话和业务模块，不得复制一套账号状态、修改业务记录或把前端导航作为
授权依据。退出、会话失效或切换账号后，既有私有状态清理合同 SHALL 继续适用。

宝宝档案内部 SHALL 只提供基础资料、成长日志、ASQ-3 和健康体检切换项；玩具库与图书库 SHALL 只作为
成长资源的二级入口，不得在宝宝档案页签中重复出现。基础资料与成长日志 SHALL 是两个独立工作区，不得
继续以一个混合长表单呈现。该信息架构调整 SHALL 保留既有资源 panel、API 与权限合同。

#### Scenario: 活动成员进入后台

- **WHEN** 活动家庭成员成功登录
- **THEN** 页面显示七个稳定导航入口、当前页面标题和当前入口状态，同时只由既有服务端会话决定可读取的数据

#### Scenario: 用户切换账号

- **WHEN** 页面从一个家庭成员切换到另一个家庭成员
- **THEN** 后台外壳可以保留，但前一成员的会话、报告、资源、候选、游标和未保存表单按既有合同清空

### Requirement: Management, testing, and settings SHALL be explicit information areas

后台 SHALL 把工作台、AI 助手、宝宝档案、成长资源和知识资料标记为管理区，把运行状态与诊断入口标记为
测试区，把供应商和管理员配置标记为设置区。普通管理入口 SHALL 优先展示业务状态和可执行动作，不得以
原始 provider 响应、内部 ID、环境变量或凭据作为主内容。

分区 SHALL 只改变信息呈现，不得扩大外发、读取或写入权限。测试结果不得因进入测试区而自动应用到正式
宝宝资料、成长资源或知识资料。

#### Scenario: 用户维护宝宝资料

- **WHEN** 用户打开宝宝档案或成长资源
- **THEN** 页面显示相应业务工作区，而运行依赖和供应商诊断仍位于测试实验室或系统设置

#### Scenario: 用户运行技术测试

- **WHEN** 用户打开测试实验室并执行已有测试操作
- **THEN** 页面明确操作的数据范围、provider/model、外发状态和结果，且结果不会自动写入正式资料

### Requirement: Key workspaces SHALL have canonical restorable deep links

客户端 SHALL 支持 `#/overview`、`#/assistant`、`#/child/basic`、`#/child/journal`、`#/child/asq`、
`#/child/health`、`#/resources/toys`、`#/resources/books`、`#/knowledge`、`#/lab` 和 `#/settings`
十一个规范地址。空或未知地址 SHALL 使用 replace 语义规范化到 `#/overview`。

用户导航 SHALL 产生可后退的历史记录；浏览器刷新、前进、后退和 `hashchange` SHALL 恢复对应一级模块与
二级工作区。路由恢复现有页签时 SHALL 防止页签处理器反向写入同一路由形成循环或重复业务写操作。

#### Scenario: 用户刷新 ASQ-3 深链

- **WHEN** 已登录用户在 `#/child/asq` 刷新页面
- **THEN** 后台恢复宝宝档案的 ASQ-3 工作区，并由既有 API 重新加载该账号有权读取的服务端状态

#### Scenario: 用户在资源页之间前进后退

- **WHEN** 用户依次打开玩具库和图书库后使用浏览器后退与前进
- **THEN** 页面按历史恢复 `#/resources/toys` 与 `#/resources/books`，不创建、修改或删除任何资源记录

#### Scenario: 用户进入宝宝档案

- **WHEN** 用户打开 `#/child/basic`、`#/child/journal`、`#/child/asq` 或 `#/child/health`
- **THEN** 宝宝档案切换项只包含基础资料、成长日志、ASQ-3 和健康体检
- **AND** 页面不显示玩具库或图书库切换项

#### Scenario: 成长日志深链恢复查询视图

- **WHEN** 用户直接打开或刷新 `#/child/journal`
- **THEN** 页面恢复成长日志工作区并默认显示已保存日志查询
- **AND** 路由恢复不保存草稿、不确认资料且不调用模型

#### Scenario: 资源深链恢复默认查询视图

- **WHEN** 用户直接打开或刷新 `#/resources/toys` 或 `#/resources/books`
- **THEN** 页面恢复对应资源库并默认显示该库的已保存资料查询，而不是照片/联网/手工导入表单
- **AND** 路由恢复不触发 catalog lookup 或任何资源写入

#### Scenario: 地址未知

- **WHEN** 用户打开无法识别或不完整的 hash 地址
- **THEN** 客户端不猜测私有对象，而是把地址替换为 `#/overview` 并显示工作台

### Requirement: Stable profile and growth journal SHALL have separate query and edit tasks

基础资料 SHALL 只管理 `nickname` 与 `birthDate`；成长日志 SHALL 作为现有阶段兴趣与作息记录的产品
工作区，只管理 `observedAt`、`interests` 与 `routineNotes`。基础资料与成长日志 SHALL 各自默认显示已保存
内容查询，并 SHALL 要求用户通过显式动作进入新增或编辑视图。

成长日志新增/编辑视图 SHALL NOT 提供可编辑的昵称或出生日期。基础资料新增/编辑视图 SHALL NOT 提供
可编辑的观察日期、兴趣或作息。视图切换 SHALL NOT 自行创建、保存、确认、停用任何 revision，也 SHALL
NOT 调用 generation provider。两个模块 SHALL 继续共享现有 profile revision、版本冲突和妻子确认生命周期。

首次建档时，基础资料 SHALL 只暂存在页面内存，直到第一条成长日志与其组成完整初始草稿；页面 SHALL
NOT 把该暂存值写入 Web Storage。已有待确认草稿 SHALL 以完整的基础资料与成长日志值供妻子审阅，且在
确认或放弃前 SHALL 阻止另一模块创建竞争草稿。显式重新载入在覆盖未保存输入或内存暂存基础资料前
SHALL 先请求确认。

成长日志查询 SHALL 从服务端返回的最近十个资料版本形成兼容时间线。它 MAY 为避免身份修改造成视觉重复
而合并观察日期、兴趣与作息均相同的连续版本，但 SHALL NOT 合并被不同日志隔开的重复内容，也 SHALL NOT
删除或改写任何持久 revision。

历史日志月龄 SHALL 以当前已确认基础资料生日统一重算；没有确认资料时 SHALL 依次回退当前草稿和最新
可用历史。自动路由加载 SHALL NOT 覆盖版本冲突、dirty 编辑输入或页面内存中的首次基础资料。浏览器刷新/
关闭与主动退出 SHALL 在丢弃这些输入前请求确认；会话自然过期 SHALL 仍清除会话和全部瞬态资料。

#### Scenario: 用户查询基础资料

- **WHEN** 用户进入或刷新 `#/child/basic`
- **THEN** 页面默认显示当前已保存的稳定身份或空状态
- **AND** 只有显式选择新增或编辑后才显示基础资料编辑器

#### Scenario: 用户新增成长日志

- **WHEN** 用户从成长日志查询视图显式选择新增日志
- **THEN** 页面显示观察日期、兴趣与作息编辑器
- **AND** 页面不提供昵称或出生日期修改控件

#### Scenario: 保存日志失败

- **WHEN** 成长日志保存因为校验、版本冲突或服务不可用而失败
- **THEN** 页面保留当前日志编辑内容供用户核对或重试
- **AND** 失败结果不得覆盖已保存日志查询结果

#### Scenario: 首次基础资料尚未组成完整档案

- **WHEN** 空档案家庭在基础资料编辑器完成昵称与出生日期
- **THEN** 页面把它们暂存于内存并引导新增第一条成长日志
- **AND** 只有提交完整初始草稿后才产生服务端 revision

#### Scenario: 待确认草稿跨越两个编辑模块

- **WHEN** 基础资料或成长日志修改已经形成待确认草稿
- **THEN** 页面完整展示该草稿的身份与日志字段供确认或放弃
- **AND** 在草稿解决前不允许另一模块创建竞争草稿

#### Scenario: 已确认生日修正影响历史日志月龄

- **WHEN** 家庭确认新的出生日期后重新查看成长日志
- **THEN** 所有历史日志使用新的已确认生日重新计算显示月龄
- **AND** 历史 revision 不被改写

#### Scenario: 自动路由遇到未解决的本地资料状态

- **WHEN** 路由进入宝宝档案时存在 conflict、dirty 输入或内存暂存身份
- **THEN** 页面不发起会覆盖该状态的自动资料加载

#### Scenario: 用户主动离开与会话自然过期

- **WHEN** 用户刷新/关闭页面或主动退出且存在未保存宝宝资料
- **THEN** 页面先请求确认
- **AND** 会话自然过期时仍立即清理凭据与瞬态资料

### Requirement: Route state SHALL contain no private business coordinate

hash 路由 SHALL 只表达工作区，不得包含稳定账号/成员/家庭坐标、会话正文或 ID、宝宝资料、报告 ID、
玩具/图书 ID、查询正文、文件名、游标、API Key、proof 或其他凭据。未登录用户打开规范深链时 SHALL
先经过既有登录边界，并且不得在认证前展示家庭私有数据。

#### Scenario: 未登录用户打开体检深链

- **WHEN** 没有有效会话的浏览器打开 `#/child/health`
- **THEN** 页面要求通过既有登录路径建立会话，且地址本身不泄露任何报告或家庭坐标

#### Scenario: 私有详情需要定位

- **WHEN** 用户从回答来源打开具体玩具、图书或报告详情
- **THEN** UI-A 继续使用当前授权会话内的既有定位流程，而不把内部对象 ID 追加到 hash

### Requirement: Navigation SHALL remain usable on desktop, narrow screens, and keyboards

主导航 SHALL 使用语义化 `nav` 和当前页状态；窄屏导航控制 SHALL 引用同一个侧栏并具有可访问名称。
隐藏模块 SHALL 不参与键盘焦点顺序，页面标题 SHALL 随有效路由更新。关键操作不得依赖鼠标 hover。

#### Scenario: 用户在窄屏打开导航

- **WHEN** 用户在窄屏通过导航控制打开侧栏并选择成长资源
- **THEN** 同一导航集合切换到 `#/resources/toys`，当前入口与页面标题同步更新

#### Scenario: 用户仅使用键盘导航

- **WHEN** 用户用键盘遍历主导航和当前模块
- **THEN** 焦点不会进入隐藏模块，当前入口可被辅助技术识别，且所有关键入口无需 hover 即可激活

### Requirement: UI-A SHALL preserve existing business and security contracts

后台重组 SHALL 保留既有 DOM/API 接线、same-origin CSP、服务端权限、凭据只写不回显、浏览器不持久化
私有业务内容、异步 generation fence 和外发逐次同意合同。路由切换本身 SHALL 不调用写 API，也不得把
加载失败展示为服务端权威空数据。

#### Scenario: 路由切换时存在未完成读取

- **WHEN** 用户切换模块或账号后，旧模块的异步读取才完成
- **THEN** 既有 session/request generation fence 丢弃陈旧结果，不在新模块或新账号中渲染旧私有数据

#### Scenario: 管理后台改版后运行既有流程

- **WHEN** 用户从新导航进入 ASQ-3、体检、玩具、图书、知识资料或供应商设置
- **THEN** 对应既有业务合同、权限、人工确认和失败恢复行为保持不变
