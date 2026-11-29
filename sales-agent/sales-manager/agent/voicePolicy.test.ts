import { checkCallerTranscript } from "./voicePolicy.js";

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

assert(checkCallerTranscript("").ok === false, "empty");
const card = checkCallerTranscript("my card is 4111111111111111");
assert(card.ok === false && card.reason === "card_data", "card");
assert(checkCallerTranscript("I want a webcam session tomorrow").ok === true, "ok");

console.log("voicePolicy.test.ts ok");
