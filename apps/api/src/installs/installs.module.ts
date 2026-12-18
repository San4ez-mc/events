import { Module } from "@nestjs/common";
import { InstallsController } from "./installs.controller";

@Module({ controllers: [InstallsController] })
export class InstallsModule {}
