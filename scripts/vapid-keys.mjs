// Makes a VAPID key pair for push notifications. Run it on your own computer:
//   npm run vapid-keys
// then store the two values as Base44 secrets (never in chat, a commit or a ticket):
//   base44 secrets set VAPID_PUBLIC_KEY
//   base44 secrets set VAPID_PRIVATE_KEY
// Keep the pair for good: changing it means every member has to turn push on again.
import { createECDH } from "node:crypto";

const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
console.log(`VAPID_PUBLIC_KEY=${ecdh.getPublicKey().toString("base64url")}`);
console.log(`VAPID_PRIVATE_KEY=${ecdh.getPrivateKey().toString("base64url")}`);
console.log("\nStore both with `base44 secrets set NAME`. Don't paste them anywhere else.");
