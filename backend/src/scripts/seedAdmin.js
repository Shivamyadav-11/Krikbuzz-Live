const env = require('../config/env');
const { connectDB, disconnectDB } = require('../config/db');
const User = require('../models/User');

async function seedAdmin() {
  if (!env.adminPassword || env.adminPassword.length < 8) {
    console.error(
      '[SEED] ADMIN_PASSWORD must be set in environment (.env) and be at least 8 characters.'
    );
    process.exit(1);
  }

  await connectDB();
  const email = env.adminEmail.trim().toLowerCase();

  const existing = await User.findOne({ email });
  if (existing) {
    existing.role = 'admin';
    existing.name = env.adminName || existing.name;
    existing.password = env.adminPassword;
    await existing.save();
    console.log(`[SEED] Updated existing admin account: ${email}`);
  } else {
    await User.create({
      name: env.adminName || 'Match Admin',
      email,
      password: env.adminPassword,
      role: 'admin',
    });
    console.log(`[SEED] Created admin account: ${email}`);
  }

  await disconnectDB();
}

seedAdmin().catch((err) => {
  console.error('[SEED] Failed:', err);
  process.exit(1);
});
