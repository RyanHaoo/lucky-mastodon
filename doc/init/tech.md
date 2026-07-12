# 长毛象抽奖 Bot 初版技术设计

## 文档定位

本文记录 MVP 的系统边界、主要组件、运行方式和技术决策，是后续 `speckit plan` 的输入基础。
它有意不定义数据库 schema、接口契约、任务 payload、加密算法或抽签实现细节。产品目标见
[prd.md](prd.md)，功能行为见 [spec.md](spec.md)。

## 技术目标与约束

- 以开源、社区开发和单机自部署为一等目标，不把特定云平台作为运行前提。
- 标准技术栈为 Docker、Next.js 16 App Router、独立 Node.js Worker 和 PostgreSQL。
- Mastodon 长连接使用 Masto.js；项目只在其外实现运行监督和数据可靠性边界，不自行实现
  WebSocket 协议解析、基础重连或重新订阅。
- Next.js 与 Worker 使用同一代码仓库、共享领域模块，并从同一应用镜像启动不同进程。
- 在低频流量下优先低运维、可观测、可恢复；单机 Docker Compose 是基准部署方式。
- Bot 账号固定在一个 Mastodon 实例；每个部署只运行一个 Bot，MVP 不处理部署间联邦。
- 保持领域逻辑与 Mastodon API 适配分离，为未来接入其它 Fediverse 平台预留边界。

## 系统组成

```txt
浏览器
  -> Next.js App Router
       -> Server Components / Server Actions
       -> Route Handlers（应用 API、Mastodon OAuth 回调）
       -> PostgreSQL
       -> Mastodon REST API
       -> drand
       -> LLM 服务（仅用户主动解析表单时）

Worker
  -> Masto.js -> Mastodon Streaming API notification WebSocket
  -> PostgreSQL 持久任务与活动状态
  -> Mastodon REST API / drand / LLM 服务
```

基准 Docker Compose 至少包含以下服务：

- `web`：运行 Next.js standalone Node.js server。
- `worker`：运行通知流监督器和持久任务执行器，与 `web` 使用同一应用镜像。
- `postgres`：运行 PostgreSQL，并使用持久 volume 保存数据。

生产部署还必须在 `web` 前终止 TLS，可使用部署者已有的反向代理，或在 Compose 中增加
Caddy、nginx 等代理。反向代理选型不是应用运行契约。

### Next.js 应用

Next.js 使用 App Router 和默认 Node.js runtime：

- Server Components 直接读取服务端数据，不从浏览器绕行内部 API。
- 面向网页的表单变更优先使用 Server Actions。
- Mastodon OAuth 回调、外部集成和需要稳定 HTTP 契约的接口使用 Route Handlers。
- 数据库连接、会话、第三方 token 和内部任务凭证只存在于服务端。

Next.js 请求进程不承担 Mastodon 长连接或活动后台推进。长连接不能依赖某次 HTTP 请求的
生命周期，后台任务也不能依赖 Server Action、Route Handler 或进程内 fire-and-forget 工作。

### Worker

Worker 是常驻 Node.js 进程，与 `web` 复用领域服务、数据库访问和 Mastodon 适配器，但使用
独立入口启动。MVP 可以在一个进程中并发运行通知流监督器和任务执行循环；模块边界必须允许
以后将二者分别扩容。

Worker 负责：

- 通过 Masto.js 建立和恢复 Bot 的 Mastodon notification 长连接，并由 Worker supervisor 监督。
- 持久化入站 notification，并创建后续领域任务。
- 领取到期任务，推进活动生命周期、候选冻结、随机源等待和结果通知。
- 执行重试、互斥、租约续期和失败记录。

同一 Bot 同时只应有一个活动的通知流消费者。Worker 使用 PostgreSQL advisory lock 或带租约的
leader 记录协调所有副本；即使短暂出现重复连接，notification ID 唯一约束也必须保证幂等。

## Mastodon 数据流

### 通知长连接

正常路径不周期轮询 notifications。Worker 使用
[Masto.js](https://github.com/neet/masto.js) 的 streaming client 建立 notification-only WebSocket：

```ts
import { createStreamingAPIClient } from "masto";

const streaming = createStreamingAPIClient({
  streamingApiUrl,
  accessToken: botUserToken,
  retry: maxAttemptsPerCycle,
});

const subscription = streaming.user.notification.subscribe();

for await (const event of subscription) {
  await persistInboundNotification(event);
}
```

Worker 优先从实例信息中的 `configuration.urls.streaming` 发现 streaming origin；若实例没有提供
独立地址，则使用常规实例地址和官方重定向语义。Masto.js 连接 `/api/v1/streaming` 并订阅
`user:notification`，不订阅完整 home timeline。Bot 用户 token 必须具有 `read:statuses` 和
`read:notifications` scope；token 使用 Mastodon 官方支持的 `Sec-WebSocket-Protocol` 传递，
不得使用会进入访问日志的 `access_token` URL query 参数。

### Masto.js 适配边界

Masto.js 负责：

- WebSocket 握手、Mastodon streaming envelope 解析和 notification 类型转换。
- notification-only 订阅。
- 连接关闭后的指数退避重连。
- 新连接建立后的自动重新订阅。
- 提供可关闭的 client 和异步事件迭代接口。

应用不得让领域逻辑直接依赖 Masto.js 类型。Mastodon 适配器在边界处把 library event 转换为项目
自己的入站 notification 数据结构，以便测试、升级或替换客户端。Masto.js 不访问 PostgreSQL，
也不负责 cursor、事件回放、任务创建、幂等或 Worker 选主。

收到事件后，流消费者只做解析、校验和持久化，不在连接读取循环中执行耗时业务：

1. 校验事件类型、notification ID、notification 类型和必要的 status 数据。
2. 仅接受 `mention` notification，按 notification ID 插入入站事件并去重。
3. 在同一持久化边界内记录处理位置并创建领域任务。
4. 由任务执行器异步发送创建通知或推进其它业务。

只有 notification 与后续任务都可靠写入 PostgreSQL 后，系统才能推进已处理位置。重复事件必须
安全返回已有结果，不能重复创建活动、重复计数或重复发嘟。

### 连接健康与重连

稳定长连接是受监督、可恢复的运行状态，而不是假设 TCP 永不关闭：

- Masto.js 负责单个 client 生命周期内的指数退避重连和重新订阅。
- 每个 client 只允许有限次数的连续重试；达到上限后，Worker supervisor 关闭该 client，按带
  jitter 且有最大延迟的策略启动下一轮连接，避免无限快速重试或无上限退避。
- Worker 记录连接建立时间、最近 ping/pong 或事件时间、连续失败次数和当前 streaming origin。
- 适配器通过 Masto.js 的自定义 WebSocket implementation hook 暴露 ping/pong；超过存活超时
  仍未收到 pong 时关闭 client，由正常恢复流程接管，避免半开连接永久挂起。
- 认证失败、scope 不足或实例明确不支持 streaming 时进入可见的阻塞状态并通知管理员，不能无限快速重试。
- Worker 应在连接前置检查和握手错误中区分永久错误与瞬时错误；401/403 不进入盲目重试，
  429 尊重 `Retry-After`，网络、5xx 和异常关闭才进入重连策略。
- 收到 `SIGTERM` 时停止领取新任务，通过 Masto.js `close()` 关闭长连接，并在宽限期内完成
  正在提交的数据库事务。

### 断线补偿与无缝接管

Streaming API 不提供持久事件重放，因此每次 Worker 启动或长连接重建都必须进行一次 REST
补偿读取。这不是常态轮询，而是断线恢复协议：

```txt
GET /api/v1/notifications?types[]=mention&since_id={last_persisted_notification_id}
```

为避免“补偿读取结束到新流建立之间”的竞态，恢复流程按以下顺序执行：

1. 建立新的 notification stream，将新到事件写入带恢复批次标记的 PostgreSQL 入站区，暂不派发。
2. 使用最后一个已持久化 notification ID 分页读取断线窗口。
3. 将补偿结果与恢复批次事件按 notification ID 合并、去重并完成持久化。
4. 恢复批次完整后按 notification ID 顺序派发，再切换到正常流式处理。

cursor 只有在对应 notification 和后续任务持久化成功后才能推进。若补偿分页中途失败，保留原
cursor 并重试，不得跳到最新事件。实例 notification policy 为 `drop` 时不会创建 notification，
这种事件无法通过 Streaming 或 REST 恢复。因此部署检查必须确认来自未关注账号、非 follower、
新账号和 private mention 的相关策略为 `accept`，不能把 `filter` 或补偿读取当作生产主路径。

### 其它 Mastodon API 访问

长连接只替代 Bot mention notification 的周期轮询。活动截止后的点星、转发、block 列表和目标
嘟文读取仍使用 Mastodon REST API 分页抓取；发嘟、OAuth 和 token 撤销也继续使用对应 REST
接口。这些请求通过统一 Mastodon 适配器执行，必须有超时、限速、重试和幂等保护。

## 持久化与异步任务

PostgreSQL 保存活动领域数据、身份关联、加密授权、审计信息、入站 notification、处理位置和
可恢复任务状态。任务表是工作真相来源，至少支持：

- 稳定任务 ID、任务类型和幂等键。
- `run_at`、优先级、尝试次数和最大尝试次数。
- 领取者、租约截止时间和心跳。
- 成功、可重试失败和终止失败状态。
- 最小必要错误摘要和人工重试入口。

任务执行器使用事务和行锁安全领取任务；进程崩溃后，超过租约的任务可被其它 Worker 重新领取。
PostgreSQL `LISTEN/NOTIFY` 可以作为新任务的低延迟唤醒信号，但不能代替持久任务表；Worker
还必须定期扫描到期任务，以恢复丢失的瞬时通知。

耗时操作拆为小型、幂等的持久任务，例如互动分页抓取、快照构建、随机源等待和通知发布。
任务必须从已保存状态继续，而非依赖进程内存、单个定时器或一次函数调用完整执行。

## 生命周期调度

Worker 根据任务表中的 `run_at` 推进活动，不依赖外部平台 Cron：

- 活动创建或编辑时写入截止任务；修改截止时间时以稳定幂等键更新或替换旧任务。
- 活动到期后，任务分段抓取互动和 block 信息，构建一次性候选快照。
- 候选快照冻结后写入可验证材料，并锁定未来的 drand 轮次。
- 等待随机源和结果通知都作为可重试任务执行。
- 结果一旦确定即不可重抽；发布失败只重试通知。

所有状态推进必须使用数据库事务、版本号或条件更新保护，避免多个 Worker 并发冻结、开奖或发嘟。

## 身份、授权与访问控制

应用登录态与活动授权分离：

- 普通登录用于识别发起者并访问管理页面，使用服务端会话和安全 Cookie。
- 创建活动时取得一次性的、仅绑定该活动的 Mastodon 授权；它不成为浏览器持有的登录凭证。
- Next.js 在服务端完成鉴权、授权判断和对 Mastodon 的高权限调用。
- 活动取消、开奖完成或冻结失败后，撤销并删除本次活动授权。

浏览器不得直接连接 PostgreSQL，也不得获得数据库密码、Mastodon 高权限 token、OAuth client
secret、会话签名密钥或内部任务凭证。公开详情数据与发起者管理数据必须经过不同的应用授权边界。

活动 token 必须使用独立应用密钥加密后保存。密钥只存在于运行环境；日志、任务 payload 和错误
信息不得包含明文 token 或完整 OAuth 回调敏感参数。具体会话格式、加密算法、密钥轮换和撤销
流程留给后续技术计划设计。

## 外部依赖

| 依赖 | 用途 | 失败原则 |
| --- | --- | --- |
| PostgreSQL | 领域数据、会话、入站事件、任务、游标与审计 | 写入失败时不推进 cursor 或状态；必须有备份和恢复流程。 |
| Masto.js | notification-only WebSocket 客户端与事件类型 | 固定版本；通过项目适配器隔离；库重连不能替代持久化补偿。 |
| Mastodon Streaming API | Bot notification 实时入口 | 由 Masto.js 连接；应用监督健康并执行断线补偿；认证或兼容问题必须可见。 |
| Mastodon REST API | OAuth、断线补偿、互动快照、block 读取与发嘟 | 可重试；长期失败将活动标记失败而不是猜测结果。 |
| drand | 公开随机值及验证材料 | 候选冻结后不更换名单；获取失败进入可重试状态。 |
| LLM 服务 | 用户主动的表单预填 | 只传目标嘟正文；失败不影响手动创建或开奖。 |

## 可验证开奖的技术约束

公开活动必须保存足以复核的不可变快照材料，并把随机轮次锁定在候选快照完成之后。抽取过程应
有版本化、确定性的公开规则，使相同候选快照和同一 drand 值能得到相同结果。

私密活动仍应在内部保存足够的结果依据以支持发起者查看，但不向公众暴露候选名单或随机验证材料。

## 可靠性与可观测性

- 所有外部写操作和任务处理要求幂等，避免重试造成重复发嘟或重复创建活动。
- 活动推进需要互斥保护，避免同一活动被并发冻结或开奖。
- 暴露 `web` 和 `worker` 的存活与就绪状态；长连接断开、补偿积压或租约停滞时 Worker 不应就绪。
- 记录状态变更、连接生命周期、补偿范围、外部请求失败、重试和管理员告警事件，但不记录凭证或不必要的完整候选 payload。
- 对单用户触发频率、全局 Bot 发嘟量和候选人数设服务端限制。
- 不做管理员面板；提供清晰的命令文档用于指导手动查看状态、重试失败任务、处理冻结失败及撤销单次授权。
- 基准自部署文档必须覆盖镜像升级、数据库迁移、备份、恢复、日志、TLS 和安全更新。

## 上线前验证重点

- 在目标 Mastodon 实例上验证 OAuth scope、自动 OAuth app 注册、streaming origin 发现、
  Masto.js notification-only WebSocket、subprotocol 鉴权、ping/pong、通知补偿分页、block 读取
  和各种 visibility 下的回复行为。
- 使用一个不被 Bot 关注、且最好也未关注 Bot 的测试账号，发布直接 mention Bot 的 `private`
  目标嘟文，验证其能通过长连接进入系统并完成 B/C/D 通知链路。
- 主动断开网络、重启 Worker，并在断线窗口发布多条 mention，确认 REST 补偿不会丢失或重复处理事件。
- 模拟无 pong 半开连接、Masto.js 重试耗尽、认证失败、连续 5xx、限速和 streaming origin 变化，
  验证 client 重建、监督、退避和告警。
- 验证多 Worker 竞争时的流消费者选主、任务租约和幂等，包括重复 notification、重复任务、
  外部 API 超时和发嘟失败。
- 对公开详情与管理接口进行授权测试，确认不会通过前端或应用 API 越权读取私密活动、授权材料或内部任务信息。
- 验证 drand 输入、候选快照摘要和抽取规则能独立复算。
- 从空白机器执行基准 Docker Compose 部署，并完成迁移、健康检查、备份和恢复演练。

## 延期的技术决策

- 数据库 schema、字段、索引、任务 payload 与具体数据库访问库。
- 应用镜像、Compose 文件、反向代理和健康检查的具体配置。
- 单次 token 的加密算法与密钥管理方案。
- 应用会话的签发、轮换、失效策略和 Cookie 配置。
- Worker 进程模型、Masto.js 固定版本、客户端适配器、WebSocket 健康监督、leader 租约与任务领取 SQL 的具体实现。
- 具体抽取算法、候选排序规范与验证页面实现。
- LLM 供应商、模型、限额、内容保留与异常降级策略。
- 多语言资源构建、发布流水线、监控服务和管理员告警通道。
