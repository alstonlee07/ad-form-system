// 用法：node make_pass.js 您的密碼
const bcrypt = require('bcrypt');

const password = process.argv[2];
if (!password) {
  console.error("用法：node make_pass.js 您的密碼");
  process.exit(1);
}
console.log(bcrypt.hashSync(password, 10));
