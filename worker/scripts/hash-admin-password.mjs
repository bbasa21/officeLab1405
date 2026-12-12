import { pbkdf2Sync, randomBytes } from "node:crypto";
import { stdin } from "node:process";

const chunks = [];
for await (const chunk of stdin) chunks.push(chunk);
const password = Buffer.concat(chunks).toString("utf8").replace(/[\r\n]+$/, "");
if (password.length < 14) {
  console.error("Use an admin password with at least 14 characters.");
  process.exit(1);
}
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, 310000, 32, "sha256");
console.log("ADMIN_PASSWORD_SALT=" + salt.toString("base64"));
console.log("ADMIN_PASSWORD_HASH=" + hash.toString("hex"));
