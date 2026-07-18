import type { PublicGiveawayTimeline } from "@lucky-mastodon/db";

export interface PublicGiveawayDetailsSource {
  findByPublicId(publicId: string): Promise<PublicGiveawayTimeline | null>;
}

export function loadPublicGiveawayDetails(input: {
  publicId: string;
  source: PublicGiveawayDetailsSource;
}): Promise<PublicGiveawayTimeline | null> {
  return input.source.findByPublicId(input.publicId);
}
