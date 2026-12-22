// 身份与路线领域使用 CommonJS，管理端使用 ESM。兼容本机 tsx 与生产内存打包。
import * as routeDomain from "../../backend/src/modules/route-planning/domain/route";
import * as identityCrypto from "../../backend/src/modules/identity-access/infrastructure/cryptography";
import * as accountModel from "../../backend/src/modules/identity-access/domain/model";
import * as deviceStorage from "../../backend/src/modules/identity-access/infrastructure/login-device-storage";
import * as googleStorage from "../../backend/src/modules/identity-access/infrastructure/google-email-storage";
import * as routeStorage from "../../backend/src/modules/route-planning/infrastructure/route-repository";

function common<T>(module: T): T {
  return (module as { default?: T }).default ?? module;
}
export const { RouteError, hash, parseRoute, uuid } = common(routeDomain);
export const { createIdentityCryptography, createVerifiedEmailReader } = common(identityCrypto);
export const { normalizeEmail } = common(accountModel);
export const { supportsLoginDevices } = common(deviceStorage);
export const { supportsGoogleEmail } = common(googleStorage);
export const { owned, save } = common(routeStorage);
