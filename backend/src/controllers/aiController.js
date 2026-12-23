const { answerMatchQuestion } = require('../services/aiService');
const { AppError } = require('../middleware/errorHandler');

async function askMatch(req, res, next) {
  try {
    const { question } = req.body || {};
    if (!question || typeof question !== 'string' || !question.trim()) {
      throw new AppError(400, 'question is required');
    }
    const result = await answerMatchQuestion(req.params.id, question);
    return res.status(200).json({
      answer: result.answer,
      source: result.source,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { askMatch };
