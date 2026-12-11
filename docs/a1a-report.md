# A1a 本地事件门禁验收报告

在指定分支 `codex/a1a-event-gate` 上，从验收方提交 `e98d84a3f5c7b352764717f08d1ec2255c9c65fe` 开始开发。2026-12-11 在 macOS、Node 24.24.0、SQLite 3.54.1 上完成本地实测。**独立测试 33/33 通过，包含补充测试的禁网运行 47/47 通过**。两次运行均退出 0，无跳过或取消。[Issue #3](https://github.com/tianpeiyan/Devloop/issues/3)

## 验收结果

| 合同项 | 可核查的结果 |
| --- | --- |
| A1a-01 | 签名匹配的候选事件先写入 SQLite。`receive` 后发送次数为 0，`flush` 仅交给模拟下游 `id`、`type`、`subject`、`link` 四个字段。 |
| A1a-02 | 对收到的 Buffer 执行字节数检查与 HMAC-SHA256 校验，再解码 UTF-8 和解析 JSON。独立测试验证缺失或错误签名、正文改动、超限和坏 JSON 均被拒绝。 |
| A1a-03 | 仅配置仓库的 `issues.labeled` / `ready` 进入授权核查。其他仓库、fork、PR、打开 Issue、其他标签和无效编号均未触发派发。 |
| A1a-04 | 独立测试的 19 种权威状态或审批不匹配情形均未派发。补测覆盖历史事件 ID 缺失、日期无效、亚毫秒先后与等价时区。 |
| A1a-05 | 相同 delivery、不同 delivery、补查和两个 SQLite 连接并发均保留单个任务。正常租约内两个 flush 同时执行仅发送一次。 |
| A1a-06 | 重启可取回队列。读取失败后可重试。模拟下游已接收但确认丢失时，发送两次使用同一 ID，下游有效接收一次。子进程退出测试分别覆盖发送前及接收后、本地确认前。 |
| A1a-07 | 漏投由 `listReady` 补查。派发前重新读取 Issue 和审批。撤销审批、移除 ready 或改动正文均阻止发送。一次临时读取失败不会挡住同批其他已授权任务。 |
| A1a-08 | 重加标签不会重复执行已确认的版本。新批准版本及其有效标签事件产生新 ID。同一 revision 重用但改动正文摘要、基线、分支或批准时间，均被拒绝。 |
| A1a-09 | 测试仅使用本地合成适配器、临时 SQLite 和 Node 子进程。禁网实测通过。配置示例仅含虚构数据。SQLite 主文件、WAL、SHM、本地配置及 `.env` 均命中仓库忽略规则。PR 提供原始输出和对应提交的 GitHub Actions 检查。 |

## 复核命令

编码前执行首条命令，Node 以 `ERR_MODULE_NOT_FOUND` 退出 1，缺少合同指定的实现模块。完成开发后，第一条执行独立测试。第二条与固定 CI 使用同一测试入口。第三条是 macOS 上对子进程也生效的禁网实测。

```sh
node --test tests/a1a-event-gate.test.mjs
node --test tests/*.test.mjs
sandbox-exec -p '(version 1)(allow default)(deny network*)' "$(command -v node)" --test tests/*.test.mjs
```

逐字节复核命令退出 0。三个 SHA-256 按下列文件顺序列出。

```sh
git diff --exit-code e98d84a3f5c7b352764717f08d1ec2255c9c65fe HEAD -- docs/acceptance/a1a.md tests/a1a-event-gate.test.mjs .github/workflows/check.yml
shasum -a 256 docs/acceptance/a1a.md tests/a1a-event-gate.test.mjs .github/workflows/check.yml
```

```text
33802c55900b05874bb453d89fe3724ac58352ae506df200e1ade6d040e6d99f  docs/acceptance/a1a.md
e6a6d9f322b06419d4f6764ad4724ee80187caa8d00214d3a7c243d0f2a837f6  tests/a1a-event-gate.test.mjs
f9382a2fcfd6f75c34e1accf24883a49b6605a600f11147d1cdef362c85dec24  .github/workflows/check.yml
```

## 持久化与恢复

同一 SQLite 事务写入 delivery 摘要与 outbox 行。任务 ID 绑定仓库、Issue、审批 revision，另存正文摘要、基线、分支和批准时间的组合摘要。一个审批版本的内容一经入队便固定。`receive` 与 `reconcile` 共用授权判定，`flush` 在发送前再次检查同一任务和审批内容。

发送者以条件更新领取 60 秒租约。等待权威数据期间若租约被其他实例接管，旧实例失去发送资格。发送成功后只有当前持有者可以确认本地记录。确定失去授权的行转为暂停，已确认的行保留用于去重。暂时错误保留重试资格，批处理向调用方报告错误。

若发送已生效但本地未记账，或者发送持续时间超过租约，恢复时可能重发。A1b 的 Autoloop 适配器需要保持稳定的 source 和事件 ID，让下游按二者去重。子进程中断用例真实退出进程，接替者在测试时钟越过租约后恢复发送。下游使用磁盘回执，两个中断点均只产生一个有效回执。

## A1b 接线约定

- 从可信本地配置构造 `createGate({ dbPath, config, github, emit })`，将 SQLite 放在预先创建的账号私有目录。配置示例接受调用方提供的测试 secret，并演示一条预先固定的审批记录。[配置示例](../examples/a1a/config.example.mjs)
- HTTP 层只路由指定 Webhook 路径的 POST。流式累计实际收到的字节，超过 `maxBodyBytes` 立即返回 413。将小写单值头和原始 Buffer 传入 `receive`，验证签名后才解析 JSON。对 `queued`、`duplicate`、`ignored` 返回 2xx，对 `rejected` 返回 4xx。适配器或存储抛错时返回 5xx 并安排补查。[GitHub 签名验证](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
- `getTask` 应从权威 API 获取当前 Issue、作者 ID、标签和已确认的验收基线。按完整的 ready 加标与撤标历史确定最近有效事件、操作者 ID 和时间。`getApproval` 应读取独立受控记录，由可信控制面准备和发布。启动和低频对账调用 `reconcile()`，收到候选并持久化后由调度方调用 `flush()`，故障时退避重试，退出时等待 `close()`。
- 发送前的核查与外部接收之间仍有状态变化窗口。若开发者和批准者共用一个可改审批来源的 GitHub 账号，按账号 ID 筛选无法隔离这两种权限。A1b/A2 应核实审批来源的写权限。真实 HTTPS 投递、GitHub 历史查询和 Autoloop command 探针联调属于 A1b。
