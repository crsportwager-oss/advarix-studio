// Server side of content moderation: the key comes from Base44 Secrets and never reaches the browser.
//  OPENAI_MODERATION_KEY   an OpenAI API key; moderation is off until it is set (Setup status shows it)
//  OPENAI_CSAM_MODERATION  "on" once OpenAI has approved the organization for its CSAM image model
import { secrets } from "base44:runtime";
import { moderationClient } from "@/lib/providers/openai-moderation";

const read = (name) => {
  try {
    return String(secrets.get(name) ?? "").trim();
  } catch {
    return "";
  }
};

export const moderationConfigured = () => read("OPENAI_MODERATION_KEY").length >= 20;

/** The moderation client, or null when no key is set. */
export function moderation() {
  if (!moderationConfigured()) return null;
  return moderationClient({ apiKey: read("OPENAI_MODERATION_KEY"), csam: read("OPENAI_CSAM_MODERATION").toLowerCase() === "on" });
}
