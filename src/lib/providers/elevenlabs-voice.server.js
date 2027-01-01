// Server side of the ElevenLabs adapter: the key comes from Base44 Secrets (ELEVENLABS_API_KEY) and never
// reaches the browser. Voice is offered only while a key is set.
import { secrets } from "base44:runtime";
import { elevenLabsClient } from "@/lib/providers/elevenlabs-client";

const readKey = () => {
  try {
    return String(secrets.get("ELEVENLABS_API_KEY") ?? "").trim();
  } catch {
    return "";
  }
};

export const voiceConfigured = () => readKey().length >= 20;
export const voiceClient = () => elevenLabsClient({ apiKey: readKey() });
