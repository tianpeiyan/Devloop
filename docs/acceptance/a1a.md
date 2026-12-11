# A1a 独立验收合同：事件授权、幂等与可靠交接

## 目标
A1 分为 A1a 本地事件门禁/可靠交接与 A1b 真实 GitHub Webhook 及 Autoloop 联调。A1a 使用合成事件与模拟 GitHub/Autoloop 端点，建设确定性逻辑，不开放公网，不启动真实开发 Agent。A1b 才验证真实投递、接收、恢复、实际调度到无副作用的 command 探针。

A0 报告选择了公网中继与持久队列，但单 Mac 的 V1 不必立即建设独立云服务。优先验证仅暴露 Webhook 路径的固定 HTTPS 入口 + 本机持久化 + 启动补查/低频对账；若入口在休眠时的可达性或补偿不足，再选持久中继。实际入口、账号、域名、费用与安全授权须在 A1b 确认，A1a 不依赖任何云服务。

## 职责与信任边界
- GitHub Webhook 是唤醒信号，不是开发指令。校验原始请求字节上的 HMAC-SHA256、限制请求大小、验证格式与仓库 ID；仅 issues.labeled 且标签为 ready 是候选信号。拒绝 fork/其他仓库、PR 或不支持的事件；不拼接外部正文为指令。
- 执行前通过可信 GitHub API 核实当前 open Issue、可信创建者、ready 标签、最近一次有效 ready 标签事件及可信操作者、已确认的验收基线。不能仅信 webhook sender 或当前 label。
- 以可信控制面提供的审批记录绑定仓库 ID、Issue、批准版本 revision、完整正文 SHA-256、验收基线提交、任务分支、最早批准时间。记录来自本地受控配置或受信任的 main 发布流程，不来自 Issue/PR/事件正文。ChatGPT 负责准备审批记录，用户不重复传话。ready 是批准后才打的最终触发标记；正文或基线不一致必须重新批准，不自动接受新正文。同一个批准版本不能因重复加标签、重启而自动执行第二次；明确的新版本重新批准才能重新进入门禁。初期只登记 Devloop 测试任务，真实业务仓库不启用。
- 开发角色与批准者若共享同一个 GitHub 登录，账号权限仍非强隔离；A1b/A2 前核实可信控制面与开发进程的独立写权限或记录其残余风险。不得声称已实现密码学角色隔离。
- 使用持久化去重和待派发 outbox（可用 Node 内置 SQLite），先持久化任务再发送；同一批准版本稳定事件 ID。下游 Autoloop 按 source+event ID 去重。网络超时可能造成重发，不声称跨系统 exactly-once；确保只有一个有效调度。恢复/对账使用同一门禁；发送前再次核对授权，已撤销/变化的任务不派发。临时 API 错误不能标为已消费。
- 不修改 Autoloop 内核、不提交真实凭据、不执行外部数据中的命令、禁止自行合并。

## 最小可测试接口（Node 24，ESM）
模块 `src/github/event-gate.mjs` 导出 `createGate({dbPath, config, github, emit})`（同步或异步均可）。实例提供异步或同步 `receive({headers,rawBody})`、`reconcile()`、`flush()`、`close()`。内部实现、数据库结构、日志均自由。

- config: { repositoryId, repository, secret, trustedAuthorIds, trustedActorIds, maxBodyBytes }。
- github（受控适配器）：getTask(issueNumber) 返回 {repositoryId, repository, number, state, isPullRequest, authorId, body, labels, readyEvent:{id,actorId,action,createdAt}, baseline:{sha,branch,verified}} 或 null；readyEvent 必须由实际 GitHub 标签历史查询得到。getApproval(issueNumber) 返回可信批准记录 {repositoryId, issueNumber, revision, bodySha256, baselineSha, branch, notBefore} 或 null；listReady() 返回候选 Issue 编号数组。真实 API 适配在 A1b 对接，A1a 测试注入适配器。
- rawBody 为 Buffer；headers 为小写键的对象。receive 返回 {status: "queued"|"duplicate"|"ignored"|"rejected"}；坏签名、超限、坏 JSON 返回 rejected；无关事件/当前不满足授权为 ignored；依赖暂时出错须 reject 或抛出异常以便重试，不吞成成功。不应因一次未授权而永久跳过后来获得授权的不同 delivery 或 reconciliation。
- reconcile() 调用 listReady 并用同一门禁重新核对候选。flush() 读取持久化待派发任务并重新核对，emit(event) 只传受控字段 {id,type:"development.ready",subject:"owner/repo#number",link:"https://github.com/owner/repo/issues/number"}；id 为 "devloop:<repositoryId>:<issueNumber>:<revision>"。emit resolve 代表下游确认（包括已见同一 ID）；reject 表示未确认，保留待派发。flush 不得执行模型调用。close 释放资源。
- 不要求 HTTP 框架；应提供可接入 HTTP 的说明与配置示例。A1b 才包装真实 HTTP 服务/转发与鉴权接线。签名验证可复用可信库或原生 crypto timingSafeEqual，禁止直接字符串等值比较签名。
- 持久化仅限本地隔离 DB，重启恢复不依赖内存。测试不得调用真实 GitHub、真实模型或网络。

## 先行验收
`tests/a1a-event-gate.test.mjs` 固定为验收方预写测试，测试内容不得修改、删除、跳过或以测试专用实现通过。执行 `node --test tests/a1a-event-gate.test.mjs`。

| 编号 | 结果 |
| --- | --- |
| A1a-01 | 正确验签、筛选、创建一个无外部正文的可派发事件 |
| A1a-02 | 缺失/错误签名、原始字节篡改、超限及无效 JSON 均拒绝 |
| A1a-03 | 无关标签/创建/其他仓库/PR 等不触发 |
| A1a-04 | 当前状态、作者/操作者、批准记录、正文/基线、时间不符 fail closed |
| A1a-05 | 重复 delivery、同任务不同 delivery、轮询/并发不重复有效调度 |
| A1a-06 | 重启后保留 outbox；暂时错误后安全重试；下游已接受但回执丢失时同 ID 重发 |
| A1a-07 | 漏投可经 reconcile 补足；撤销授权或改正文后等待派发任务不得发出 |
| A1a-08 | 新批准版本有新稳定 ID；旧版不因重复打标签而自动重跑 |
| A1a-09 | 执行无真实网络/模型调用的测试；CI 执行测试；审查日志/配置、数据文件与秘密不入库 |

执行者补充并发、崩溃窗口、安全边界等自测，提供 PR 测试原始结果。若发现固定契约错误，提交具体反例给验收方，不自行修改。A1a 完成仅代表本地门禁通过，不能宣称 Webhook 已接通或 A1 全部完成。
