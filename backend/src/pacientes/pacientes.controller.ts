import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { UsuarioAtual, type UsuarioAutenticado } from '../auth/jwt-auth.guard';
import {
  CriarPacienteDto,
  EditarPacienteDto,
  ExcluirPacienteDto,
} from './pacientes.dto';
import { PacientesService } from './pacientes.service';

// Qualquer usuario autenticado (ADMIN tambem atende). Sem @PermiteSenhaProvisoria: dado clinico.
// O isolamento e do banco (psicologo_proprio) E do where do service, ambos pelo token.
@Controller('pacientes')
export class PacientesController {
  constructor(private readonly pacientes: PacientesService) {}

  @Post()
  criar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Body() dto: CriarPacienteDto,
  ) {
    return this.pacientes.criar(user, dto);
  }

  @Get()
  listar(@UsuarioAtual() user: UsuarioAutenticado) {
    return this.pacientes.listar(user);
  }

  @Get(':id')
  obter(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.pacientes.obter(user, id);
  }

  @Patch(':id')
  atualizar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EditarPacienteDto,
  ) {
    return this.pacientes.atualizar(user, id, dto);
  }

  // LGPD (item 26): arquivo JSON com dados clinicos em texto legivel. Nao fica em cache.
  @Get(':id/exportar')
  async exportar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const corpo = await this.pacientes.exportar(user, id);
    const data = corpo.geradoEm.slice(0, 10).replace(/-/g, '');
    res.set({
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="paciente-${id}-${data}.json"`,
      'Cache-Control': 'no-store',
    });
    return corpo;
  }

  // Irreversivel: so com `confirmacao` = EXCLUIR. Responde 200 (nao 201).
  @Post(':id/excluir')
  @HttpCode(200)
  excluir(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ExcluirPacienteDto,
  ) {
    return this.pacientes.excluir(user, id, dto);
  }
}
