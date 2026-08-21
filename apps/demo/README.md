# Local synthetic MVP walkthrough

`apps/demo` 是一个仅供本机产品功能走查的 M0 合成体验台。它不是管理中心，也不是可部署的第四个生产进程。

## 安全边界

- 只有 `NODE_ENV=development` 且显式设置 `PA_LOCAL_DEMO=true` 时才允许启动。
- 监听地址固定为 `127.0.0.1`；不支持 `0.0.0.0`、局域网或公网暴露。
- 只组合固定合成身份、内存 `TrustedTextRuntime`、deterministic Mock generation provider 和 Mock channel。
- 不连接真实微信、外部模型或阿里云、PostgreSQL、Redis、对象存储和 production worker。
- 普通健康回答、主动消息、语音、OCR、网络检索及真实外发保持关闭。
- 消息、记录、审核候选、撤权和投递观察只存在当前进程内；重置或重启即清空。

体验过程中不得输入任何真实家庭、儿童、身份、健康或医疗资料。

## 启动

在仓库根目录使用固定的 Node.js 版本并运行：

```bash
nvm use
npm ci
npm run demo
```

打开 `http://127.0.0.1:3210`。按 `Ctrl+C` 停止进程。

`npm run demo` 会为该进程显式设置安全的本地开关。底层 `start:demo` 不会自动启用体验台；直接使用它时必须显式提供相同门禁：

```bash
NODE_ENV=development PA_LOCAL_DEMO=true PORT=3210 npm run start:demo
```

完整验收步骤及结果口径见 [`docs/runbooks/local-synthetic-mvp-demo.md`](../../docs/runbooks/local-synthetic-mvp-demo.md)。

## 证据边界

体验台只说明现有 M0 内存行为可以被人工走查。它不证明数据持久化、完整 HTTP 微信回调、PostgreSQL/Redis 恢复、整服务重启、官方渠道、云 provider、管理中心或真实家庭数据发布条件，因此不得据此勾选 OpenSpec 5.8 或 12.x。
