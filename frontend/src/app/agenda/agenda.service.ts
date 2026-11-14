import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';

export type ModalidadeCompromisso = 'PRESENCIAL' | 'REMOTA';
export type EstadoCompromisso = 'AGENDADO' | 'CANCELADO' | 'REALIZADO' | 'FALTOU';
export type SincronizacaoCompromisso = 'PENDENTE' | 'SINCRONIZADO' | 'FALHOU';
export type TipoContaGoogle = 'PESSOAL' | 'CONSULTORIO';

export interface Compromisso {
  id: string;
  pacienteId: string;
  inicio: string;
  fim: string;
  modalidade: ModalidadeCompromisso;
  estado: EstadoCompromisso;
  sincronizacao: SincronizacaoCompromisso;
  meetUrl: string | null;
}

export interface EstadoGoogle {
  conectado: boolean;
  tipoConta?: TipoContaGoogle;
  conectadoEm?: string;
}

export interface DadosCompromisso {
  inicio: string;
  fim: string;
  modalidade: ModalidadeCompromisso;
}

@Injectable({ providedIn: 'root' })
export class AgendaService {
  private readonly http = inject(HttpClient);

  listar(inicio: string, fim: string) {
    return this.http.get<Compromisso[]>('/api/compromissos', { params: { inicio, fim } });
  }

  estadoGoogle() {
    return this.http.get<EstadoGoogle>('/api/google');
  }

  conectar(tipoConta: TipoContaGoogle) {
    return this.http.post<{ url: string }>('/api/google/conectar', { tipoConta });
  }

  desconectar() {
    return this.http.delete<{ desconectado: true }>('/api/google');
  }

  criar(pacienteId: string, dados: DadosCompromisso) {
    return this.http.post<Compromisso>(`/api/pacientes/${pacienteId}/compromissos`, dados);
  }

  editar(id: string, dados: DadosCompromisso) {
    return this.http.patch<Compromisso>(`/api/compromissos/${id}`, dados);
  }

  cancelar(id: string) {
    return this.http.post<Compromisso>(`/api/compromissos/${id}/cancelar`, null);
  }

  mudarEstado(id: string, estado: 'REALIZADO' | 'FALTOU') {
    return this.http.post<Compromisso>(`/api/compromissos/${id}/estado`, { estado });
  }
}
