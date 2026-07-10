# 长毛象抽奖 Bot 初始设计

## 1. 项目定位

本项目是一个面向 Mastodon 的抽奖 Bot。用户在嘟文中提及 Bot 后，可以通过网页确认抽奖配置和授权。系统在截止后抓取一次互动快照，生成候选人列表，并在需要随机抽取时使用 drand 作为公开随机源。

MVP 优先目标：

- 降低手动抽奖成本。
- 保持规则清晰、用户可理解。
- 在公开抽奖中提供可验证的候选快照和随机源信息。
- 尽量降低长期授权和隐私风险。
- 先支持 Mastodon，架构上保留未来接入其它 Fediverse 平台的可能。

非目标：

- 不支持投票参与。
- 不做加权抽奖。
- 不做奖品发放、领奖、争议仲裁。
- 不支持付费抽奖、博彩或金钱利益承诺类场景。
- MVP 不做用户默认配置、参与过的抽奖列表、长期授权。

## 2. 核心概念

### 2.1 目标嘟文 A

用户直接提及 Bot 的那条嘟文就是抽奖目标嘟文 A。

规则：

- 不追溯父嘟文。
- 不管 A 是否是回复，抽奖对象始终是直接 `@bot` 的那条嘟。
- 只有 A 的作者本人可以完成创建。
- 同一条 A 只允许绑定一个抽奖活动。

### 2.2 可见性模式

活动模式完全由嘟文 A 的 Mastodon visibility 决定，用户不能在系统中手动切换。

| A 的可见性 | 活动模式 | MVP 行为 |
| --- | --- | --- |
| `public` | 公开模式 | 支持，Bot 后续公开回复 |
| `unlisted` | 公开模式 | 支持，Bot 后续未列出回复 |
| `private` | 私密模式 | 支持，Bot 后续 direct 回复 |
| `direct` | 不支持 | Bot direct 提示暂不支持 |

公开模式支持完整公开验证。私密模式不公开候选人列表、不公开详情页，只向发起者和中奖者发送 direct 结果。

## 3. 创建链路

### 3.1 公开 / 未列出模式

1. 用户发布嘟文 A，并在正文中 `@bot`。
2. Bot 监听到 mention 后，在 A 下回复嘟文 B。
3. 嘟文 B 使用 `direct` 可见性，只 mention 发起者，包含创建链接。
4. 创建链接 24 小时有效，绑定嘟文 A。
5. 用户打开创建链接，通过 Mastodon OAuth 授权。
6. 系统校验授权账号与嘟文 A 作者一致。
7. 用户在系统内填写 / 确认配置。
8. 创建成功后，Bot 在 A 下发布嘟文 C，宣布抽奖已创建，并附公开详情页链接。

### 3.2 私密模式

1. 用户发布 `private` 嘟文 A，并在正文中 `@bot`。
2. Bot 在 A 下回复 direct 嘟文 B，只 mention 发起者，包含创建链接。
3. 用户完成授权和配置。
4. Bot 在 A 下回复 direct 嘟文 C，只 mention 发起者，包含抽奖信息和管理链接。
5. 开奖后，Bot 在 A 下回复 direct 嘟文 D，mention 发起者和中奖者，不带链接。

### 3.3 创建链接

创建链接规则：

- 链接 token 绑定嘟文 A。
- token 高熵、一次性使用。
- 有效期 24 小时。
- 必须 OAuth 登录为嘟文 A 作者才能继续。
- 过期后提示用户重新发布一条新的 `@bot` 嘟文创建抽奖。
- 不支持从旧链接续期或重新生成。

如果嘟文 B 发送失败：

- 记录失败。
- 不公开 fallback 创建链接。
- 可对临时错误进行有限重试。
- 最终失败仅保留日志 / 管理员可查，不通知用户。

## 4. 配置表单

### 4.1 字段

所有模式：

- 标题：可选，默认空。
- 截止时间：必填。
- 中奖人数：必填，范围 `1..20`。
- 展示时区：默认读取创建者浏览器时区，可手动修改。

公开 / 未列出模式：

- 参与方式：必填。
  - 只点星
  - 只转发
  - 点星 AND 转发
  - 点星 OR 转发

私密模式：

- 参与方式固定为点星，只读展示。
- 不支持转发参与。

没有“说明”字段。标题为空时，系统页面和 Bot 文案使用默认名“抽奖活动”。

### 4.2 默认值

MVP 不为业务字段设置默认值。除非用户点击 LLM 自动解析并确认解析结果，否则用户必须明确填写 / 选择：

- 截止时间
- 中奖人数
- 公开 / 未列出模式下的参与方式

私密模式的点星参与是系统固定值，不需要用户选择。

### 4.3 LLM 自动解析

LLM 自动解析是辅助填表功能，不影响主流程。

规则：

- 默认不调用 LLM。
- 表单提供“LLM 自动解析”按钮。
- 按钮旁展示说明：
  - 点击后会把原嘟正文发送给模型服务，用于尝试填充表单。
  - 不会发送授权 token。
- public / unlisted / private 模式行为一致。
- 不做二次确认。
- 只填充模型明确解析到的字段。
- 自动填充的字段需要标记。
- 用户仍需手动确认并提交。
- LLM 解析失败不影响手动创建。

## 5. 参与与候选规则

### 5.1 公开 / 未列出模式

互动条件由用户选择：

- 只点星
- 只转发
- 点星 AND 转发
- 点星 OR 转发

只计算是否有资格，不做权重，不做多次机会。

### 5.2 私密模式

私密模式只支持点星参与。

### 5.3 固定过滤

所有模式固定排除被发起者 blocked 的账号。

不支持 muted 过滤。理由：

- mute 是发起者的信息流偏好，不等价于抽奖资格排除。
- muted 用户通常无法知道自己被 mute，公开候选列表会泄露该隐私状态。
- 系统通过授权 API 抓取互动快照，不依赖客户端展示列表，因此不需要用 muted 过滤来解决手动抽奖时的列表不一致问题。

不支持“必须关注发起者”门槛。private 活动天然只面向原嘟可见范围，不额外提供关注过滤。

### 5.4 快照语义

系统只在截止后抓取一次互动快照。

规则：

- 不追踪互动历史。
- 不按点星 / 转发发生时间判断。
- 以系统截止后抓取到的状态为准。
- 创建时点星、开奖前取消点星，则不参与。
- 截止后才点星但系统抓快照时已存在，MVP 不做时间戳级排除。

公开文案需要明确：

> 截止后，系统会抓取一次互动快照并锁定候选人列表。

## 6. 开奖规则

### 6.1 中奖人数

- `winner_count >= 1`
- `winner_count <= 20`

### 6.2 候选人数不足

- 候选人数为 0：无人中奖，直接进入发布环节。
- 候选人数小于或等于中奖人数：所有候选人中奖，直接进入发布环节。
- 候选人数大于中奖人数：冻结候选列表，锁定未来 drand round，等待随机源开奖。

候选人数不足时不使用 drand，并在页面说明“候选人数不超过中奖人数，未使用随机源”。

### 6.3 候选人异常

候选人冻结后，账号删除、改名、实例不可达不影响开奖。

- 系统以冻结时记录的候选人身份为准。
- 结果仍正常显示。
- 最多出现 Bot 无法 mention 到中奖者的情况。
- 不因此重新抽取。

### 6.4 候选人上限

单次候选人上限为 5000。超过上限时作为兜底保护，活动进入失败处理流程。

## 7. 状态机

主流程状态：

```txt
draft_pending       已创建待确认
active              已生效
freezing            已截止，正在抓取并冻结候选人
frozen_waiting_draw 已冻结，drand round 已锁定，等待开奖
drawn               已算出结果
announced           已发布结果
```

异常 / 终止状态：

```txt
draft_expired       创建链接 24h 过期
cancelled           发起者取消
freeze_failed       候选人快照抓取失败
draw_failed         drand 获取或计算失败
announce_failed     结果已确定但发布失败
```

状态流转：

```txt
draft_pending
  -> active
  -> draft_expired
  -> cancelled

active
  -> freezing
  -> cancelled

freezing
  -> frozen_waiting_draw
  -> drawn
  -> freeze_failed

frozen_waiting_draw
  -> drawn
  -> draw_failed

draw_failed
  -> frozen_waiting_draw

drawn
  -> announced
  -> announce_failed

announce_failed
  -> announced
```

如果候选人数为 0 或候选人数小于等于中奖人数，可以从 `freezing` 直接进入 `drawn`，不进入 `frozen_waiting_draw`。

## 8. 编辑与取消

### 8.1 取消

取消边界：

- 用户设置的截止时间之前可以取消。
- 进入 `freezing` 后不可取消。

取消行为：

- revoke 并删除本次授权 token。
- 公开 / 未列出模式：Bot 在原线程发布取消说明。
- 私密模式：Bot direct 通知发起者。
- 状态进入 `cancelled`。

### 8.2 编辑

只允许在 `active` 状态编辑。

MVP 可编辑字段：

- 截止时间
- 中奖人数
- 标题
- 互动条件
  - 公开 / 未列出模式可编辑。
  - 私密模式固定点星，不可编辑。

不处理：

- 不监听嘟文 A 的修改历史。
- 不因嘟文 A 内容变化自动更新抽奖配置。
- 目标嘟、发起者、实例、活动模式不可变更。

截止时间编辑规则：

- 新截止时间必须满足 `new_end_at >= now + 5min`。

编辑通知：

- 公开 / 未列出模式：每次编辑后在 A 下追加一条新的通知嘟，不静默编辑旧通知。
- 私密模式：direct 通知发起者。

## 9. Bot 发文规则

### 9.1 挂载关系

公开 / 未列出模式：

- B：direct 回复 A，包含创建链接。
- C：创建成功通知，回复 A。
- 编辑通知：回复 A。
- D：开奖结果，回复最新版活动通知嘟。
  - 如果没有编辑，回复 C。
  - 如果有编辑，回复最后一条编辑通知。

私密模式：

- B：direct 回复 A，包含创建链接。
- C：direct 回复 A，只 mention 发起者。
- 编辑通知：direct 回复 A，只 mention 发起者。
- D：direct 回复 A，mention 发起者和中奖者，不带链接。

### 9.2 Mention 规则

- 结果通知 mention 发起者和中奖者。
- 无人中奖时只 mention 发起者。
- 不 mention 未中奖参与者。
- 不额外私信中奖者。
- 中奖人数最多 20，避免过量 mention。

### 9.3 失败通知

公开 / 未列出模式：

- 在最新版活动通知嘟下回复失败信息。
- mention 发起者。
- 可见性跟随 A。

私密模式：

- direct 通知发起者。

## 10. 公开详情页与管理页

### 10.1 MVP 页面范围

MVP 页面：

- 创建 / 确认页
- 公开详情页
- 发起者管理页
- 我的发起列表

MVP 不做：

- 用户默认设置
- 我参与过的抽奖列表
- 管理员面板

### 10.2 公开详情页

仅公开 / 未列出活动有公开详情页。

状态展示：

`active`：

- 标题
- 原嘟链接
- 参与规则
- 截止时间
- 中奖人数
- 变更历史
- 不展示候选人列表
- 不展示实时参与人数

`freezing`：

- 展示基础信息
- 状态为正在抓取互动快照
- 不展示半成品候选人列表

`frozen_waiting_draw`：

- 展示候选人列表
- 展示候选人数
- 展示候选列表 hash
- 展示 drand round
- 展示抽奖算法版本
- 状态为等待随机信标

`announced`：

- 展示中奖者
- 展示 drand 信息
- 展示完整候选人列表
- 展示可验证说明

失败 / 取消状态：

- 展示对应状态和原因。
- 已取消不展示候选人列表。

### 10.3 私密模式页面

私密模式没有公开详情页。

发起者管理页可查看私密活动信息，包括规则、状态、候选人、结果等。这里的 private 是针对 Fediverse 参与者可见性，不表示系统不保存活动数据。

## 11. 可验证性设计

公开 / 未列出模式需要提供完整公开验证闭环。

原则：

- 截止后先抓取并冻结候选人列表。
- 候选人冻结后，再锁定一个未来 drand round。
- drand round 必须在候选列表冻结之后产生。
- 候选列表、候选列表 hash、drand round、随机值、签名、抽奖算法版本在详情页展示。
- 抽奖算法需要版本化、公开、可复算。

流程：

```txt
T_end      用户设置的截止时间
T_snapshot 系统开始抓取互动快照
T_freeze   候选人列表冻结完成
T_drand    锁定 T_freeze 之后的未来 drand round
T_draw     drand randomness 可用后开奖
```

MVP 中，可验证性是公开模式的重要目标，但优先保证可用性。

私密模式不提供公开验证。

## 12. 授权与登录

### 12.1 OAuth 权限

MVP 固定使用以下权限创建抽奖：

- `read:accounts`
- `read:statuses`
- `read:blocks`

不需要：

- `read:mutes`
- `read:follows`

Bot 自身需要具备监听 mention、读取通知、发嘟所需权限。

### 12.2 单次授权

MVP 只做单次授权。

规则：

- 每个 raffle 独立 credential。
- token 绑定 raffle。
- 活动取消、开奖完成、冻结失败后 revoke 并删除 token。
- 不做用户级长期 token。
- 不显示“永久保存授权”开关。

长期授权作为未来功能，必须和授权管理 / 撤销入口一起设计。

### 12.3 应用登录态

应用登录态和抽奖授权 credential 分离。

普通登录：

- 只申请最低权限 `read:accounts`。
- 用于访问我的发起列表、管理页身份识别。

创建链接入口：

- 直接进行完整 raffle scope OAuth。
- 回调后保存本次 raffle credential。
- 同时签发 / 刷新应用登录 token。
- 应用登录 token 不保存高权限 Mastodon access token。

这样用户完成创建授权后，在应用登录态有效期内访问个人页面不需要二次登录。

MVP 前端是 Netlify 静态页面，后端 API 是 Supabase Edge Functions。前端直接调用 Supabase 项目默认域名，通过 `Authorization: Bearer <app_token>` 传递应用登录态，不依赖跨站 cookie，也不要求 Supabase custom domain。

### 12.4 跨实例 OAuth app

Mastodon OAuth app 按实例注册。MVP 采用自动注册。

规则：

- 首次遇到实例时，校验 Mastodon API。
- 自动调用该实例 app registration API 注册 OAuth app。
- 保存该实例的 client id / client secret。
- 注册失败时提示暂不支持该实例。
- app 注册 scope 使用完整所需权限，后续 OAuth 请求使用其子集或完整 scope。

## 13. 时间与时区

内部规则：

- 所有时间内部用 UTC 存储和调度。

展示规则：

- 创建页读取浏览器时区：
  - `Intl.DateTimeFormat().resolvedOptions().timeZone`
- 默认保存为该活动的 `display_timezone`。
- 用户可以手动修改展示时区。
- 截止时间输入、创建通知、编辑通知、开奖结果中的时间，均按 `display_timezone` 展示。
- 公开详情页优先展示活动时区时间，可附 UTC 作为精确兜底。

如果浏览器无法提供时区：

- 默认使用 `Asia/Shanghai`。

Bot 嘟文示例：

```txt
截止时间：2026-07-01 20:00（Asia/Shanghai, UTC+8）
```

未来可以为常见 IANA 时区增加中文友好名称映射，例如把 `Asia/Shanghai` 展示为“北京时间”。

## 14. i18n

MVP 只开发中文界面和中文 Bot 文案，但必须按 i18n 框架组织。

规则：

- 不在组件中硬编码中文。
- 页面文案、Bot 文案、错误信息统一使用 i18n key。
- 为未来快速增加英文或其它语言保留结构。

## 15. 技术架构

### 15.1 部署分工

```txt
Netlify
  - 仅托管静态前端页面

Supabase
  - Postgres
  - 状态机
  - jobs 表
  - inbound_events 表
  - 活动 / 候选 / 结果数据
  - Edge Functions: 业务 API、OAuth callback、worker
  - pg_cron + pg_net: 每 1min 触发 tick
  - Queues / jobs: 状态推进、重试、延迟任务
```

前端直接调用 Supabase Edge Functions，不通过 Netlify API proxy。API 鉴权使用 `Authorization: Bearer <app_token>`，Edge Function 校验后再访问数据库和外部 API。

### 15.2 Mention 入口

MVP 不使用 VPS、Healthchecks、Mastodon streaming 长连接或 Mastodon Push API。

原因：

- Mastodon streaming 需要常驻长连接，不适合 Supabase Edge Functions。
- Mastodon Push API 属于 Web Push 语义，不是普通 webhook；需要额外处理订阅生命周期和 Web Push 加密解密，MVP 复杂度过高。
- REST polling 最简单、可观测、可重试，符合低运维目标。

MVP 使用 Supabase 双相轮询：

```txt
pg_cron 每 1min 调用 Edge Function /tick
  - 立即 poll 一次 Mastodon notifications
  - 使用 EdgeRuntime.waitUntil:
      - sleep 30s
      - 再 poll 一次 Mastodon notifications
```

效果：

- 最坏 mention 发现延迟约 30 秒。
- 平均延迟约 15 秒。
- 无需维护常驻进程。
- 每分钟只有一次 Edge Function invocation，但包含两次轻量 notifications 请求。

两次 poll 都写入 `inbound_events`，按 Mastodon notification id 去重。

### 15.3 轮询规则

Bot mention 轮询使用 Bot 账号 token 调用 Mastodon notifications API。

规则：

- 只处理 mention 类型通知。
- `private` 目标嘟文直接 mention Bot 时，Bot 即使不关注发起者也应能收到；被 mention 用户属于该嘟文的可见对象。
- Bot 账号 notification policy 必须接受来自未关注账号、非 follower 和新账号的通知。否则合法的 `@bot` 可能根本不生成可轮询的 notification。
- 若实例支持 notification policy API，部署时检查相关规则为 `accept`。`filter` 的通知可用 `include_filtered=true` 诊断或兼容读取；`drop` 不生成 notification，不能依赖轮询补回。
- 使用 `since_id` / cursor 只拉新通知。
- 每次 poll 限制单批数量，避免异常积压拖垮 tick。
- 轮询结果写入 `inbound_events`。
- `inbound_events` 按 Mastodon notification id 唯一去重。
- 同一目标嘟 A 重复 mention 不重复创建活动。

如果某次 poll 失败：

- 记录错误。
- 不推进 cursor。
- 下一次 tick 自动重试。

如果连续失败：

- 记录系统事件。
- 通知管理员 Ryan。
- 不需要切换 degraded mode，因为 MVP 没有另一个实时入口。

### 15.4 任务调度

开奖和状态推进完全在 Supabase 内完成。

Supabase `pg_cron` 每 1 分钟调用 Edge Function `/tick`：

- 处理 inbound_events。
- 扫描 `active` 且 `end_at <= now` 的 raffle。
- 推进 freezing / frozen / draw / announce / retry。

耗时任务不依赖单次长函数跑到底，而是拆成可恢复 job：

- 抓取 favourites 分页。
- 抓取 reblogs 分页。
- 抓取 blocks 分页。
- 构建候选快照。
- 锁定 drand round。
- 开奖。
- 发布结果或失败通知。

每个 job 处理一小段工作，保存 cursor / 中间状态，然后入队下一个 job。这样避免 Edge Function 单次执行时间、内存或网络抖动影响完整流程。

所有 job 需要：

- 幂等。
- 有锁。
- 有 retry count。
- 有 next retry time。
- 有 last error。

不要依赖单个内存定时器。

## 16. 滥用与限流

MVP 卡控：

- 单账号：每个 fediverse actor 每小时最多触发 10 条不同目标嘟的 Bot 响应。
- 全局：整个 Bot 每自然日最多响应 50 条不同目标嘟。
- 统计按目标嘟 A 去重，同一嘟重复 mention 不重复计数。

超过单账号限制：

- 建议静默忽略，避免被用来刷回复。
- 记录日志。

超过全局限制：

- 不再发嘟。
- 记录系统事件。
- 通知管理员 Ryan。

## 17. 失败处理

### 17.1 授权失效

场景：

- 用户在开奖前撤销 OAuth。
- token 读取或解密失败。

处理：

- 进入 `freeze_failed`。
- 不产生中奖者。
- 公开 / 未列出模式在最新版活动通知嘟下发失败通知并 mention 发起者。
- 私密模式 direct 通知发起者。
- revoke / delete credential。

### 17.2 目标嘟不可访问

场景：

- 嘟文 A 被删除。
- 嘟文 A 可见性变化导致不可访问。
- 实例返回 404 / 403。

处理：

- 进入 `freeze_failed`。
- 不产生中奖者。
- 按失败通知规则通知。

### 17.3 API 限流或实例故障

处理：

- 先自动重试。
- 超过重试窗口后进入 `freeze_failed`。
- 按失败通知规则通知。

### 17.4 drand 失败

处理：

- 进入 `draw_failed`。
- 稍后重试获取 / 计算。
- 不更换候选人列表。
- 不更换已锁定 round，除非后续技术设计明确需要人工处理。

### 17.5 发嘟失败

如果结果已算出但发布失败：

- 状态进入 `announce_failed`。
- 中奖结果仍然有效。
- 后台重试发布。
- 不重新开奖。

## 18. 数据保留

### 18.1 活动数据

public / unlisted：

- 规则、变更历史、候选列表、结果、drand 信息正常长期保留。

private：

- 数据也正常长期保留。
- 但不公开展示。
- 发起者管理页可查看。

### 18.2 Token

- 单次授权 token 不长期保留。
- 活动取消、开奖完成、冻结失败后 revoke 并删除。
- token 不进入日志。

### 18.3 日志

MVP 暂不设计自动回收。

日志要求：

- 不记录 token。
- 不记录完整 OAuth callback 敏感参数。
- 不记录不必要的全量候选 payload。

## 19. 运维策略

MVP 不做管理员面板。

保留清晰代码文档和脚本入口，由人指挥 AI 进行人工处理。

文档至少需要覆盖：

- 手动切回 streaming mode。
- 重试 `freeze_failed`。
- 重试 `announce_failed`。
- 手动 revoke / delete raffle credential。
- 查询某个 raffle 的状态流转。

## 20. 后续功能

可能的后续增强：

- 用户级长期授权。
- 授权管理和撤销入口。
- 英文界面与 Bot 文案。
- 更多 Fediverse 平台适配。
- private 模式下更完善的通知策略。
- 管理员操作面板。
- 更完整的争议处理和审计视图。
- 更友好的时区名称映射。
