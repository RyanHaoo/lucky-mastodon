# 长毛象抽奖 Bot 初版技术设计

## 文档定位

本文记录 MVP 的系统边界、主要组件、运行方式和技术决策，是后续 `speckit plan` 的输入基础。它有意不定义数据库 schema、接口契约、任务 payload、加密算法或抽签实现细节。产品目标见 [prd.md](prd.md)，功能行为见 [spec.md](spec.md)。

## 技术目标与约束

- 在低频流量下优先低运维、可观测、可恢复。
- 尽量把业务请求、状态和调度放在 Supabase，不维护常驻 VPS。
- Netlify 只提供静态前端托管，不充当 API 代理或后台任务平台。
- Bot 账号固定在一个 Mastodon 实例；MVP 不处理多 Bot 实例部署。
- 保持领域逻辑与 Mastodon API 适配分离，为未来接入其它 Fediverse 平台预留边界。

## 系统组成

```txt
浏览器
  -> Netlify 静态前端
  -> Supabase Edge Functions
       -> Supabase Postgres / 持久化任务队列
       -> Mastodon API（OAuth、通知、互动读取、发嘟）
       -> drand（公开随机源）
       -> LLM 服务（仅用户主动解析表单时）

Supabase Cron + pg_net
  -> 周期调用 Edge Function tick
```

### 前端

Netlify 托管单页或静态前端产物。浏览器直接调用 Supabase Edge Functions；不引入 Supabase 自定义域名，也不通过 Netlify 反向代理。前端负责表单、i18n、浏览器时区读取和展示，不直接访问活动底层数据或第三方凭证。

### 应用 API 与领域服务

Supabase Edge Functions 承担业务 API、Mastodon OAuth 回调、活动生命周期推进和外部 API 调用。领域服务负责活动状态、资格计算、快照冻结、通知和可验证开奖；Mastodon 相关请求通过独立适配边界实现。

### 持久化与异步工作

Supabase Postgres 保存活动领域数据、身份关联、审计信息、游标和可恢复的工作状态。耗时或可能重试的操作拆为小型、幂等的持久任务，例如互动分页抓取、快照构建、随机源等待和通知发布。任务必须可从已保存状态继续，而非依赖单个函数进程或内存定时器。

实现阶段再决定使用 Supabase Queues、专用 job 表或两者组合；无论选型，任务调度、重试、互斥和失败可见性是必须满足的行为约束。

## 消息入口与轮询

MVP 不使用 VPS streaming 长连接、Healthchecks 降级链路或 Mastodon Push API。前两者增加常驻服务运维；Push API 需要处理订阅生命周期及 Web Push 加解密，超过 MVP 的复杂度预算。

Bot 无需关注发起者即可接收被直接 mention 的 `private` 目标嘟文。该行为依赖 Mastodon 对被 mention 用户的投递语义；但 notification 是否生成仍受 Bot 账号自身的通知策略控制。

### 双相轮询

Supabase Cron 每分钟通过 `pg_net` 触发一次 `tick` Edge Function：

1. `tick` 立即拉取 Bot 的 Mastodon mention 通知。
2. `tick` 使用后台任务在约 30 秒后进行第二次拉取。
3. 两次结果都持久化为入站事件，并按 Mastodon notification ID 去重。

正常调度且 Mastodon API 可用时，此设计的 mention 发现延迟目标为平均约 15 秒、最坏约 30 秒。Cron 调度抖动、网络错误和 Mastodon API 延迟不计入该目标，且应通过监控和重试单独处理。

轮询使用游标只读取新通知，并且只接收 mention 类型。游标只有在相应批次持久化成功后才推进，避免故障时丢失通知。重复事件与重复提及同一目标嘟文必须幂等处理。

### Bot 通知策略前置条件

Bot 账号必须接受来自未关注账号和非自身 follower 的 mention；否则发起者即使明确 `@bot`，通知也可能不会进入轮询。部署时应检查 Bot 的 notification policy，并对会影响合法活动发起者的规则设为 `accept`，至少包括来自未关注账号、非 follower 与新账号的通知。

若目标实例支持 Mastodon 4.3 引入的 notification policy API，部署检查可以自动化。`filter` 的通知可在诊断或兼容路径中通过 `include_filtered=true` 读取；`drop` 不会创建 notification 对象，无法由轮询补回。因此生产主路径不得依赖 `include_filtered` 来弥补错误的策略配置。

## 生命周期调度

`tick` 除了收取通知，还负责查找到期活动、领取到期任务和推进重试。所有推进以持久状态为真相来源。

- 活动到期后，任务分段抓取互动和 block 信息，构建一次性候选快照。
- 候选快照一旦冻结，即写入可验证材料并锁定未来的 drand 轮次。
- 等待随机源与结果通知都作为可重试任务执行。
- 结果一旦确定即不可重抽；发布失败只重试通知。

实现阶段应验证 Edge Function 后台任务的运行时上限、Cron 实际触发抖动和单次 tick 的并发控制。超过运行时限制的工作必须继续拆分为短任务，不能依赖后台任务长时间占用函数实例。

## 身份、授权与访问控制

应用登录态与活动授权分离：

- 普通登录仅用于识别发起者并访问管理页面。
- 创建活动时取得一次性的、仅绑定该活动的 Mastodon 授权；它不成为浏览器持有的登录凭证。
- 前端请求携带短期应用登录 token，Edge Functions 在服务端执行鉴权和对 Mastodon 的高权限调用。
- 活动取消、开奖完成或冻结失败后，撤销并删除该活动授权。

浏览器不得获得 service-role 密钥、Mastodon 高权限 token、OAuth client secret 或内部任务凭证。对外可访问的数据必须有最小权限控制；公开详情数据与发起者管理数据必须走不同的访问边界。具体 RLS、token 格式、密钥保护和撤销流程留给后续技术计划单独设计。

## 外部依赖

| 依赖 | 用途 | 失败原则 |
| --- | --- | --- |
| Mastodon API | OAuth、Bot 通知、互动快照、block 读取、发嘟 | 不丢 cursor；可重试；长期失败将活动标记失败而不是猜测结果。 |
| drand | 公开随机值及验证材料 | 候选冻结后不更换名单；获取失败进入可重试状态。 |
| LLM 服务 | 用户主动的表单预填 | 只传目标嘟正文；失败不影响手动创建或开奖。 |
| Netlify | 静态前端分发 | 不承载业务 API、OAuth 回调或任务执行。 |

## 可验证开奖的技术约束

公开活动必须保存足以复核的不可变快照材料，并把随机轮次锁定在候选快照完成之后。抽取过程应有版本化、确定性的公开规则，使相同候选快照和同一 drand 值能得到相同结果。

私密活动仍应在内部保存足够的结果依据以支持发起者查看，但不向公众暴露候选名单或随机验证材料。

## 可靠性与可观测性

- 所有外部写操作和任务处理要求幂等，避免重试造成重复发嘟或重复创建活动。
- 活动推进需要互斥保护，避免同一活动被并发冻结或开奖。
- 记录状态变更、外部请求失败、重试和管理员告警事件，但不记录 access token、完整 OAuth 回调敏感参数或不必要的全量候选 payload。
- 对单用户触发频率、全局 Bot 发嘟量和候选人数设服务端限制。
- 不做管理员面板；提供清晰的代码文档和人工运行入口，用于查看状态、重试失败通知、处理冻结失败及撤销单次授权。

## 上线前验证重点

- 在目标 Mastodon 实例上验证 OAuth scope、自动 OAuth app 注册、Bot notification policy、notifications cursor、互动分页、block 读取和各种 visibility 下的回复行为。
- 使用一个不被 Bot 关注、且最好也未关注 Bot 的测试账号，发布直接 mention Bot 的 `private` 目标嘟文，验证其能进入轮询并完成 B/C/D 通知链路。
- 实测 Supabase Cron、`pg_net`、后台任务与 Edge Function 的时间上限、调度抖动和重试表现，确认双相轮询能达到延迟目标。
- 验证活动状态的并发互斥和任务幂等，包括重复通知、重复 tick、外部 API 超时和发嘟失败。
- 对公开详情与管理接口进行授权测试，确认不会通过前端或数据 API 越权读取私密活动、授权材料或内部任务信息。
- 验证 drand 输入、候选快照摘要和抽取规则能独立复算。

## 延期的技术决策

- 数据库 schema、字段、索引、RLS policy、事件/任务 payload 与具体队列实现。
- 单次 token 的加密与密钥管理方案。
- 应用登录 token 的签发、轮换、失效策略和前端存储方式。
- 具体抽取算法、候选排序规范与验证页面实现。
- LLM 供应商、模型、限额、内容保留与异常降级策略。
- 多语言资源构建、部署流水线、监控服务和管理员告警通道。
