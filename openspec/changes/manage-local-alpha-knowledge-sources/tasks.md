## 1. 产品目录与 AnythingLLM 发布

- [x] 1.1 实现独立本机 catalog、内容寻址原件、不可变元数据和版本状态
- [x] 1.2 实现 AnythingLLM 官方文件上传与 `addToWorkspaces` adapter
- [x] 1.3 实现管理员草稿创建、显式发布和同 sourceKey 旧版本替代
- [x] 1.4 published allowlist 映射并过滤 manual/draft/superseded 候选

## 2. API 与 WebUI

- [x] 2.1 增加资料列表、草稿上传和发布 API，保持 Key 与本机路径不回显
- [x] 2.2 增加 Alpha WebUI 来源元数据表单、目录状态和逐份发布操作
- [x] 2.3 明确 8 MiB、公开资料边界、AnythingLLM-only 发布和不确定失败处理
- [x] 2.4 增加 PDF/Markdown/TXT 元数据识别、可选证据约束模型辅助和只预填空字段的 WebUI 流程
- [x] 2.5 为 PDF 元数据识别增加 125 秒受限长操作期限，避免 30 秒统一期限提前取消
- [x] 2.6 大 PDF 元数据识别改用前 4 页、无表格模型的 Docling 快速通道，完整原件保持不变
- [x] 2.7 发布前校验真实 Workspace Slug，并允许当前引擎仅修改目标且保留私有 Key
- [x] 2.8 兼容上传响应省略 name，并在重试时复用唯一现有受管文档避免重复上传
- [x] 2.9 兼容 vector-search 的空可选 chunkSource，并保持非空文档身份门禁
- [x] 2.10 重复 sourceKey/versionLabel 增加前端预检、专用后端冲突和新版引导

## 3. 文档与验证

- [x] 3.1 增加 adapter、catalog、API、allowlist 和 WebUI 合同测试
- [x] 3.2 更新产品架构、需求、provider matrix、traceability 和本地验收手册
- [x] 3.3 增加 Slug 预检、target-only 配置、响应兼容和幂等发布恢复合同测试
- [ ] 3.4 用 WS/T 423—2022 官方 PDF 完成一次 attended live 发布、检索预览和会话引用验收
- [ ] 3.5 C3.2 增加页码/表号 citation 与儿童生长标准结构化计算器
