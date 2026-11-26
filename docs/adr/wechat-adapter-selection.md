# ADR: WeChat adapter selection

> 状态：已废弃（superseded by ADR-0003，2026-11-26）

- Status: blocked — external account capability verification required
- Last reviewed: 2026-08-14
- Owner: unassigned
- Revisit when: the family provides the official WeChat account/application type and its current API permissions

## Current decision

Only the synthetic mock channel is permitted. Real inbound credentials and outbound sending remain disabled. Unofficial personal-WeChat automation, account hooking, desktop control, and protocol emulation are prohibited.

## Evidence required before selecting an official adapter

- Official account/application type and verified ownership
- Supported one-to-one inbound message kinds
- Callback signature/encryption requirements and acknowledgement deadline
- Passive/async reply behavior and active message window
- Media download/upload limits and delivery receipts
- Production/test environment separation
- Current platform documentation URL and verification date
- A synthetic callback/reply smoke test with failure codes recorded

Until every applicable item is verified, production readiness must report `WECHAT_PRODUCTION_NOT_VERIFIED`.
