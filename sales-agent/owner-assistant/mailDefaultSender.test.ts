import assert from "node:assert/strict";
import test from "node:test";
import nodemailer from "nodemailer";
import { config } from "../config/env.js";
import { sendCorpMail } from "../mail/corpMail.js";
import { OWNER_MAIL_DEFAULT_MAILBOX } from "../mail/ownerMailGovernance.js";

const GMAIL_FROM = "danila.foxman@gmail.com";
const KINIKS_FROM = "kiniks@symbolicpleasures.com";

async function sendFrom(mailbox: "default" | "kiniks"): Promise<string> {
  const saved = { ...config };
  const sent: string[] = [];
  const original = nodemailer.createTransport;
  Object.assign(config, {
    resendApiKey: "",
    mailFrom: "",
    smtpHost: "smtp.test",
    smtpUser: "u",
    smtpPassword: "p",
    smtpFrom: GMAIL_FROM,
    kiniksSmtpHost: "smtp.kiniks.test",
    kiniksSmtpUser: "ku",
    kiniksSmtpPassword: "kp",
    kiniksSmtpFrom: KINIKS_FROM,
  });
  (nodemailer as { createTransport: unknown }).createTransport = () => ({
    sendMail: async (m: { from: string }) => {
      sent.push(m.from);
      return { messageId: "id" };
    },
  });
  try {
    await sendCorpMail({ mailbox, to: "a@b.test", subject: "s", text: "t" });
  } finally {
    (nodemailer as { createTransport: unknown }).createTransport = original;
    Object.assign(config, saved);
  }
  return sent[0];
}

test("default owner mailbox sends from the personal Gmail address", async () => {
  assert.equal(OWNER_MAIL_DEFAULT_MAILBOX, "default");
  assert.equal(await sendFrom(OWNER_MAIL_DEFAULT_MAILBOX), GMAIL_FROM);
});

test("explicit kiniks mailbox sends from the kiniks address", async () => {
  assert.equal(await sendFrom("kiniks"), KINIKS_FROM);
});
