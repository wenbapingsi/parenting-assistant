## MODIFIED Requirements

### Requirement: Local Alpha SHALL expose attended baby-data workspaces without conflating record types

本地 Alpha SHALL 提供与“宝宝档案”并列的一级“成长资源”入口，并在入口内提供独立“玩具库”和
“图书库”工作区。宝宝档案 SHALL 只提供基础资料、ASQ-3 与健康体检切换项，不得重复出现玩具或图书
入口。两个资源工作区 SHALL 使用各自 API、存储与页面状态，并与稳定身份/阶段观察、ASQ-3、健康体检、
统一资料导入和公开知识资料保持分离。

#### Scenario: 用户从成长资源进入玩具库

- **WHEN** 活动家庭成员打开玩具库
- **THEN** 页面只加载玩具摘要，不读取图书 payload、体检原件、ASQ 报告或 AnythingLLM 文档

#### Scenario: 用户切换到图书库

- **WHEN** 活动家庭成员打开图书库
- **THEN** 页面只加载图书摘要，不读取玩具能力关联、体检原件、ASQ 报告或 AnythingLLM 文档

#### Scenario: 用户打开宝宝档案

- **WHEN** 活动家庭成员进入宝宝档案
- **THEN** 页面只提供基础资料、ASQ-3 和健康体检切换项
- **AND** 玩具库和图书库只通过成长资源入口访问

#### Scenario: 用户退出或切换账号

- **WHEN** 当前会话结束或身份变化
- **THEN** 页面清空玩具/图书详情、联网候选、目标、事件、分页游标和未保存表单
