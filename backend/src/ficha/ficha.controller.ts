import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { UsuarioAtual, type UsuarioAutenticado } from '../auth/jwt-auth.guard';
import { FichaService } from './ficha.service';
import { CriarPendenciaDto, ListarPendenciasQuery } from './ficha.dto';

// Sem @PermiteSenhaProvisoria em nada daqui: rota de dado do paciente nasce bloqueada para
// senha provisoria (403 "Troca de senha obrigatoria"), igual as outras rotas clinicas.

// Rotas da Ficha de Evolucao (item 82). Paciente inexistente/alheio = o MESMO 404
// "Paciente nao encontrado" das rotas de pacientes, nas tres rotas.
@Controller('pacientes/:pacienteId/pendencias')
export class PendenciasController {
  constructor(private readonly ficha: FichaService) {}

  // 201 {id, tipo, estado:'ABERTO'}. 400 sem eco do texto (validacao do dto).
  @Post()
  criar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Body() dto: CriarPendenciaDto,
  ) {
    return this.ficha.criar(user, pacienteId, dto);
  }

  // 200 {id, estado:'CONCLUIDO', concluidoEm}. Inexistente, de colega ou ja concluida = o
  // MESMO 404 "Pendencia nao encontrada" (sem oraculo de estado).
  @Post(':id/concluir')
  @HttpCode(200)
  concluir(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ficha.concluir(user, pacienteId, id);
  }

  // 200 [{id,tipo,texto,dataAlvo,estado,concluidoEm,criadoEm}] — default ABERTAS; ?estado=
  // fora dos tres valores = 400 (dto da query). Leitura simples, sem auditoria.
  @Get()
  listar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Query() query: ListarPendenciasQuery,
  ) {
    return this.ficha.listar(user, pacienteId, query.estado ?? 'ABERTAS');
  }
}
