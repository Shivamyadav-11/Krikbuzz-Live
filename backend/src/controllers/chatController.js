const { postChatMessage, getApprovedChatMessages } = require('../services/chatService');
const { broadcastChat } = require('../sockets/wsServer');

async function sendMessage(req, res, next) {
  try {
    const matchId = req.params.id;
    const { text } = req.body || {};
    const message = await postChatMessage({
      user: req.user,
      matchId,
      text,
    });

    // Only approved messages ever reach WebSocket clients
    broadcastChat(matchId, message);

    return res.status(201).json({ message });
  } catch (err) {
    return next(err);
  }
}

async function getMessages(req, res, next) {
  try {
    const messages = await getApprovedChatMessages(req.params.id, req.query.limit);
    return res.status(200).json({ messages });
  } catch (err) {
    return next(err);
  }
}

module.exports = { sendMessage, getMessages };
