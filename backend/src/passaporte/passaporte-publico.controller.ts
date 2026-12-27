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
import { TokenPipe } from '../convite-consentimento/convite.token';
import { LimitePassaportePublico } from '../limite-tentativas/limite-tentativas.guard';
import { PassaporteResponderDto } from './passaporte.dto';
import { PassaportePublicoService } from './passaporte-publico.service';

// SEM JWT (@Publico). Throttler proprio por IP (/64 no IPv6) e cabecalhos privados em toda
// resposta (sucesso, 404, 400, 429).
@Publico()
@UseGuards(CabecalhosPrivadosGuard)
@Controller('publico/passaporte')
export class PassaportePublicoController {
  constructor(private readonly publico: PassaportePublicoService) {}

  @LimitePassaportePublico()
  @Get(':token')
  abrir(@Param('token', TokenPipe) token: string) {
    return this.publico.abrir(token);
  }

  @LimitePassaportePublico()
  @Post(':token')
  @HttpCode(201)
  responder(
    @Param('token', TokenPipe) token: string,
    @Body() dto: PassaporteResponderDto,
  ) {
    return this.publico.responder(token, dto);
  }
}
