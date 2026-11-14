import { Module } from '@nestjs/common';
import { AuditoriaModule } from '../auditoria/auditoria.module';
import { CriptografiaModule } from '../criptografia/criptografia.module';
import { AgendaGoogleService } from './agenda-google.service';
import {
  CompromissosController,
  GoogleController,
} from './agenda-google.controller';
import {
  GOOGLE_AGENDA_CLIENT,
  GoogleAgendaHttpClient,
} from './google-agenda.client';

@Module({
  imports: [CriptografiaModule, AuditoriaModule],
  controllers: [GoogleController, CompromissosController],
  providers: [
    AgendaGoogleService,
    GoogleAgendaHttpClient,
    { provide: GOOGLE_AGENDA_CLIENT, useExisting: GoogleAgendaHttpClient },
  ],
  exports: [AgendaGoogleService],
})
export class AgendaGoogleModule {}
