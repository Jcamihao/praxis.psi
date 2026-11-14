import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  Publico,
  SessaoAtual,
  UsuarioAtual,
  type UsuarioAutenticado,
} from '../auth/jwt-auth.guard';
import { AgendaGoogleService } from './agenda-google.service';
import {
  AgendaGeralQueryDto,
  ConectarGoogleDto,
  CriarCompromissoDto,
  EditarCompromissoDto,
  EstadoCompromissoDto,
} from './agenda-google.dto';

@Controller('google')
export class GoogleController {
  constructor(private readonly agenda: AgendaGoogleService) {}

  @Post('conectar')
  async conectar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @SessaoAtual() sessao: { id: string },
    @Body() dto: ConectarGoogleDto,
  ) {
    return {
      url: await this.agenda.iniciarOAuth(user, sessao.id, dto.tipoConta),
    };
  }

  // Callback e publico porque Google retorna sem Authorization header. state de uso unico liga a
  // requisicao ao psicologo que iniciou OAuth; a resposta so redireciona para uma URL limpa.
  @Publico()
  @Get('callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') erro: string | undefined,
    @Res() res: Response,
  ) {
    const destino = await this.agenda.callback(code, state, erro);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.redirect(303, destino);
  }

  @Get()
  estado(@UsuarioAtual() user: UsuarioAutenticado) {
    return this.agenda.estado(user);
  }

  @Delete()
  desconectar(@UsuarioAtual() user: UsuarioAutenticado) {
    return this.agenda.desconectar(user);
  }
}

@Controller()
export class CompromissosController {
  constructor(private readonly agenda: AgendaGoogleService) {}

  @Get('compromissos')
  listarAgendaGeral(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Query() query: AgendaGeralQueryDto,
  ) {
    return this.agenda.listarAgendaGeral(user, query.inicio, query.fim);
  }

  @Post('pacientes/:pacienteId/compromissos')
  criar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Body() dto: CriarCompromissoDto,
  ) {
    return this.agenda.criar(user, pacienteId, dto);
  }

  @Get('pacientes/:pacienteId/compromissos')
  listar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
  ) {
    return this.agenda.listar(user, pacienteId);
  }

  @Patch('compromissos/:id')
  editar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EditarCompromissoDto,
  ) {
    return this.agenda.editar(user, id, dto);
  }

  @Post('compromissos/:id/cancelar')
  @HttpCode(200)
  cancelar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.agenda.cancelar(user, id);
  }

  @Post('compromissos/:id/estado')
  @HttpCode(200)
  estado(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EstadoCompromissoDto,
  ) {
    return this.agenda.mudarEstado(user, id, dto.estado);
  }
}
