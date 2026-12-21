import { Bot, InlineKeyboard } from "grammy";

function escapeTelegramHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Parses legacy M0 callback_data ("decision:<approve|skip>:<entityId>").
 */
export function parseDecisionCallback(data) {
  if (typeof data !== "string") return null;
  const match = data.match(/^decision:(approve|skip):([a-zA-Z0-9_-]+)$/);
  if (!match) return null;
  return { decision: match[1], entityId: match[2] };
}

/**
 * Parses all Telegram inline button callbacks:
 * - "decision:<approve|skip>:<jobId>"
 * - "applied:<confirm|skip>:<jobId>"
 * - "draft:<send|discard>:<draftId>"
 */
export function parseTelegramCallback(data) {
  if (typeof data !== "string") return null;
  const dec = data.match(/^decision:(approve|skip):([a-zA-Z0-9_-]+)$/);
  if (dec) return { actionType: "decision", decision: dec[1], entityId: dec[2] };

  const app = data.match(/^applied:(confirm|skip):([a-zA-Z0-9_-]+)$/);
  if (app) return { actionType: "applied", decision: app[1], entityId: app[2] };

  const dr = data.match(/^draft:(send|discard):([a-zA-Z0-9_-]+)$/);
  if (dr) return { actionType: "draft", decision: dr[1], entityId: dr[2] };

  return null;
}

/**
 * Creates the Telegram long-polling bot service with inline Approve/Skip buttons.
 */
export function createTelegramService({
  token,
  allowedChatId = "",
  auditStore,
  logger,
  onDecision = null,
  onStart = null,
  onStartToken = null,
  isAuthorizedChat = null,
}) {
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is required to initialize Telegram service.");
  }

  const bot = new Bot(token);

  bot.command("start", async (ctx) => {
    const chatId = String(ctx.chat?.id ?? "");
    const linkToken = String(ctx.match ?? "").trim();

    if (linkToken && typeof onStartToken === "function") {
      const linkedUser = await onStartToken({ token: linkToken, chatId, ctx });
      if (linkedUser) {
        await ctx.reply(
          `Connected! Your Job Apply Copilot account (<b>${escapeTelegramHtml(linkedUser.email)}</b>) will now receive job match cards here.`,
          { parse_mode: "HTML" }
        );
        return;
      }
      await ctx.reply("Link token expired or invalid. Please click Connect Telegram again on the website.");
      return;
    }

    await ctx.reply(
      `Job Apply Automation bot is connected.\nYour Chat ID: <code>${escapeTelegramHtml(chatId)}</code>`,
      { parse_mode: "HTML" }
    );
    if (typeof onStart === "function") {
      await onStart(chatId, ctx);
    }
  });

  bot.on("callback_query:data", async (ctx) => {
    const senderChatId = String(ctx.chat?.id ?? ctx.from?.id ?? "");
    const customAllowed = typeof isAuthorizedChat === "function"
      ? await isAuthorizedChat(senderChatId)
      : false;
    if (!customAllowed && allowedChatId && senderChatId !== String(allowedChatId)) {
      logger?.warn({ senderChatId }, "Ignored Telegram callback from unauthorized chat");
      await ctx.answerCallbackQuery({ text: "Unauthorized chat." });
      return;
    }

    const parsed = parseTelegramCallback(ctx.callbackQuery.data);
    if (!parsed) {
      await ctx.answerCallbackQuery({ text: "Unknown action." });
      return;
    }

    await auditStore.logEvent({
      entityType: "approval",
      entityId: parsed.entityId,
      action: "telegram_button_clicked",
      actor: "owner",
      details: {
        actionType: parsed.actionType,
        decision: parsed.decision,
        telegramUserId: ctx.from?.id ?? null,
      },
    });

    if (typeof onDecision === "function") {
      await onDecision(parsed, senderChatId);
    }

    const labelMap = {
      approve: "Approved",
      confirm: "Applied",
      skip: "Skipped",
    };
    const label = labelMap[parsed.decision] ?? parsed.decision;
    await ctx.answerCallbackQuery({ text: `Recorded: ${label}` });

    try {
      await ctx.editMessageReplyMarkup({ reply_markup: undefined });
      await ctx.reply(
        `Decision recorded for <code>${escapeTelegramHtml(parsed.entityId)}</code>: <b>${escapeTelegramHtml(label)}</b>`,
        { parse_mode: "HTML" }
      );
    } catch (err) {
      logger?.warn({ error: err.message }, "Could not update Telegram message markup");
    }
  });

  bot.catch((err) => {
    logger?.error({ error: err.message }, "Telegram bot error");
  });

  return {
    bot,

    async sendApprovalPrompt({ chatId = allowedChatId, entityId, title, summary }) {
      if (!chatId) {
        throw new Error("TELEGRAM_CHAT_ID is required to send messages.");
      }

      const keyboard = new InlineKeyboard()
        .text("Approve", `decision:approve:${entityId}`)
        .text("Skip", `decision:skip:${entityId}`);

      const htmlText = `<b>${escapeTelegramHtml(title)}</b>\n\n${escapeTelegramHtml(summary)}`;
      return bot.api.sendMessage(chatId, htmlText, {
        parse_mode: "HTML",
        reply_markup: keyboard,
      });
    },

    /**
     * Sends a matched job card with weighted score breakdown, missing skills,
     * Drive PDF link, and Approve/Skip inline buttons.
     */
    async sendJobMatchCard({
      chatId = allowedChatId,
      jobId,
      extracted,
      matchScore,
      matchDetails,
      driveUrl,
    }) {
      const b = matchDetails?.breakdown;
      const breakdownLine = b
        ? `Skills ${b.skillScore}/60 · Semantic ${b.semanticScore}/25 · Exp ${b.experienceScore}/15`
        : "";
      const missingLine = b?.missingSkills?.length
        ? `Missing: ${b.missingSkills.join(", ")}`
        : "Missing: None";

      const lines = [
        `Company: ${extracted.company}`,
        `Role: ${extracted.title} (${extracted.location})`,
        `Match Score: ${matchScore}/100`,
        breakdownLine,
        missingLine,
        `Rationale: ${matchDetails?.rationale ?? "Matched"}`,
        driveUrl ? `Tailored Resume PDF: ${driveUrl}` : "",
      ].filter(Boolean);

      return this.sendApprovalPrompt({
        chatId,
        entityId: jobId,
        title: `New Job Match (${matchScore}/100)`,
        summary: lines.join("\n"),
      });
    },

    /**
     * Sends the M3 Apply Package Card (or needs_manual handoff) with "I Applied" / "Skip" buttons.
     */
    async sendApplyPackageCard({
      chatId = allowedChatId,
      job,
      prepPackage,
      gateReason = null,
    }) {
      if (!chatId) {
        throw new Error("TELEGRAM_CHAT_ID is required to send messages.");
      }

      const company = job.extracted?.company ?? job.company ?? "Company";
      const title = job.extracted?.title ?? job.title ?? "Role";
      const isManual = Boolean(gateReason);

      const lines = [
        `Company: ${company}`,
        `Role: ${title}`,
        isManual ? `Gate Detected: ${gateReason} (open link manually)` : "Status: Ready to apply",
        prepPackage?.applyUrl ? `Apply Link: ${prepPackage.applyUrl}` : "Apply Link: Missing",
        prepPackage?.resumeDriveUrl ? `Tailored Resume PDF: ${prepPackage.resumeDriveUrl}` : "",
      ];

      if (prepPackage?.answers) {
        lines.push(
          "",
          `Why Good Fit:\n${prepPackage.answers.whyGoodFit}`,
          "",
          `Project Highlight:\n${prepPackage.answers.relevantProjectSummary}`,
          "",
          `Experience & Location:\n${prepPackage.answers.experienceAndLocation}`
        );

        const prep = prepPackage.answers.interviewPrep;
        if (prep?.reviseTopics?.length || prep?.likelyQuestions?.length) {
          lines.push("", "10-Min Interview Cheat Sheet:");
          if (prep.reviseTopics?.length) {
            lines.push(`Revise: ${prep.reviseTopics.join(" | ")}`);
          }
          if (prep.gapTopics?.length) {
            lines.push(`Brush Up: ${prep.gapTopics.join(" | ")}`);
          }
          if (prep.projectToPitch) {
            lines.push(`Pitch Project: ${prep.projectToPitch}`);
          }
          if (prep.likelyQuestions?.length) {
            lines.push("Likely Questions:");
            for (const q of prep.likelyQuestions.slice(0, 3)) {
              lines.push(`• ${q}`);
            }
          }
        }
      }

      const header = isManual ? "Manual Action Needed" : "Application Package Ready";
      const htmlText = `<b>${escapeTelegramHtml(header)}</b>\n\n${escapeTelegramHtml(lines.filter((l) => l !== undefined).join("\n"))}`;

      const keyboard = new InlineKeyboard()
        .text("I Applied", `applied:confirm:${job.jobId}`)
        .text("Skip", `applied:skip:${job.jobId}`);

      return bot.api.sendMessage(chatId, htmlText, {
        parse_mode: "HTML",
        reply_markup: keyboard,
      });
    },

    async sendText(message, chatId = allowedChatId) {
      if (!chatId) return null;
      return bot.api.sendMessage(chatId, escapeTelegramHtml(message), {
        parse_mode: "HTML",
      });
    },

    /**
     * Sends urgent status alerts (interview invites, offers, info requests, unmatched emails).
     */
    async sendStatusAlert({ title, details, chatId = allowedChatId }) {
      if (!chatId) return null;
      const htmlText = `<b>${escapeTelegramHtml(title)}</b>\n\n${escapeTelegramHtml(details)}`;
      return bot.api.sendMessage(chatId, htmlText, {
        parse_mode: "HTML",
      });
    },

    /**
     * Sends a Gmail Draft preview with Send Draft / Discard buttons (Rule #4 approval gate).
     */
    async sendDraftApprovalCard({
      draftId,
      application,
      kind = "Email Draft",
      subject,
      body,
      chatId = allowedChatId,
    }) {
      if (!chatId) return null;
      const lines = [
        `Company: ${application.company}`,
        `Role: ${application.title}`,
        `To: ${application.recruiterContact?.email ?? "Unknown"}`,
        `Subject: ${subject}`,
        "",
        body.slice(0, 1500),
      ];

      const htmlText = `<b>${escapeTelegramHtml(kind)} (Saved in Gmail Drafts)</b>\n\n${escapeTelegramHtml(lines.join("\n"))}`;
      const keyboard = new InlineKeyboard()
        .text("Send Draft", `draft:send:${draftId}`)
        .text("Discard", `draft:discard:${draftId}`);

      return bot.api.sendMessage(chatId, htmlText, {
        parse_mode: "HTML",
        reply_markup: keyboard,
      });
    },

    async startPolling() {
      logger?.info("Starting Telegram bot long polling");
      await bot.start();
    },

    async stop() {
      await bot.stop();
    },
  };
}
