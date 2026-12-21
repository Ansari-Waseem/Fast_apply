import crypto from "node:crypto";
import { COLLECTIONS } from "./client.js";
import { decryptSecret, encryptSecret } from "../services/crypto.js";

/**
 * Repository for multi-user accounts, encrypted credentials, and per-user preferences.
 */
export function createUsersRepository(db, { encryptionKey = process.env.ENCRYPTION_KEY } = {}) {
  const usersCol = db.collection(COLLECTIONS.USERS);

  return {
    async createUser({
      userId = `usr_${crypto.randomUUID().slice(0, 12)}`,
      email,
      name = "",
      role = "user",
      googleRefreshToken = null,
      groqApiKey = null,
      telegramChatId = null,
      masterProfile = null,
      preferences = {},
      isActive = true,
    }) {
      if (!email) throw new Error("createUser requires email");
      const normalizedEmail = String(email).trim().toLowerCase();
      const existing = await usersCol.findOne({ email: normalizedEmail });
      if (existing) {
        return { created: false, user: existing };
      }

      const now = new Date();
      const doc = {
        userId,
        email: normalizedEmail,
        name,
        role,
        encryptedTokens: {
          googleRefreshToken: googleRefreshToken
            ? encryptSecret(googleRefreshToken, encryptionKey)
            : null,
          groqApiKey: groqApiKey ? encryptSecret(groqApiKey, encryptionKey) : null,
        },
        telegramChatId: telegramChatId ? String(telegramChatId) : null,
        telegramLinkToken: crypto.randomBytes(12).toString("hex"),
        masterProfile,
        preferences: {
          targetRoles: preferences.targetRoles ?? [],
          locations: preferences.locations ?? [],
          minMatchScore: preferences.minMatchScore ?? 70,
          dailyApplications: preferences.dailyApplications ?? 10,
          dailyLlmCalls: preferences.dailyLlmCalls ?? 30,
          googleSheetUrl: preferences.googleSheetUrl ?? null,
        },
        status: {
          isActive,
          onboardingComplete: Boolean(masterProfile && (googleRefreshToken || telegramChatId)),
          lastRunAt: null,
          lastRunStatus: null,
          lastError: null,
        },
        createdAt: now,
        updatedAt: now,
      };

      await usersCol.insertOne(doc);
      return { created: true, user: doc };
    },

    async findByUserId(userId) {
      return usersCol.findOne({ userId });
    },

    async findByEmail(email) {
      return usersCol.findOne({ email: String(email).trim().toLowerCase() });
    },

    async findByTelegramLinkToken(token) {
      if (!token) return null;
      return usersCol.findOne({ telegramLinkToken: token });
    },

    async findByTelegramChatId(chatId) {
      if (!chatId) return null;
      return usersCol.findOne({ telegramChatId: String(chatId) });
    },

    async linkTelegramChat({ token, chatId }) {
      const user = await this.findByTelegramLinkToken(token);
      if (!user) return null;
      await usersCol.updateOne(
        { userId: user.userId },
        {
          $set: {
            telegramChatId: String(chatId),
            telegramLinkToken: crypto.randomBytes(12).toString("hex"),
            updatedAt: new Date(),
          },
        }
      );
      return this.findByUserId(user.userId);
    },

    async updateTokens(userId, { googleRefreshToken, groqApiKey } = {}) {
      const user = await this.findByUserId(userId);
      if (!user) return null;
      const encryptedTokens = { ...(user.encryptedTokens ?? {}) };
      if (googleRefreshToken !== undefined) {
        encryptedTokens.googleRefreshToken = googleRefreshToken
          ? encryptSecret(googleRefreshToken, encryptionKey)
          : null;
      }
      if (groqApiKey !== undefined) {
        encryptedTokens.groqApiKey = groqApiKey ? encryptSecret(groqApiKey, encryptionKey) : null;
      }
      await usersCol.updateOne(
        { userId },
        { $set: { encryptedTokens, updatedAt: new Date() } }
      );
      return this.findByUserId(userId);
    },

    async updatePreferences(userId, preferences) {
      const user = await this.findByUserId(userId);
      if (!user) return null;
      const merged = { ...(user.preferences ?? {}), ...preferences };
      await usersCol.updateOne(
        { userId },
        { $set: { preferences: merged, updatedAt: new Date() } }
      );
      return this.findByUserId(userId);
    },

    async updateProfile(userId, masterProfile) {
      await usersCol.updateOne(
        { userId },
        { $set: { masterProfile, updatedAt: new Date() } }
      );
      return this.findByUserId(userId);
    },

    async updateRunStatus(userId, statusPatch) {
      const user = await this.findByUserId(userId);
      if (!user) return null;
      const merged = { ...(user.status ?? {}), ...statusPatch };
      await usersCol.updateOne(
        { userId },
        { $set: { status: merged, updatedAt: new Date() } }
      );
      return this.findByUserId(userId);
    },

    async listActiveUsers() {
      const all = await usersCol.find({}).toArray();
      return all.filter((u) => u.status?.isActive !== false);
    },

    async listAllUsers() {
      return usersCol.find({}).toArray();
    },

    getDecryptedSecrets(userDoc) {
      const enc = userDoc?.encryptedTokens ?? {};
      return {
        googleRefreshToken: enc.googleRefreshToken
          ? decryptSecret(enc.googleRefreshToken, encryptionKey)
          : null,
        groqApiKey: enc.groqApiKey ? decryptSecret(enc.groqApiKey, encryptionKey) : null,
      };
    },
  };
}
