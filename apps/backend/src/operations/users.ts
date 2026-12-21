import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { Client } from "pg";
import { createDirectory, type Query } from "./user-directory";
import { normalizeEmail } from "../modules/identity-access/domain/model";

const usage = `账号只读查询
  list                       分页列出账号
  find                       在终端输入完整邮箱，不回显
  user <UUID>                查询指定账号
  routes <UUID>              查看该账号的路线
  shares <UUID>              查看该账号的分享
  --after <UUID>             从上一页末尾继续
  --reveal                   在交互终端显示完整邮箱，仅支持 list、find、user`;

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function parseQuery(args: string[], interactive: boolean): Query {
  const [action, ...rest] = args;
  if (action !== "list" && action !== "find" && action !== "user" && action !== "routes" && action !== "shares") throw new Error(usage);
  const query: Query = { action, reveal: false };
  if (action !== "list" && action !== "find") {
    query.userId = rest.shift();
    if (!query.userId || !uuid.test(query.userId)) throw new Error(usage);
  }
  while (rest.length) {
    const option = rest.shift();
    if (option === "--reveal" && action !== "routes" && action !== "shares" && !query.reveal) {
      query.reveal = true;
    } else if (option === "--after" && action !== "user" && !query.after) {
      query.after = rest.shift();
      if (!query.after || !uuid.test(query.after)) throw new Error(usage);
    } else throw new Error(usage);
  }
  if ((query.reveal || action === "find") && !interactive) throw new Error("邮箱输入和明文显示仅限交互终端。");
  return query;
}

async function promptEmail() {
  process.stderr.write("请输入完整邮箱（不回显） ");
  const output = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const controller = new AbortController();
  terminal.once("SIGINT", () => controller.abort());
  terminal.once("close", () => controller.abort());
  try {
    return normalizeEmail(await terminal.question("", { signal: controller.signal }));
  } finally {
    terminal.close();
    process.stderr.write("\n");
  }
}

async function main(args: string[]) {
  if (!args.length || args[0] === "--help") return console.log(usage);
  let request: Query;
  try {
    request = parseQuery(args, Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
    return;
  }
  const { AUTH_HMAC_KEY, AUTH_ENCRYPTION_KEY, AUTH_DATABASE_URL } = process.env;
  if (!AUTH_DATABASE_URL || !AUTH_HMAC_KEY || !AUTH_ENCRYPTION_KEY) throw new Error();
  const directory = createDirectory(AUTH_HMAC_KEY, AUTH_ENCRYPTION_KEY);
  const input = request.action === "find" ? await promptEmail() : undefined;
  const client = new Client({ connectionString: AUTH_DATABASE_URL, connectionTimeoutMillis: 4000, application_name: "roadbook-user-directory" });
  try {
    await client.connect();
    const report = await directory(client, request, input);
    if (request.action === "find" && !report.记录.length) {
      console.error("当前检索密钥未匹配到已保存的邮箱。请确认环境及密钥，未补存的 Google 账号不会命中。");
    }
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(() => {
    console.error("查询未完成，请检查输入、后端环境变量、数据库连接与表权限。");
    process.exitCode = 1;
  });
}
