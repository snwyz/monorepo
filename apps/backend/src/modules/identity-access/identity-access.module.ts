import { Module, OnApplicationShutdown } from "@nestjs/common";
import { IdentityAccessController } from "./http/identity-access.controller";
import { closeAuthenticationRuntime } from "./infrastructure/create-authentication-runtime";

@Module({ controllers: [IdentityAccessController] })
export class IdentityAccessModule implements OnApplicationShutdown {
  async onApplicationShutdown() { await closeAuthenticationRuntime(); }
}
