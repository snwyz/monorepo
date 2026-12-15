// 仅补全公开邮箱域名，不读取历史输入或账户数据。自定义域名仍可自由输入。
const domains = [
  "gmail.com", "qq.com", "163.com", "outlook.com", "126.com",
  "icloud.com", "hotmail.com", "foxmail.com", "yahoo.com", "yeah.net",
];

export function suggestEmailAddresses(input: string): string[] {
  const [local, prefix = "", extra] = input.trim().split("@");
  if (extra !== undefined || !local || local.length > 64 || local.startsWith(".") ||
      local.endsWith(".") || local.includes("..") || !/^[a-zA-Z0-9!#$%&'*+\-/=?^_`{|}~.]+$/.test(local)) return [];

  const typed = prefix.toLowerCase();
  return domains.filter(domain => domain !== typed && domain.startsWith(typed))
    .map(domain => `${local}@${domain}`);
}
