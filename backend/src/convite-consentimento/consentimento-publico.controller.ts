import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Publico } from '../auth/jwt-auth.guard';
import { CabecalhosPrivadosGuard } from '../comum/cabecalhos-privados.guard';
import { LimiteConsentimentoPublico } from '../limite-tentativas/limite-tentativas.guard';
import { AceitarTermoDto } from './convite-consentimento.dto';
import { ConsentimentoPublicoService } from './consentimento-publico.service';
import { TokenPipe } from './convite.token';

// SEM JWT (@Publico). Throttler proprio por IP (/64 no IPv6).
@Publico()
@UseGuards(CabecalhosPrivadosGuard)
@Controller('publico/consentimento')
export class ConsentimentoPublicoController {
  constructor(private readonly publico: ConsentimentoPublicoService) {}

  @LimiteConsentimentoPublico()
  @Get(':token')
  abrir(@Param('token', TokenPipe) token: string) {
    return this.publico.abrir(token);
  }

  @LimiteConsentimentoPublico()
  @Post(':token/aceitar')
  @HttpCode(200)
  aceitar(
    @Param('token', TokenPipe) token: string,
    // So valida o corpo ({aceito: true}); o valor nao e usado.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    @Body() _dto: AceitarTermoDto,
  ) {
    return this.publico.aceitar(token);
  }

  @LimiteConsentimentoPublico()
  @Post(':token/recusar')
  @HttpCode(200)
  recusar(@Param('token', TokenPipe) token: string) {
    return this.publico.recusar(token);
  }
}
