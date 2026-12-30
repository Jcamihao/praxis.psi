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
import { EscalasService } from './escalas.service';
import { ListarEscalasQuery, RegistrarEscalaDto } from './escalas.dto';

// Sem @PermiteSenhaProvisoria em nada daqui: rota de dado do paciente nasce bloqueada para
// senha provisoria (403 "Troca de senha obrigatoria"), igual as outras rotas clinicas.

// Escalas Clinicas (item 83): escrita do psicologo sobre a serie do paciente e a leitura da
// linha do tempo para o grafico da ficha. Paciente inexistente/alheio = o MESMO 404 "Paciente
// nao encontrado" das rotas de pacientes.
@Controller('pacientes/:pacienteId/escalas')
export class EscalasController {
  constructor(private readonly escalas: EscalasService) {}

  // 200 com a serie cronologica ASC (ate 100 mais recentes), INVALIDADAS incluidas com
  // estado. ?instrumento=PHQ9|GAD7|TODOS (default TODOS); fora disso = 400 de mensagem fixa.
  @Get()
  serie(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Query() query: ListarEscalasQuery,
  ) {
    return this.escalas.serie(user, pacienteId, query.instrumento ?? 'TODOS');
  }

  // 201 {id, instrumento, aplicadaEm, total, severidade, alertaAutolesao, estado:'VIGENTE'}.
  // 400 com mensagem fixa, sem eco das respostas (dto + service).
  @Post()
  registrar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Body() dto: RegistrarEscalaDto,
  ) {
    return this.escalas.registrar(user, pacienteId, dto);
  }

  // 200 {id, estado:'INVALIDADA', invalidadoEm}. Inexistente, de colega ou ja invalidada = o
  // MESMO 404 "Aplicacao de escala nao encontrada" (sem oraculo de estado — spec 6, 3-way).
  @Post(':id/invalidar')
  @HttpCode(200)
  invalidar(
    @UsuarioAtual() user: UsuarioAutenticado,
    @Param('pacienteId', ParseUUIDPipe) pacienteId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.escalas.invalidar(user, pacienteId, id);
  }
}
