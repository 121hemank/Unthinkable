import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
dotenv.config();
import { User } from "../models/User";
async function main() {
    if (!process.env.MONGO_URI)
        throw new Error("MONGO_URI missing");
    await mongoose.connect(process.env.MONGO_URI);
    const email = process.env.ADMIN_EMAIL;
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password) {
        throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD before running createAdmin");
    }
    if (password.length < 12) {
        throw new Error("ADMIN_PASSWORD must be at least 12 characters");
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const existing = await User.findOne({ email });
    if (existing) {
        existing.role = "admin";
        existing.passwordHash = passwordHash;
        await existing.save();
        console.log(`[createAdmin] updated admin password for ${email}`);
    }
    else {
        await User.create({ name: "Clinic Admin", email, passwordHash, role: "admin" });
        console.log(`[createAdmin] created admin ${email}`);
    }
    await mongoose.disconnect();
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
