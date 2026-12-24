const User = require('../models/User');
const { signToken } = require('../middleware/auth');
const { AppError } = require('../middleware/errorHandler');

async function signup(req, res, next) {
  try {
    const { name, email, password } = req.body || {};

    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      throw new AppError(400, 'Name is required and must be at least 2 characters');
    }
    if (!email || typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email.trim())) {
      throw new AppError(400, 'A valid email address is required');
    }
    if (!password || typeof password !== 'string' || password.length < 6) {
      throw new AppError(400, 'Password must be at least 6 characters');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      throw new AppError(409, 'An account with this email already exists');
    }

    // Public signup always assigns the lowercase "fan" role. Admin accounts must be seeded.
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role: 'fan',
    });

    const token = signToken(user);
    return res.status(201).json({
      token,
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body || {};
    if (
      !email ||
      !password ||
      typeof email !== 'string' ||
      typeof password !== 'string'
    ) {
      throw new AppError(400, 'Email and password are required');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    if (!user) {
      throw new AppError(401, 'Invalid email or password');
    }

    const isMatch = await user.comparePassword(String(password));
    if (!isMatch) {
      throw new AppError(401, 'Invalid email or password');
    }

    const token = signToken(user);
    return res.status(200).json({
      token,
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

async function me(req, res) {
  return res.status(200).json({
    user: req.user.toSafeJSON(),
  });
}

module.exports = { signup, login, me };
