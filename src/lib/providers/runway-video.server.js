// Server side of the Runway adapter: the key comes from Base44 Secrets (RUNWAY_API_KEY) and never reaches
// the browser. Video is offered only while a key is set.
import { secrets } from "base44:runtime";
import { runwayClient } from "@/lib/providers/runway-client";

const readKey = () => {
  try {
    return String(secrets.get("RUNWAY_API_KEY") ?? "").trim();
  } catch {
    return "";
  }
};

export const videoConfigured = () => readKey().length >= 20;
export const videoClient = () => runwayClient({ apiKey: readKey() });
