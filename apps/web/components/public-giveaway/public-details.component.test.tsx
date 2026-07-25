import type { PublicGiveawayTimeline } from "@lucky-mastodon/db";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  type PublicDetailsMessages,
  PublicGiveawayDetails,
} from "./public-details";

const messages: PublicDetailsMessages = {
  defaultTitle: "公开抽奖",
  targetPost: "查看目标嘟文",
  timelineDescription: "以下是该抽奖活动的公开事件记录。",
  complete: "已完成",
  fields: {
    title: "活动标题",
    targetAuthor: "目标嘟文作者",
    targetPost: "目标嘟文链接",
    startedAt: "开始时间",
    deadline: "截止时间",
    timezone: "显示时区",
    winnerCount: "中奖名额",
    eligibility: "参与资格规则",
    visibility: "抽奖类型",
    targetSnapshot: "目标嘟文摘要",
    freezeStartedAt: "冻结开始时间",
    freezeBlockedAt: "首次受阻时间",
    freezeRecoveryExpiresAt: "恢复期限",
    freezeCompletedAt: "冻结完成时间",
    candidateCount: "参与者数量",
    candidates: "参与者名单",
    snapshotDigest: "参与者快照摘要",
    outcome: "抽奖结果",
    winners: "获奖者",
    drawRuleVersion: "抽奖规则版本",
    randomnessRound: "公开随机数轮次",
    randomnessValue: "随机数值",
    publishedAt: "发布时间",
    resultPost: "结果嘟文链接",
  },
  eligibility: {
    favorite: "收藏目标嘟文",
    boost: "转发目标嘟文",
    reply: "直接回复目标嘟文",
    anyOf: "满足以下任意一项即可参与：{rules}",
    separator: "、",
  },
  values: {
    public: "公开",
    unlisted: "不公开列出",
    publicGiveaway: "公开抽奖",
    noWinner: "没有获奖者",
    everyoneWins: "所有参与者均获奖",
    selectedWinners: "已选出获奖者",
    randomnessNotRequired: "本次抽奖不需要公开随机数",
    failure: "活动未能完成。公开信息已隐藏。",
    freezeUnavailable: "实例持续不可用，本次抽奖不会产生获奖者。",
    publicationFailed: "抽奖记录有效，但机器人嘟文未发布。",
    canceled: "活动已取消。",
  },
  stages: {
    eventStart: "抽奖已创建",
    eventUpdate: "活动设置已更新",
    ongoing: "活动进行中",
    drawing: "正在冻结名单并生成结果",
    drawingDelayed: "抽奖延迟",
    frozen: "参与者名单已冻结",
    result: "结果已生成",
    published: "结果已发布",
    publicationFailed: "机器人嘟文发布失败",
    failed: "活动失败",
    canceled: "活动已取消",
  },
  ongoingDescription: "活动尚未到达冻结时间。",
  drawingDescription: "参与者名单尚未完成，不会提前公开。",
  drawingDelayedDescription: "系统将在恢复期限前自动继续。",
  publishedDescription: "活动生命周期已结束，不会再发生后续变更。",
};

const completedTimeline = {
  publicId: "giveaway-1",
  title: "建筑书籍抽奖",
  targetPostUrl: "https://mastodon.example/@organizer/1",
  eligibilityRules: ["favorite"],
  entries: [
    {
      kind: "event-start",
      occurredAt: new Date("2026-07-18T12:00:00Z"),
      title: "建筑书籍抽奖",
      targetAuthorAcct: "organizer",
      targetPostUrl: "https://mastodon.example/@organizer/1",
      targetPostContentHtml:
        '<p onclick="alert(1)">抽奖正文</p><script>alert(1)</script>',
      deadlineAt: new Date("2026-07-18T13:00:00Z"),
      displayTimezone: "Asia/Shanghai",
      winnerCount: 1,
      eligibilityRules: ["favorite"],
      visibility: "public",
    },
    {
      kind: "frozen",
      occurredAt: new Date("2026-07-18T13:00:02Z"),
      collectionStartedAt: new Date("2026-07-18T13:00:00Z"),
      collectionCompletedAt: new Date("2026-07-18T13:00:02Z"),
      candidateCount: 2,
      snapshotDigest: "digest-123",
      candidates: [
        { position: 1, acct: "alice" },
        { position: 2, acct: "bob" },
      ],
    },
    {
      kind: "result",
      occurredAt: new Date("2026-07-18T13:00:03Z"),
      outcome: "selected_winners",
      winners: [{ position: 1, acct: "alice" }],
      drawRuleVersion: "0.1.0",
      randomness: { round: "12345", value: "random-value" },
    },
    {
      kind: "published",
      occurredAt: new Date("2026-07-18T13:00:04Z"),
      resultTootUrl: "https://mastodon.example/@bot/2",
    },
  ],
} satisfies PublicGiveawayTimeline;

describe("PublicGiveawayDetails", () => {
  it("does not render a standalone eligibility summary", () => {
    const { container } = render(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={{
          ...completedTimeline,
          eligibilityRules: ["favorite", "boost", "reply"],
          entries: completedTimeline.entries.map((entry) =>
            entry.kind === "event-start"
              ? {
                  ...entry,
                  eligibilityRules: ["favorite", "boost", "reply"],
                }
              : entry,
          ),
        }}
      />,
    );

    expect(
      screen.queryByRole("heading", { name: messages.fields.eligibility }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "满足以下任意一项即可参与：收藏目标嘟文、转发目标嘟文、直接回复目标嘟文",
      ),
    ).not.toBeInTheDocument();
    expect(container.querySelector("details[open]")).toBeNull();
    expect(container).not.toHaveTextContent("reply body");
    expect(container).not.toHaveTextContent("source evidence");
  });

  it("keeps the completed draw visible beside an accessible publication failure", async () => {
    const user = userEvent.setup();
    const timeline: PublicGiveawayTimeline = {
      ...completedTimeline,
      entries: [
        ...completedTimeline.entries.filter(
          (entry) => entry.kind !== "published",
        ),
        {
          kind: "publication-failed",
          occurredAt: new Date("2026-07-18T13:03:00Z"),
        },
      ],
    };

    render(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={timeline}
      />,
    );

    expect(screen.getByText(messages.stages.frozen)).toBeInTheDocument();
    expect(screen.getByText(messages.stages.result)).toBeInTheDocument();
    await user.click(screen.getByText(messages.stages.publicationFailed));
    expect(screen.getByRole("alert")).toHaveTextContent(
      messages.values.publicationFailed,
    );
    expect(
      screen.queryByText(messages.stages.published),
    ).not.toBeInTheDocument();
  });

  it("renders a compact, stage-owned, default-collapsed public timeline", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={completedTimeline}
      />,
    );

    expect(
      screen.getByRole("heading", { name: completedTimeline.title }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: messages.targetPost }),
    ).toHaveAttribute("href", completedTimeline.targetPostUrl);
    expect(screen.queryByText("首页")).not.toBeInTheDocument();
    expect(screen.queryByText("关于")).not.toBeInTheDocument();
    expect(screen.queryByText("验证信息")).not.toBeInTheDocument();
    expect(screen.queryByText(messages.timelineDescription)).toBeNull();

    const disclosures = container.querySelectorAll("details");
    expect(disclosures).toHaveLength(4);
    for (const disclosure of disclosures) {
      expect(disclosure).not.toHaveAttribute("open");
    }

    const eventStart = screen
      .getByText(messages.stages.eventStart)
      .closest("details");
    const frozen = screen.getByText(messages.stages.frozen).closest("details");
    const result = screen.getByText(messages.stages.result).closest("details");
    const published = screen
      .getByText(messages.stages.published)
      .closest("details");
    expect(eventStart).not.toBeNull();
    expect(frozen).not.toBeNull();
    expect(result).not.toBeNull();
    expect(published).not.toBeNull();

    await user.click(screen.getByText(messages.stages.eventStart));
    expect(
      within(eventStart as HTMLElement).getByRole("article"),
    ).toBeVisible();
    expect(
      within(eventStart as HTMLElement).getByRole("link", {
        name: messages.targetPost,
      }),
    ).toHaveAttribute("href", completedTimeline.targetPostUrl);
    expect(
      within(eventStart as HTMLElement).getByText(messages.fields.title),
    ).toBeVisible();
    expect(
      within(eventStart as HTMLElement).queryByText(
        messages.fields.targetSnapshot,
      ),
    ).not.toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("[onclick]")).toBeNull();
    expect(screen.getByText("抽奖正文")).toBeVisible();

    await user.click(screen.getByText(messages.stages.frozen));
    expect(within(frozen as HTMLElement).getByText("@alice")).toBeVisible();
    expect(within(frozen as HTMLElement).getByText("@bob")).toBeVisible();
    expect(within(frozen as HTMLElement).queryByText("digest-123")).toBeNull();

    await user.click(screen.getByText(messages.stages.result));
    expect(within(result as HTMLElement).queryByText("@bob")).toBeNull();
    expect(
      within(result as HTMLElement).getByText("random-value"),
    ).toBeVisible();
    expect(within(result as HTMLElement).getByText("1. @alice")).toBeVisible();
    expect(
      within(result as HTMLElement).queryByText(messages.fields.outcome),
    ).toBeNull();
    const winnersHeading = within(result as HTMLElement).getByText(
      messages.fields.winners,
    );
    const drawRuleLabel = within(result as HTMLElement).getByText(
      messages.fields.drawRuleVersion,
    );
    expect(
      winnersHeading.compareDocumentPosition(drawRuleLabel) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    await user.click(screen.getByText(messages.stages.published));
    expect(
      within(published as HTMLElement).getByRole("link", {
        name: messages.fields.resultPost,
      }),
    ).toHaveAttribute("href", "https://mastodon.example/@bot/2");
    expect(
      within(published as HTMLElement).queryByText(messages.complete),
    ).toBeNull();
    expect(
      within(published as HTMLElement).queryByText(
        messages.publishedDescription,
      ),
    ).toBeNull();
    expect(
      within(published as HTMLElement).queryByText(messages.fields.publishedAt),
    ).toBeNull();
  });

  it("lets each disclosure expand and collapse without changing the others", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={completedTimeline}
      />,
    );
    const eventStartSummary = screen.getByText(messages.stages.eventStart);
    const eventStart = eventStartSummary.closest("details");
    const frozen = screen.getByText(messages.stages.frozen).closest("details");

    expect(eventStart).not.toHaveAttribute("open");
    expect(frozen).not.toHaveAttribute("open");
    await user.click(eventStartSummary);

    expect(eventStart).toHaveAttribute("open");
    expect(frozen).not.toHaveAttribute("open");
    expect(container.querySelectorAll("details[open]")).toHaveLength(1);

    await user.click(eventStartSummary);

    expect(eventStart).not.toHaveAttribute("open");
    expect(container.querySelectorAll("details[open]")).toHaveLength(0);
  });

  it("renders update, ongoing, and drawing stages without candidate data", async () => {
    const user = userEvent.setup();
    const timeline = {
      ...completedTimeline,
      entries: [
        completedTimeline.entries[0],
        {
          kind: "event-update",
          occurredAt: new Date("2026-07-18T12:10:00Z"),
          actorAcct: "organizer",
          changes: {
            title: { previousValue: null, value: "更新后的抽奖" },
            note: { previousValue: "旧说明", value: null },
          },
        },
        {
          kind: "ongoing",
          occurredAt: new Date("2026-07-18T12:10:00Z"),
        },
      ],
    } satisfies PublicGiveawayTimeline;
    const { rerender } = render(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={timeline}
      />,
    );

    expect(screen.getByText(messages.stages.eventUpdate)).toBeVisible();
    await user.click(screen.getByText(messages.stages.eventUpdate));
    expect(screen.getByText("- → 更新后的抽奖")).toBeVisible();
    expect(screen.getByText("旧说明 → -")).toBeVisible();
    await user.click(screen.getByText(messages.stages.ongoing));
    expect(screen.getByText(messages.ongoingDescription)).toBeVisible();
    expect(screen.queryByText(messages.fields.candidates)).toBeNull();

    rerender(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={{
          ...timeline,
          entries: [
            completedTimeline.entries[0],
            {
              kind: "drawing",
              occurredAt: new Date("2026-07-18T13:00:00Z"),
              collectionStartedAt: new Date("2026-07-18T13:00:00Z"),
            },
          ],
        }}
      />,
    );

    await user.click(screen.getByText(messages.stages.drawing));
    expect(screen.getByText(messages.drawingDescription)).toBeVisible();
    expect(screen.getByText(messages.fields.freezeStartedAt)).toBeVisible();
    expect(screen.queryByText(messages.fields.candidates)).toBeNull();
  });

  it("renders delayed freeze times in the event timezone without partial data", async () => {
    const user = userEvent.setup();
    render(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={{
          publicId: "delayed-1",
          title: "延迟抽奖",
          targetPostUrl: "https://mastodon.example/@organizer/1",
          eligibilityRules: ["favorite"],
          entries: [
            completedTimeline.entries[0],
            {
              kind: "drawing-delayed",
              occurredAt: new Date("2026-07-18T13:05:00Z"),
              collectionStartedAt: new Date("2026-07-18T13:00:00Z"),
              freezeBlockedAt: new Date("2026-07-18T13:05:00Z"),
              freezeRecoveryExpiresAt: new Date("2026-07-19T13:05:00Z"),
            },
          ],
        }}
      />,
    );

    await user.click(screen.getByText(messages.stages.drawingDelayed));
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(messages.drawingDelayedDescription);
    expect(status).toHaveTextContent(messages.fields.freezeBlockedAt);
    expect(status).toHaveTextContent(messages.fields.freezeRecoveryExpiresAt);
    expect(status).not.toHaveTextContent("@candidate");
    expect(status).not.toHaveTextContent(messages.fields.candidateCount);
  });

  it("renders result variants that do not require public randomness", async () => {
    const user = userEvent.setup();
    const resultEntry = {
      kind: "result" as const,
      occurredAt: new Date("2026-07-18T13:00:03Z"),
      outcome: "no_winner" as const,
      winners: [],
      drawRuleVersion: "0.1.0",
      randomness: null,
    };
    const { rerender } = render(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={{
          ...completedTimeline,
          entries: [completedTimeline.entries[0], resultEntry],
        }}
      />,
    );

    await user.click(screen.getByText(messages.stages.result));
    expect(screen.getByText(messages.values.noWinner)).toBeVisible();
    expect(
      screen.getByText(messages.values.randomnessNotRequired),
    ).toBeVisible();
    expect(screen.queryByText(messages.fields.winners)).toBeNull();

    rerender(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={{
          ...completedTimeline,
          entries: [
            completedTimeline.entries[0],
            { ...resultEntry, outcome: "everyone_wins" },
          ],
        }}
      />,
    );

    expect(screen.getByText(messages.values.everyoneWins)).toBeVisible();
  });

  it("renders redacted failed and canceled terminal stages with fallback title", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={{
          publicId: "failed-1",
          title: null,
          targetPostUrl: completedTimeline.targetPostUrl,
          eligibilityRules: ["favorite"],
          entries: [
            {
              kind: "failed",
              occurredAt: new Date("2026-07-18T13:00:00Z"),
              reason: "event_processing_failed",
            },
          ],
        }}
      />,
    );

    expect(
      screen.getByRole("heading", { name: messages.defaultTitle }),
    ).toBeVisible();
    await user.click(screen.getByText(messages.stages.failed));
    expect(screen.getByText(messages.values.failure)).toBeVisible();

    rerender(
      <PublicGiveawayDetails
        locale="zh-CN"
        messages={messages}
        timeline={{
          publicId: "canceled-1",
          title: null,
          targetPostUrl: completedTimeline.targetPostUrl,
          eligibilityRules: ["favorite"],
          entries: [
            {
              kind: "canceled",
              occurredAt: new Date("2026-07-18T13:00:00Z"),
            },
          ],
        }}
      />,
    );

    await user.click(screen.getByText(messages.stages.canceled));
    expect(screen.getByText(messages.values.canceled)).toBeVisible();
  });
});
