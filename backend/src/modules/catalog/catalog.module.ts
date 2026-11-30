import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { ProduceType } from './entities/produce-type.entity';
import { Unit } from './entities/unit.entity';

/** Produce, units, inputs, field-record and weather-event types; database only. */
@Module({
  imports: [TypeOrmModule.forFeature([Unit, ProduceType])],
  controllers: [CatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
