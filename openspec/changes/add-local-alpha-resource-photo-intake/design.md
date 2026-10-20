## Context

现有 Qwen Web catalog 只接收文字查询；GenerationProvider 也只有文字输入。Qwen 文档 OCR、Mac Vision
和 Docling 可以提取包装或版权页文字，但不能可靠理解无文字的玩具外观。照片入口因此需要独立的视觉
理解合同。它的职责是提取足以发起检索的身份锚点，而不是从有限视角完成整份档案；随后再复用已经
成熟的 catalog 候选、差异核对和人工保存流程。

## Goals

- 让一至三张玩具/图书照片形成有证据、可取消、零写入的身份/检索线索，不追求照片阶段完整填表。
- 对包装文字/ISBN 与视觉推断作显式区分，不让模型推断冒充目录事实。
- 用识别出的名称、品牌、型号、条码、书名、作者或 ISBN 生成现有 catalog lookup 查询种子，将资料补全交给有来源的联网目录。
- 在账号切换、取消、超时、错误类型和陈旧响应下不污染当前表单。

## Decisions

### Use a separate resource-photo capability

新增 `ResourcePhotoUnderstandingProvider`，而不是扩大文本 generation 或把照片伪装成 ASQ/体检文档。
请求包含资源种类、最多三张解码后的 JPEG/PNG、locale、region、classification、correlation ID、timeout 和
abort signal。首个 Qwen adapter 使用固定视觉模型、北京 workspace endpoint 与独立 approval policy。

状态 API 只公开 provider、model、region、retention、支持 MIME、数量/字节上限和是否离开设备；不返回
Key、Workspace ID、文件名或上游原始响应。能力可用性只取决于 Qwen 凭据已配置且批准，不受聊天模型和
文档 parser 当前选择影响。

### Keep image recognition transient

`POST /pilot/v1/resource-photo-intake:preview` 严格接收：

- `kind=toy|book`；
- 一至三张 `{mimeType,dataBase64}`；
- 字面量 `cloudDisclosureConsent=true`。

API 在任何外发前校验 unknown field、base64 canonical form、JPEG/PNG magic、单张和总字节上限，并
移除 JPEG APP metadata/comment 与 PNG EXIF/text ancillary chunks；无法安全解析、净化后结构无效或超限的
图像在本地拒绝。文件名只保留在本地页面状态，不进入 API 或 provider。请求完成后释放服务端 byte copies；页面在应用/取消、登出、账号
切换或失效时撤销对象 URL 并丢弃文件与候选。D1.3A 不写数据库、不落原始图片、不保存 OCR 全文。
Qwen adapter 在请求顶层固定发送 `vl_high_resolution_images=true`，并把按原顺序编号的全部 image parts
放在文字指令之前，以提高封面小字读取质量；这不扩大允许的 MIME、图片数量或字节上限，也不改变每次
外发同意和不持久化边界。

### Typed candidates carry identity anchors and bounded photo evidence

provider 返回请求种类、图片分类结果、`insufficient`、最多三个身份候选和 metadata。玩具与图书候选各自拥有
严格 data schema；只提取 catalog 可利用的少量锚点。玩具锚点是名称、品牌、系列、型号、条码与厂商；图书锚点是书名/副标题、
作者、出版社、ISBN、丛书与册号。每个非空锚点必须有字段 evidence，包含零基照片序号、`visible_text | visual_inference`、
0..1 置信度和可空短证据文本。未知或无法确认的值必须为 null/空数组，不得补全。完整资料字段不是该合同的成功标准。

adapter 根据通过校验的身份字段确定性构造 `lookupQuery`：玩具限名称/品牌/型号/条码，图书限 ISBN/书名/
作者/出版社。玩具名称或有效条码至少一项才可查询，品牌和型号只能缩小范围；标准长度的纯数字 GTIN
必须通过校验位，其他产品码仍受字符和长度约束。图书以清晰可见书名或有效 ISBN 任一作为最小查询
锚点；作者和出版社只能缩小范围。单张封面、裁剪封面或数字封面截图中的清晰书名必须形成带
`visible_text` evidence 的候选和 title-based query；无法确认具体版次只让 ISBN、出版社等字段保持为空，
不构成 insufficient。无足够查询锚点时 query 为 null。未通过校验的 ISBN 或 GTIN 不得形成可返回的身份
字段或精确查询种子，违反严格合同的 provider 输出会被拒绝。

上游 `insufficient` 只作为待校验输入，不是最终状态。adapter 完成字段/evidence/标识校验后，用
`validatedCandidates.length === 0` 确定性派生公开 `insufficient`；这使旧上游的
`insufficient=true + valid candidates` 保留可用候选，也把 `insufficient=false + zero candidates` 收敛为
信息不足。WebUI 再确认 `lookupQuery` 的 title/ISBN 或 name/barcode 与通过逐字段 evidence 校验后保留的
values 匹配，以至少一个这样的候选作为可用性事实并优先选择第一个有效候选；它兼容仍返回矛盾布尔的
旧服务，并分别提示“可见书名足以联网查找，具体版次需由联网候选补全并确认”或“未从照片中读到可用于
联网查找的书名或 ISBN”，区分真正无锚点与仅仅无法确认具体版本。

### Photo identity, catalog enrichment, and persistence stay separate

页面先显示“照片识别线索”及其照片证据/置信，不直接写入编辑表单。主动作由用户明确点击，并在按钮中
显示将使用的 catalog provider；只把经校验的文字/标识查询发给该 provider。不在照片 preview 成功时
静默级联，照片也不会被发送给 Open Library、Google Books 或 Qwen Web catalog。联网返回的候选单独
标识为“联网资料”，继续按既有来源合同显示、选择和预填完整档案。

图书候选只有带逐字段 evidence 的中文书名、没有带 evidence 且校验有效的 ISBN 时，如果 Qwen 图书服务
ready 且用户尚未在当前草稿中手工选择 provider，页面可确定性推荐 Qwen 中文联网补全。该推荐不静默
改动下方 selector；按钮显示“确认用 Qwen 中文联网补全 查找”之类包含 provider 的动作，用户点击后才把
selector 对齐到 Qwen 并发起唯一一次请求。Qwen 不可用、有有效 ISBN 或用户已经手工选择 provider 时不
应用该推荐；手工选择始终优先。

次动作“仅填入识别线索”只把有证据的身份锚点填入空字段；已有人工值只显示差异。catalog 候选也不直接保存，最终仍由
“保存玩具/保存图书”写入。因此信任链为 `photo evidence -> lookup seed -> catalog provenance -> human confirmation`。

D1.3A 不扩展 `fieldSources=user|catalog`。经用户采用但未被 catalog 取代的照片候选，在最终保存时视为
用户确认值；preview 中的照片证据不会被伪装成 catalog URL。D1.3B 若需要长期显示照片来源，将单独升级
schema 和媒体生命周期。

联网 catalog 候选的每个非空可采用字段都必须带 `fieldProvenance`，并引用同一候选携带的来源。引用缺失、
来源不存在或非空字段没有来源时拒绝整个候选，不能把网络补全值降格保存为 `user` 来源。

### General visual understanding is required for toys

Qwen OCR 适合封面、包装、版权页与标签，但无文字玩具需要视觉理解。首个 adapter 使用通用 Qwen 视觉
模型并要求严格结构化输出；prompt 禁止从背景人物、家庭环境或其他物品推断家庭事实。只拍普通积木且
没有可见品牌时，可以返回“积木/拼搭玩具”之类通用品类，但品牌、型号、安全结论必须为空。

## Failure handling

- 未配置/未批准 Qwen：状态显示不可用，preview 不外发；
- 未同意、MIME/magic/base64/数量/大小无效：请求在本地 400 拒绝；
- 超时、取消或 provider output 无效：表单不变、照片仍留在当前页面供明确重试；
- 分类与当前页签不符或 unknown：显示不匹配/信息不足，不自动切换页签；
- 多个物品：分别显示候选，用户只能选择一个候选应用，不能把多个物品字段拼成一条档案；
- lookup 超时、断网、无结果或结构无效：保留照片线索、当前表单和 provider 选择，允许明确重试、另选 provider 或只填线索/手工完成；
  不静默更换 provider，也不把照片推断升格为联网来源；
- Open Library 对中文 title-only 查询返回零候选：说明其中文译名/版本覆盖可能有限；Qwen ready 时可显示
  “改用 Qwen 中文联网补全再查一次”，也可提示 Google Books 或 ISBN，但只有用户再次点击才产生新请求。

## Privacy and operations

- 页面在按钮旁明确显示照片将发送到哪一家 provider/model/region 及 retention；
- 建议只拍物品和标签，避免人物、地址、快递单、房间全景；
- 日志只允许状态、provider ID、模型、耗时、图片数量/总字节和错误码，不记录图片、base64、文件名、识别
  字段、证据文本或家庭身份；
- provider 只接收服务端已移除 EXIF/GPS、XMP、IPTC、comment 与 PNG 文本元数据的瞬态副本；该净化不
  创建文件，也不等于 D1.3B 对未来持久主图的重编码/缩略图生命周期；
- preview 不进入 conversation、knowledge engine、RawDocument 持久层或离线归档。

## Alternatives

### Ask the photo model to complete the whole record

拒绝。几个拍摄视角不可能稳定提供年龄、玩法、能力维度、安全提示、出版版次、页数或内容主题等详情；这些应从带来源的
catalog 候选补全，照片阶段只负责找到检索锚点。

### Only run local OCR

拒绝作为完整方案。它可以提取包装文字和 ISBN，但不能理解无文字玩具或区分照片中的多个候选物品。

### Let the selected chat model inspect the image

拒绝。当前聊天 provider 合同是文字结构化生成，不同供应商的视觉能力不一致，且会把资料导入和会话配置
错误耦合。

### Save the original image in the toy/book JSON payload

拒绝。图片会放大每次 CAS 更新和解密成本，也无法形成独立缩略图、授权、删除与导出生命周期。D1.3B
若实施，将采用有界加密媒体附件和玩具/图书各自的关联。
