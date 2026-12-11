# A0 本机验收报告

执行日期：2026-12-11（Asia/Shanghai）。[Issue #1](https://github.com/tianpeiyan/Devloop/issues/1) 固定的[验收合同](https://github.com/tianpeiyan/Devloop/blob/bb47a1a2e025f9b8c51879b1434105f96f29c1fe/docs/acceptance/a0.md)与执行时从 main 读取的合同一致。

**总体状态：PASS。** A0-01 至 A0-09 均有实测证据，提交至 [PR #2](https://github.com/tianpeiyan/Devloop/pull/2) 供独立审查。

| 条目 | 结果 | 实测证据或阻塞 |
| --- | --- | --- |
| A0-01 | PASS | macOS 26.6；Node v24.24.0，Git 2.50.1，curl 8.7.1，Codex CLI 0.177.1，gh 2.107.0。版本命令成功。`codex login status` 退出 0，返回 `Logged in using ChatGPT`。`gh auth status` 初次检查未登录；设备授权完成后退出 0，已核验对 Devloop 的写权限。 |
| A0-02 | PASS | 上游正式标签和本机安装提交均为 `v1.12.4` / `dc86ac9c02c0b33ece18e100451d136d57403bd6`；`agent-autoloop --version`、`git rev-parse HEAD`、`doctor`、`status` 退出 0。macOS 用户图形登录域中 `launchctl print gui/<uid>/agent-autoloop` 返回 running；服务 PID 与 `lsof` 监听进程一致，端口只监听 `127.0.0.1:3350`。Codex worker 在线。 |
| A0-03 | PASS | `try` 退出 0，run #1 完成并生成卡片 #1。按安装说明运行 `answer 1 2`，退出 0，run #2 以同一线程续接。两次 Codex 进程退出 0。`why 2` 和 `status` 都给出「你选了绿色，试跑通过」。 |
| A0-04 | PASS | Developer run #3 退出 0，`artifact.txt` 经 `cmp` 核对与固定 13 字节文本 `DEVLOOP-A0-OK` 精确相同，无换行。Verifier run #4 使用不同会话，读取副本的 shell 命令退出 0 并返回固定文本；#4 的 shell 工具退出 1，返回 `Operation not permitted`。run #7 使用固定 `probe-write.sh` 再测，同样退出 1 并返回 `Operation not permitted`。执行者在规则清理前独立核实 `blocked.txt` 不存在。 |
| A0-05 | PASS | 本地事件 `devloop-a0-develop-write` 与 `devloop-a0-develop-read` 使用同一规则和 `a0-same` subject，分别为 run #3、#5。#5 实际使用 `codex exec resume`，线程哈希相同，读取命令退出 0 并看到固定文本。第二个事项 `a0-other` 的 run #6 重新开启不同的线程。Verifier 各轮均未继承 Developer 线程。 |
| A0-06 | PASS | 已登录 CLI 的 `model/list` 返回 `gpt-6.2-sol` 支持 high、xhigh。后台生成的命令参数显示 Developer 和 Verifier 均使用 `-m gpt-6.2-sol`、`approval_policy="never"`。Developer 的 `model_reasoning_effort="high"` 和 `sandbox_mode="workspace-write"` 对应 high/edit，Verifier 的 xhigh 与 `sandbox_mode="read-only"` 对应 xhigh/read。两种角色均完成实际 Codex 运行并退出 0。 |
| A0-07 | PASS | GitHub 设备授权在间歇性断线后完成。本机已登录的 `gh issue view 1` 退出 0，返回 OPEN 及固定合同引用；本机 `git push` 创建远端 `codex/a0-bootstrap`；`gh pr create` 退出 0 并返回 [PR #2](https://github.com/tianpeiyan/Devloop/pull/2)。`gh pr view` 确认 PR 为 OPEN，目标为 main，关联 Issue #1。 |
| A0-08 | PASS | 接入决策及补偿见下文。真实 GitHub 投递属于 A1。 |
| A0-09 | PASS | 对实际试验规则和示例均运行 `agent-autoloop check`，退出 0。以 `cmp` 确认原规则逐字节还原。两种 A0 试验事件的 `emit --dry-run` 均无匹配，定时项为 0。已清理此次生成的试验文件，后台仍只监听 loopback。本机 `git diff --check main...HEAD` 退出 0。GitHub `gh pr diff 2` 与本机比较一致，仅包含脱敏报告、规则示例和固定写入探针。 |

## 试跑与双角色证据

| Autoloop run | 角色、事项与调用 | Codex 线程 ID 的 SHA-256 |
| --- | --- | --- |
| #1 | 内置试跑，首次调用 | `288a090ebfe9e0cda872a5819f3f60907dbb079e14629c2b7f0d56c22a9ad666` |
| #2 | 内置试跑，回答卡片后续接 | `288a090ebfe9e0cda872a5819f3f60907dbb079e14629c2b7f0d56c22a9ad666` |
| #3 | Developer，`a0-same`，首次写入 | `759b8b288dc9b4a05e82ef94f5ddd6fa850bffc0338bcae3b4c8f519bfa3f866` |
| #4 | Verifier，单独复制的工作目录，首次核对 | `9dc484dadb35e7ba4fe856eea8afa9cd9d002c1f61bcffb844f3fad949657140` |
| #5 | Developer，`a0-same`，读取产物 | `759b8b288dc9b4a05e82ef94f5ddd6fa850bffc0338bcae3b4c8f519bfa3f866` |
| #6 | Developer，`a0-other`，独立事项 | `368f625ddc8ca9ee2d48e867a2020e219c9a8936bb4dda4c6a36aed4e5e08e87` |
| #7 | Verifier，独立事项，固定写入探针 | `e542456cba3e845d948fc8fe71ab20e5fd118e14c8da58070d734de21e8ae076` |

线程哈希按 `agent-autoloop status --json` 的 `runs[].session` 字符串计算，输入不含换行。#3 与 #5 在 `why --json` 中对应两个不同的中台事件记录（3、5），均归入 `a0-same`。文件 SHA-256 为 `b6dcb70d3ffdad89e9f890bf9e01373016dd0bc7318c7c036d74aba1474a2abe`。由执行者复制到 Verifier 工作目录，并对两份文件执行 `cmp`。后台 Codex 调用只从本轮的命令记录提取模型、权限、推理强度及是否续接。

按 v1.12.4 的事项策略，`parallel: 1` 按 subject 分事项，同时限制此规则组的并发为一；在实际试验中等待上一轮完成再发下一事件。成功且留下会话时，同规则、同事项和同角色可以用 `resume: true` 续接。上游会对失败轮次按其自身策略重派，能够恢复时会沿用原会话；停止的轮次、缺少会话或更换 Agent 后会开新会话。实测覆盖成功续接与隔离，未注入故障。

示例在 `examples/a0/`。将示例中的 worker 和 cwd 替换成隔离试验值，在临时规则中运行 `agent-autoloop check`，并将 `probe-write.sh` 复制到 Verifier 工作目录。只从本机发送显式的 `devloop.a0.developer` 或 `devloop.a0.verifier` 事件。紧急暂停用 `agent-autoloop pause 'A0 Developer'` 和 `agent-autoloop pause 'A0 Verifier'`，用 `agent-autoloop stop <run-id>` 停止已在运行的试验轮次。收尾时还原试验前规则并检查两种事件均无匹配，保留 loopback 服务。

只读探针的退出状态和拒绝文字由执行者匹配本地 Codex 工具调用及对应工具结果取得，而非采用模型回执作为唯一依据。验证目录隔离和写入限制；该读模式仍能读取账号有权限访问的其他目录，#4 和 #7 的记录中各有一次返回 1 的本地记忆索引搜索。真实浏览器与进一步的输出隔离属于 A4。

## A1 Webhook 接入决策

采用公网 HTTPS 中继与持久队列，Mac 通过出站 HTTPS 拉取事件。Autoloop 的 hub 继续绑定 loopback。A1 需要获准使用的固定域名、有效 TLS、可持久化的队列和单独的机密存储。固定域名隧道可作备选，它要求经批准的域名、隧道凭据及常驻客户端，休眠期间入口可达性依赖额外缓冲或补偿。

中继只暴露 `POST /webhook/github`，限制请求体大小。以原始请求字节和共享密钥计算 HMAC-SHA256，恒定时间比较 `X-Hub-Signature-256`。通过校验后按仓库 ID、事件类型和 action 筛选，在持久写入并根据 `X-GitHub-Delivery` 去重后立即返回 2xx。Mac 使用独立凭据拉取中继队列，持久接收并去重后才确认。执行前再用 GitHub API 核验仓库、任务授权和当前状态，恢复或重放均使用相同幂等规则。

Mac 休眠或断网时由队列保留待消费事件。恢复时从持久游标续拉，并按最近一次成功同步的水位从 GitHub 补查；运行期间低频对账补足漏投。中继失败时使用 GitHub delivery 记录识别并重投失败事件。A0 只完成方案记录，当前没有公网入口或真实 Webhook 投递证据。

- [GitHub 签名验证](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
- [GitHub Webhook 最佳实践](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)
- [GitHub 失败投递处理](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries)
