import { Global, Module } from "@nestjs/common";
import { BoostsController } from "./boosts.controller";
import { BoostsService } from "./boosts.service";

/** Global: the feed and search read the active lifts too. */
@Global()
@Module({
  controllers: [BoostsController],
  providers: [BoostsService],
  exports: [BoostsService],
})
export class BoostsModule {}
