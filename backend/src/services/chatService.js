const { AppError } = require('../middleware/errorHandler');
const { moderateChatMessage } = require('./aiService');
const { getModelsForMatchId } = require('./iplSimDb');

async function postChatMessage({ user, matchId, text }) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new AppError(400, 'Message text is required');
  }
  const cleanText = text.trim();
  if (cleanText.length > 500) {
    throw new AppError(400, 'Message text cannot exceed 500 characters');
  }

  const { Match, Chat } = getModelsForMatchId(matchId);
  const match = await Match.exists({ matchId });
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found`);
  }

  const moderation = await moderateChatMessage(cleanText);
  if (!moderation.allowed) {
    // Store rejected message for admin moderation review, NEVER broadcast it
    await Chat.create({
      userId: user._id,
      userName: user.name,
      matchId,
      text: cleanText,
      moderationStatus: 'REJECTED',
      moderationReason: moderation.reason || 'Inappropriate or abusive language detected',
      timestamp: new Date(),
    });
    throw new AppError(
      422,
      moderation.reason || 'Message rejected by moderation for inappropriate content'
    );
  }

  const doc = await Chat.create({
    userId: user._id,
    userName: user.name,
    matchId,
    text: cleanText,
    moderationStatus: 'APPROVED',
    moderationReason: null,
    timestamp: new Date(),
  });

  return {
    id: doc._id.toString(),
    _id: doc._id.toString(),
    userId: doc.userId.toString(),
    userName: doc.userName,
    matchId: doc.matchId,
    text: doc.text,
    moderationStatus: doc.moderationStatus,
    timestamp: doc.timestamp,
  };
}

async function getApprovedChatMessages(matchId, limit = 100) {
  const { Chat } = getModelsForMatchId(matchId);
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100));
  const messages = await Chat.find({ matchId, moderationStatus: 'APPROVED' })
    .sort({ timestamp: -1 })
    .limit(safeLimit)
    .lean();

  return messages.reverse().map((m) => ({
    id: m._id.toString(),
    _id: m._id.toString(),
    userId: m.userId.toString(),
    userName: m.userName,
    matchId: m.matchId,
    text: m.text,
    moderationStatus: m.moderationStatus,
    timestamp: m.timestamp,
  }));
}

module.exports = {
  postChatMessage,
  getApprovedChatMessages,
};
