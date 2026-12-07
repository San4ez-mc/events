import { Module } from "@nestjs/common";
import { InvitesModule } from "../invites/invites.module";
import { PlansController } from "./plans.controller";
import { PlansService } from "./plans.service";

@Module({
  imports: [InvitesModule],
  controllers: [PlansController],
  providers: [PlansService],
})
export class PlansModule {}
