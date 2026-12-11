# Devloop

基于独立安装的 Agent Autoloop 与本机 Codex CLI 的自动化软件开发工作流。

## V1 目标

由 ChatGPT 确认需求、制定独立验收合同与测试并发布已授权的 GitHub Issue；Devloop 自动协调 Codex Developer、CI、独立 Codex Verifier、修复与证据回传；最终由 ChatGPT 审核并按人授权合并。无需人传递执行信息。

## 阶段

| 阶段 | 交付目标 |
| --- | --- |
| A0 | 本机依赖、后台调度、两个独立会话、会话续接与权限的实测 |
| A1 | GitHub Webhook、可信任务授权、幂等与启动/低频补偿 |
| A2 | Developer Skill、独立工作目录、任务分支、自动 PR |
| A3 | CI 状态及失败证据自动反馈、受限修复 |
| A4 | Verifier Skill、独立验收、绑定提交的结构化报告 |
| A5 | 完整闭环、异常恢复、安全与真实任务验收 |
| A6 | 多项目配置与持续评估 |

## V1 边界

- 本机 Mac；复用 Autoloop，不 vendoring、不 fork 内核。A0 验证上游正式版 v1.12.4（dc86ac9c02c0b33ece18e100451d136d57403bd6），实际安装版本须记录并核对。
- 仅使用已登录的 Codex CLI；Developer 和 Verifier 是独立会话，模型、推理强度通过可信本地配置控制。无额外 API 付费依赖。
- Webhook 为主，启动补查及低频轮询兜底；仅明确授权、准备完整的任务允许自动执行。
- V1 单任务，修复初期上限三轮；不自动合并、部署，不接入真实业务数据。
- GitHub 为共享工作区，CI 为确定性门禁；模型不能自行降低验收标准。调度、权限、状态流转由程序控制。
- 公共仓库仅允许代码、脱敏报告、虚构数据与配置示例。实际凭据、Webhook secret、Autoloop 私有状态和本机原始日志不得提交。

上游：[Agent Autoloop](https://github.com/KKKKhazix/agent-autoloop) · [安装文档](https://github.com/KKKKhazix/agent-autoloop/blob/v1.12.4/INSTALL.md)
