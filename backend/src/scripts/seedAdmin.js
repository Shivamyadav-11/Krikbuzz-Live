const { connectDB, disconnectDB } = require('../config/db');
const env = require('../config/env');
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
    existing.role = 'ADMIN';
    existing.name = env.adminName || existing.name;
    existing.password = env.adminPassword;
    await existing.save();
    console.log(`[SEED] Updated existing ADMIN account: ${email}`);
  } else {
    await User.create({
      name: env.adminName || 'Match Admin',
      email,
      password: env.adminPassword,
      role: 'ADMIN',
    });
    console.log(`[SEED] Created ADMIN account: ${email}`);
  }

  await disconnectDB();
}

seedAdmin().catch((err) => {
  console.error('[SEED] Failed:', err);
  process.exit(1);
});
