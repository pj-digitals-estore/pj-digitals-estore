import { generateVapidKeys } from "../utils/webpush.js";

// Run once:  npx tsx scripts/vapidKeys.ts   then put the three lines in the server's environment (.env on the server).
// Keep the private key secret and do not change the pair later: every device that said yes is tied to the public key.
const k = generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\nVAPID_SUBJECT=mailto:you@example.com   # or https://nbyme.com`);
