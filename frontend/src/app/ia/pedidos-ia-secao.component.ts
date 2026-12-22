import { Component, OnInit, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { dataHoraBr } from '../core/datas';
import { ROTULO_TIPO } from '../documentos/documentos.service';
import { CardComponent } from '../ui/card.component';
import { ErrorStateComponent } from '../ui/error-state.component';
import { StatusDotComponent } from '../ui/status-dot.component';
import { FORMA_GERACAO, Geracao, IaService, ROTULO_GERACAO } from './ia.service';

// Secao "Pedidos de IA" do detalhe do paciente: para quem fechou o app e voltou, ver onde o
// pedido parou. So metadados (nunca texto). Previas que nao foram enviadas ficam de fora (nada
// saiu do sistema). Sem pedidos, a secao nem aparece: clinica que nao usa IA nao ve ruido.
@Component({
  selector: 'app-pedidos-ia-secao',
  imports: [RouterLink, CardComponent, ErrorStateComponent, StatusDotComponent],
  templateUrl: './pedidos-ia-secao.component.html',
  styleUrl: './pedidos-ia-secao.component.scss',
})
export class PedidosIaSecaoComponent implements OnInit {
  readonly pacienteId = input.required<string>();
  private readonly ia = inject(IaService);

  readonly tipo = ROTULO_TIPO;
  readonly rotulo = ROTULO_GERACAO;
  readonly forma = FORMA_GERACAO;
  readonly dataHora = dataHoraBr;
  readonly pedidos = signal<Geracao[] | null>(null);
  readonly erro = signal(false);

  ngOnInit(): void {
    this.carregar();
  }

  carregar(): void {
    this.erro.set(false);
    this.ia.listar(this.pacienteId()).subscribe({
      next: (l) => this.pedidos.set(l.filter((g) => g.estado !== 'PREVIA')),
      // 401 e 403 (senha provisoria) o interceptor ja trata; aqui rede, 5xx e 404.
      error: () => this.erro.set(true),
    });
  }
}
